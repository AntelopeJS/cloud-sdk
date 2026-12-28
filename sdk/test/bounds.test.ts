import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  CloudApi,
  CloudApiError,
  createDevice,
  InvalidApiResponseError,
  parseSse,
  type SseEvent,
} from "../src/index.js";

const MIB = 1024 * 1024;
const CHUNK_BYTES = 65_536;
const OVERSIZED_BYTES = 20 * MIB;
const RELEASE_WAIT_MS = 1000;
const encoder = new TextEncoder();

/** A `fetch` answering bodies far over any bound, and the bytes read of them. */
function oversized(status: number) {
  const read = { bytes: 0 };
  const chunk = encoder.encode(" ".repeat(CHUNK_BYTES));
  const send: typeof fetch = async () =>
    new Response(
      new ReadableStream({
        pull(controller) {
          read.bytes += chunk.length;
          controller.enqueue(chunk);
          if (read.bytes >= OVERSIZED_BYTES) controller.close();
        },
      }),
      { status, headers: { "content-type": "application/json" } },
    );
  return { read, send };
}

function answering(text: string): CloudApi {
  return new CloudApi({ token: "t", fetch: async () => new Response(text) });
}

function chunked(text: string, size: number): Response {
  const bytes = encoder.encode(text);
  let at = 0;
  return new Response(
    new ReadableStream({
      pull(controller) {
        controller.enqueue(bytes.subarray(at, at + size));
        at += size;
        if (at >= bytes.length) controller.close();
      },
    }),
  );
}

async function eventsOf(response: Response): Promise<SseEvent[]> {
  const events: SseEvent[] = [];
  for await (const event of parseSse(response)) events.push(event);
  return events;
}

describe("how much of an answer is read", () => {
  test("an accepted answer over 16 MiB is given up there", async () => {
    const calls: ((send: typeof fetch) => Promise<object>)[] = [
      (send) => new CloudApi({ token: "t", fetch: send }).listProjects(),
      (send) =>
        new CloudApi({ token: "t", fetch: send }).deploy("s", new Uint8Array()),
      (send) => createDevice("CLI", { fetch: send }),
    ];
    for (const call of calls) {
      const { read, send } = oversized(200);
      await assert.rejects(call(send), InvalidApiResponseError);
      assert.ok(read.bytes <= 17 * MIB, `${read.bytes} bytes read`);
    }
  });

  test("a refusal over 1 MiB is given up there, and keeps its status", async () => {
    const calls: ((api: CloudApi) => Promise<object>)[] = [
      (api) => api.listProjects(),
      (api) => api.deploy("s", new Uint8Array()),
      (api) => api.logs("s", { follow: true }).next(),
    ];
    for (const call of calls) {
      const { read, send } = oversized(502);
      await assert.rejects(
        call(new CloudApi({ token: "t", fetch: send })),
        (error) =>
          error instanceof CloudApiError &&
          error.status === 502 &&
          error.code === "api_error" &&
          error.message === "api_error",
      );
      assert.ok(read.bytes <= 2 * MIB, `${read.bytes} bytes read`);
    }
  });

  test("a list of several MiB is read whole", async () => {
    const projects = [{ id: "p", slug: "é".repeat(4 * MIB) }];
    const list = await answering(JSON.stringify({ projects })).listProjects();
    assert.equal(list.projects[0]?.slug, projects[0]?.slug);
  });
});

describe("a stream its caller stops reading", () => {
  test("lets go of its connection, which would otherwise keep the process alive", async () => {
    const released = await new Promise<boolean>((resolve) => {
      const open = new ReadableStream<Uint8Array>({
        start: (controller) =>
          controller.enqueue(encoder.encode("event: end\ndata: {}\n\n")),
        cancel: () => resolve(true),
      });
      void (async () => {
        for await (const event of parseSse(new Response(open)))
          if (event.event === "end") break;
        setTimeout(() => resolve(false), RELEASE_WAIT_MS).unref();
      })();
    });
    assert.equal(released, true);
  });
});

describe("a stream cut anywhere", () => {
  const FRAMES =
    'id: 1\nevent: log\ndata: "é"\n\nid: 2\r\ndata: a\r\ndata: b\r\n\r\n: ping\n\n\n\ndata: {"n":1}\r\n\ndata: unfinished';
  const EVENTS: SseEvent[] = [
    { event: "log", data: "é", id: "1" },
    { event: "message", data: "a\nb", id: "2" },
    { event: "message", data: { n: 1 }, id: undefined },
  ];

  test("yields the same events whatever the size of its chunks", async () => {
    for (let size = 1; size <= FRAMES.length + 1; size += 1) {
      assert.deepEqual(
        await eventsOf(chunked(FRAMES, size)),
        EVENTS,
        `chunks of ${size} bytes`,
      );
    }
  });

  test("reads a long frame in small chunks in a time that follows its length", async () => {
    const text = "x".repeat(MIB - 100);
    const from = performance.now();
    const events = await eventsOf(chunked(`data: ${text}\n\n`, 16));
    const elapsed = performance.now() - from;
    assert.equal(events[0]?.data, text);
    assert.ok(elapsed < 5_000, `${Math.round(elapsed)} ms`);
  });
});
