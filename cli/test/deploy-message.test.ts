import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, test } from "node:test";
import { CloudApiError } from "@antelopejs/cloud-sdk/errors";
import { describeFailure } from "../src/error-messages.js";
import {
  fixture,
  run,
  runFailure,
  serveMockApi,
  state,
} from "./cli-fixture.js";

serveMockApi();

const UPLOAD = "POST /api/cloud/services/service-api/source-deployments";
const SERVER_WORDING =
  "Describe this version in one line of at most 200 characters, without control characters.";

/** Deploys the `api` service from its own folder, `apps/api`. */
async function deployApi(args: string[]): Promise<{ uploads: string[] }> {
  const current = await fixture();
  current.runtime.cwd = join(current.root, "apps", "api");
  const requestStart = state.requests.length;
  state.uploadFields = [];
  await run(current.runtime, ["--json", "--yes", "deploy", ...args]);
  return {
    uploads: state.requests
      .slice(requestStart)
      .filter((request) => request === UPLOAD),
  };
}

describe("deploy --message", () => {
  test("sends the service folder's name and the trimmed message, not the project folder's", async () => {
    await deployApi(["-m", "  Fix the footer links  "]);
    assert.deepEqual(state.uploadFields, [
      { folderName: "api", message: "Fix the footer links" },
    ]);
  });

  test("sends no message field when none is given", async () => {
    await deployApi([]);
    assert.deepEqual(state.uploadFields, [{ folderName: "api" }]);
  });

  test("keeps a message of exactly 200 characters whole", async () => {
    const longest = "a".repeat(200);
    await deployApi(["--message", longest]);
    assert.equal(state.uploadFields[0]?.message, longest);
  });

  test("a server that predates the labels still gets the folder, without them", async () => {
    state.refusesUploadFields = true;
    try {
      const { uploads } = await deployApi(["-m", "Fix the footer links"]);
      assert.equal(uploads.length, 2);
    } finally {
      state.refusesUploadFields = false;
    }
    assert.deepEqual(state.uploadFields, [{}]);
  });

  for (const [why, refused] of [
    ["a line break", "Fix\nthe footer"],
    ["a bidirectional control", "Fix \u202Ethe footer"],
    ["201 characters", "a".repeat(201)],
  ]) {
    test(`refuses a message with ${why} before any request`, async () => {
      const current = await fixture();
      const requestStart = state.requests.length;
      const error = await runFailure(current.runtime, [
        "--yes",
        "deploy",
        "-m",
        refused,
      ]);
      assert.equal(error.code, "invalid_upload_message");
      assert.deepEqual(state.requests.slice(requestStart), []);
      const told = describeFailure(error, "en");
      assert.equal(told?.reason, SERVER_WORDING);
      assert.equal(told?.exitCode, 2);
    });
  }

  test("tells the server's refusal of a message in the same words", () => {
    const told = describeFailure(
      new CloudApiError(400, "cloud.errors.builds.invalid_upload_message"),
      "fr",
    );
    assert.equal(
      told?.reason,
      "Décrivez cette version en une ligne de 200 caractères au plus, sans caractère de contrôle.",
    );
  });
});
