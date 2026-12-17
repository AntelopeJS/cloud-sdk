import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { jsonAt, parseJson } from "./json.js";
import {
  fixture,
  reply,
  routes,
  run,
  serveMockApi,
  types,
} from "./ux-fixture.js";

serveMockApi();

const GIB = 1024 ** 3;
const REGISTRY_PATH = "/api/cloud/registry-storage/";
const FREE_PATH = "POST /api/cloud/registry-storage/free-space";
const NEARLY_FULL = {
  usedBytes: 9 * GIB,
  hardBytes: 10 * GIB,
  allowanceBytes: 10 * GIB,
};
const CLEANUP = {
  ran: true,
  deletedImages: 3,
  deletedCaches: 1,
  usedBytesBefore: 9 * GIB,
  usedBytesAfter: 4 * GIB,
  hardBytes: 10 * GIB,
  stopped: [],
};

describe("registry show", () => {
  test("shows what the registry holds against its quota and the plan, and warns from 80%", async () => {
    const current = await fixture();
    routes[REGISTRY_PATH] = reply(200, NEARLY_FULL);

    await run(current.runtime, ["registry", "show"]);

    assert.deepEqual(current.streams.stdout, [
      "Used         9.0 GiB of 10.0 GiB (90%)",
      "Plan allows  10.0 GiB",
    ]);
    assert.deepEqual(current.streams.stderr, [
      "▲ Builds are refused once it is full. Run ajs cloud registry free to delete the images no deployment uses.",
    ]);
  });

  test("writes one registry record", async () => {
    const current = await fixture();
    routes[REGISTRY_PATH] = reply(200, NEARLY_FULL);

    await run(current.runtime, ["--json", "registry", "show"]);

    assert.deepEqual(types(current.output), ["registry"]);
    assert.deepEqual(
      jsonAt(parseJson(current.output[0] ?? ""), "data"),
      NEARLY_FULL,
    );
  });
});

describe("registry free", () => {
  test("says what it freed, in both languages", async () => {
    const current = await fixture();
    routes[FREE_PATH] = reply(200, CLEANUP);

    await run(current.runtime, ["registry", "free"]);
    await run(current.runtime, ["--lang", "fr", "registry", "free"]);

    assert.deepEqual(current.output, [
      "✔ Freed 5.0 GiB: 3 images and 1 build caches deleted",
      "✔ 5.0 GiB libérés : 3 images et 1 caches de build supprimés",
    ]);
  });

  test("says when there was nothing to delete, and writes one registry_freed record", async () => {
    const current = await fixture();
    const nothing = { ...CLEANUP, deletedImages: 0, deletedCaches: 0 };
    routes[FREE_PATH] = reply(200, nothing);

    await run(current.runtime, ["registry", "free"]);
    await run(current.runtime, ["--json", "registry", "free"]);

    assert.match(current.output[0] ?? "", /Nothing to delete/);
    assert.deepEqual(types(current.output.slice(1)), ["registry_freed"]);
    assert.deepEqual(
      jsonAt(parseJson(current.output[1] ?? ""), "data"),
      nothing,
    );
  });
});
