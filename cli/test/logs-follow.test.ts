import assert from "node:assert/strict";
import { describe, mock, test } from "node:test";
import { CloudApiError } from "@antelopejs/cloud-sdk";
import {
  type Handler,
  fixture,
  frame,
  json,
  reply,
  routes,
  run,
  serveMockApi,
  sse,
  waitFor,
} from "./ux-fixture.js";

serveMockApi();

const LOGS_PATH = "/api/cloud/services/service-web/logs";
const FOLLOW_PATH = `${LOGS_PATH}?follow=true`;
/** Past the 1 MiB the SDK reads of one frame. */
const OVERSIZED_FRAME_LENGTH = 1_100_000;
const TOO_MANY_FOLLOWS = { error: "cloud.errors.logs.too_many_follows" };

/** A log line frame carrying its cursor, as the API sends it. */
function line(id: string, message: string): string {
  return `id: ${id}\n${frame("log", { at: "2026-11-02T10:00:00Z", level: "info", message, instance: null })}`;
}

/** Live follows the API answers in turn, recording what each request resumed from. */
function followAnswers(answers: Handler[]): Array<string | undefined> {
  const resumedFrom: Array<string | undefined> = [];
  routes[FOLLOW_PATH] = (request, response) => {
    const header = request.headers["last-event-id"];
    resumedFrom.push(Array.isArray(header) ? header[0] : header);
    const answer = answers.shift();
    if (!answer) return json(response, 500, { error: "unexpected_request" });
    return answer(request, response);
  };
  return resumedFrom;
}

const refused = reply(429, TOO_MANY_FOLLOWS);

describe("logs -f when the live-stream limit refuses it", () => {
  test("waits out a 429 refusing the reconnect of a live follow, backing off from one second", async () => {
    mock.method(Math, "random", () => 0.5);
    const current = await fixture();
    const sleeps: number[] = [];
    current.runtime.sleep = async (milliseconds) => {
      sleeps.push(milliseconds);
      current.clock.now += milliseconds;
    };
    const resumedFrom = followAnswers([
      sse(line("c1", "before the roll")),
      refused,
      refused,
      sse(`${line("c2", "after the roll")}${frame("end", {})}`),
    ]);

    try {
      await run(current.runtime, ["logs", "web", "-f"]);
    } finally {
      mock.restoreAll();
    }

    assert.deepEqual(resumedFrom, [undefined, "c1", "c1", "c1"]);
    assert.deepEqual(current.output, [
      "2026-11-02T10:00:00Z info before the roll",
      "2026-11-02T10:00:00Z info after the roll",
    ]);
    assert.deepEqual(
      sleeps.slice(-2),
      [750, 1_500],
      "a 1 s then 2 s backoff, each wait at the middle of its second half",
    );
  });

  test("stops at a 429 refusing a follow that never opened", async () => {
    const current = await fixture();
    const resumedFrom = followAnswers([refused, refused]);

    await assert.rejects(
      run(current.runtime, ["logs", "web", "-f"]),
      (error) => error instanceof CloudApiError && error.status === 429,
    );

    assert.equal(resumedFrom.length, 1);
  });
});

describe("logs when the connection breaks", () => {
  test("a follow cut mid-stream resumes after the last line it printed, not from its start", async () => {
    const current = await fixture();
    const resumedFrom = followAnswers([
      (_, response) => {
        response.writeHead(200, { "content-type": "text/event-stream" });
        response.write(line("c1", "before the cut"));
        void waitFor(() => current.output.length === 1).then(() =>
          response.destroy(),
        );
      },
      sse(frame("end", {})),
    ]);

    await run(current.runtime, ["logs", "web", "-f"]);

    assert.deepEqual(resumedFrom, [undefined, "c1"]);
  });

  test("a follow that prints lines again reconnects as fast as the first time, one that prints none backs off", async () => {
    const current = await fixture();
    const sleeps: number[] = [];
    current.runtime.sleep = async (milliseconds) => {
      sleeps.push(milliseconds);
    };
    const silent = sse("");
    followAnswers([
      sse(line("c1", "one")),
      silent,
      silent,
      sse(line("c2", "two")),
      sse(frame("end", {})),
    ]);
    await run(current.runtime, ["logs", "web", "-f"]);
    assert.deepEqual(sleeps, [500, 1_000, 2_000, 500]);
  });

  test("a live follow outlasts a 503 of a restarting API, one that never opened does not", async () => {
    const unavailable = reply(503, { error: "unavailable" });
    const current = await fixture();
    const resumedFrom = followAnswers([
      sse(line("c1", "before the restart")),
      unavailable,
      sse(frame("end", {})),
    ]);
    await run(current.runtime, ["logs", "web", "-f"]);
    assert.deepEqual(resumedFrom, [undefined, "c1", "c1"]);

    const refusedFrom = followAnswers([unavailable, sse(frame("end", {}))]);
    await assert.rejects(run(current.runtime, ["logs", "web", "-f"]), {
      status: 503,
    });
    assert.equal(refusedFrom.length, 1);
  });

  test("a read without -f reports the failure instead of retrying it", async () => {
    const current = await fixture();
    let reads = 0;
    routes[LOGS_PATH] = (request, response) => {
      reads += 1;
      if (reads === 1) return void request.socket.destroy();
      return sse(frame("end", {}))(request, response);
    };

    await assert.rejects(run(current.runtime, ["logs", "web"]), {
      code: "network_error",
    });

    assert.equal(reads, 1);
  });

  test("a follow stops at an answer it cannot read instead of asking for it again", async () => {
    const current = await fixture();
    const resumedFrom = followAnswers([
      sse("x".repeat(OVERSIZED_FRAME_LENGTH)),
      sse(frame("end", {})),
    ]);

    await assert.rejects(run(current.runtime, ["logs", "web", "-f"]), {
      code: "invalid_api_response",
    });

    assert.equal(resumedFrom.length, 1);
  });
});
