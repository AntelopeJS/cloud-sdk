import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  CloudApi,
  CloudApiError,
  type RegistryCleanup,
  type RegistryUsage,
} from "../src/index.js";

interface Sent {
  url: string;
  method: string;
  authorization: string | null;
}

/** A `fetch` that records each request and answers every one with `answer`. */
function recorder(answer: () => Response) {
  const sent: Sent[] = [];
  const send: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    sent.push({
      url: request.url,
      method: request.method,
      authorization: request.headers.get("authorization"),
    });
    return Promise.resolve(answer());
  };
  return { sent, send };
}

/** What the fake API answers: the registry, a cleanup, or a refusal's code. */
type Answer = RegistryUsage | RegistryCleanup | { message: string };

function jsonResponse(status: number, body: Answer): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const GIB = 1024 ** 3;
const REGISTRY_URL = "https://api.antelopejs.cloud/api/cloud/registry-storage/";
const USAGE: RegistryUsage = {
  usedBytes: 9 * GIB,
  hardBytes: 10 * GIB,
  allowanceBytes: 10 * GIB,
};
const CLEANUP: RegistryCleanup = {
  ran: true,
  deletedImages: 3,
  deletedCaches: 1,
  usedBytesBefore: 9 * GIB,
  usedBytesAfter: 4 * GIB,
  hardBytes: 10 * GIB,
  stopped: [],
};

describe("the workspace's image registry", () => {
  test("is read against its plan, signed in", async () => {
    const { sent, send } = recorder(() => jsonResponse(200, USAGE));
    const api = new CloudApi({ token: "t-1", fetch: send });

    assert.deepEqual(await api.registryStorage.read(), USAGE);
    assert.deepEqual(
      sent.map((request) => `${request.method} ${request.url}`),
      [`GET ${REGISTRY_URL}`],
    );
    assert.equal(sent[0]?.authorization, "Bearer t-1");
  });

  test("is freed by a post, which answers what it deleted", async () => {
    const { sent, send } = recorder(() => jsonResponse(200, CLEANUP));
    const api = new CloudApi({ token: "t", fetch: send });

    assert.deepEqual(await api.registryStorage.freeSpace(), CLEANUP);
    assert.deepEqual(
      sent.map((request) => `${request.method} ${request.url}`),
      [`POST ${REGISTRY_URL}free-space`],
    );
  });

  test("rejects with the API's code where it is not offered", async () => {
    const { send } = recorder(() =>
      jsonResponse(404, {
        message: "cloud.errors.registry_storage.not_available",
      }),
    );
    const api = new CloudApi({ token: "t", fetch: send });

    await assert.rejects(
      api.registryStorage.read(),
      (error) =>
        error instanceof CloudApiError &&
        error.code === "cloud.errors.registry_storage.not_available",
    );
  });
});
