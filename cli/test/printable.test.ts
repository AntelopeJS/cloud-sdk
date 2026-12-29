import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createUi } from "@antelopejs/core/cli";
import { printable, printableUi } from "../src/printable.js";
import { jsonAt, parseJson } from "./json.js";
import {
  fixture,
  frame,
  HISTORY_PATH,
  json,
  PROGRESS_PATH,
  project,
  PROJECT_PATH,
  reply,
  rollingOutRevision,
  routes,
  run,
  runBinary,
  serveMockApi,
  sse,
} from "./ux-fixture.js";

serveMockApi();

const VARIABLES_PATH =
  "/api/cloud/projects/project-1/environments/environment-1/variables";
const LOGS_PATH = "/api/cloud/services/service-web/logs";
/** A color, a window title, a link, a clipboard, a cursor move, their 8-bit forms and a reversed text. */
const CONTROLS =
  "\u001b[31m\u001b]0;title\u0007\u001b]8;;https://x.example\u001b\\\u001b]52;c;eA==\u0007\u001b[1A\u009b2K\u009d0;t\u009c\u0008\u007f\u202e";
const CONTROL = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u;

function logged(message: string): string {
  return frame("log", {
    at: "2026-01-01T00:00:00Z",
    level: "info",
    message,
    instance: null,
  });
}

describe("what the terminal shows of a text the CLI did not write", () => {
  test("a variable, a status, a revision and a step show their text alone", async () => {
    const current = await fixture();
    const shown = project(null);
    shown.environments[0].services[0].status = `on${CONTROLS}line`;
    routes[PROJECT_PATH] = reply(200, shown);
    routes[VARIABLES_PATH] = reply(200, {
      variables: [
        {
          serviceId: "service-web",
          key: "NOTE",
          secret: false,
          value: `a${CONTROLS}b\nc\td`,
          origin: { type: "manual" },
        },
      ],
    });
    routes[HISTORY_PATH] = reply(200, {
      revisions: [
        { ...rollingOutRevision("live"), createdAt: `n${CONTROLS}ow` },
      ],
      desiredRevisionId: null,
    });
    await run(current.runtime, ["env", "list"]);
    await run(current.runtime, ["status"]);
    await run(current.runtime, ["revisions", "web"]);
    assert.deepEqual(current.output, [
      "web\tNOTE\tab c d\truntime",
      "web\tonline\t-",
      "revision-1\t1\tnow\t-\tcurrent",
    ]);
    routes[PROGRESS_PATH] = sse(
      frame("build-progress", { phase: "running", step: `npm${CONTROLS} ci` }) +
        frame("status-changed", { status: "succeeded" }),
    );
    current.output.length = 0;
    await run(current.runtime, ["deploy"]);
    assert.ok(current.output.some((line) => line.includes("(npm ci)")));
    assert.ok(!CONTROL.test(current.output.join("")));
  });

  test("a log entry keeps its tabs and its lines, none of which reads as another entry", async () => {
    const current = await fixture();
    routes[LOGS_PATH] = sse(
      logged(`GET\t/${CONTROLS}home\n`) +
        logged("Error: x\r\n    at y\n2026-01-01T00:00:00Z info other") +
        frame("end", {}),
    );
    await run(current.runtime, ["logs", "web"]);
    assert.deepEqual(current.output, [
      "2026-01-01T00:00:00Z info GET\t/home",
      "2026-01-01T00:00:00Z info Error: x",
      "      at y",
      "  2026-01-01T00:00:00Z info other",
    ]);
  });

  test("--json escapes what a terminal acts on, and reads back the same", async () => {
    const current = await fixture();
    routes[LOGS_PATH] = sse(logged(CONTROLS) + frame("end", {}));
    await run(current.runtime, ["--json", "logs", "web"]);
    const [line = ""] = current.output;
    assert.ok(!CONTROL.test(line));
    assert.equal(jsonAt(parseJson(line), "data", "message"), CONTROLS);
  });

  test("a refusal and an answer that is not JSON show their text alone", async () => {
    const current = await fixture();
    routes[PROJECT_PATH] = (_, response) =>
      json(response, 400, { error: `no${CONTROLS}pe` });
    const refused = await runBinary(["status"], current);
    assert.match(refused.stderr, /nope \(HTTP 400\)/);
    assert.ok(!CONTROL.test(refused.stderr.replaceAll("\n", "")));
    routes[PROJECT_PATH] = (_, response) => {
      response.writeHead(200);
      response.end(CONTROLS);
    };
    for (const flag of ["--verbose", "--json"]) {
      const broken = await runBinary([flag, "status"], current);
      assert.equal(broken.status, 1);
      assert.ok(!CONTROL.test(broken.stderr.replaceAll("\n", "")), flag);
    }
  });
});

describe("a printable text", () => {
  test("keeps the colors the CLI adds around it", () => {
    let written = "";
    const stream = {
      write: (chunk: string) => {
        written += chunk;
      },
    };
    const ui = createUi({
      streams: { result: stream, feedback: stream },
      capabilities: {
        hasUnicode: true,
        colors: { result: true, feedback: true },
        terminals: { result: false, feedback: false },
      },
    });
    printableUi(ui).message("warn", "a\u001b[31mb", { details: ["c\u0007d"] });
    assert.equal(
      written,
      "\u001b[33m▲\u001b[39m ab\n  \u001b[2mcd\u001b[22m\n",
    );
  });

  test("leaves no sequence made of the pieces around another one", () => {
    assert.equal(printable("\u001b\u001b[31m[2Jx"), "[2Jx");
    assert.equal(printable("a\u001b]0;never ended"), "a0;never ended");
  });

  test("takes a time that follows the length of the text", () => {
    const from = process.cpuUsage();
    for (const piece of ["\u001b]", "\u009d", "\u001b[1", "\u001b ", "\u001b"])
      printable(piece.repeat(500_000));
    const { user, system } = process.cpuUsage(from);
    assert.ok(user + system < 5_000_000);
  });
});
