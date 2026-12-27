import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { CloudApiError } from "@antelopejs/cloud-sdk/errors";
import { writeProjectConfig } from "../src/config.js";
import { describeFailure } from "../src/error-messages.js";
import {
  config,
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

const FEATURES = "GET /api/cloud/features";
const UNRECORDED = '"type":"deploy_message_unrecorded"';
const ARRIVAL_LIMIT_MS = 2_000;
const ARRIVAL_POLL_MS = 5;
const REFUSAL_DELIVERY_MS = 100;

/** What the mock API says of upload labels, and what it waits for to say it. */
interface LabelSupport {
  features: string[] | null;
  refusesUploadFields: boolean;
  beforeFeatures?: () => Promise<void>;
}

/** Runs `body` against an API with `support`, then restores the default one. */
async function against<T>(
  support: LabelSupport,
  body: () => Promise<T>,
): Promise<T> {
  const saved: LabelSupport = {
    features: state.features,
    refusesUploadFields: state.refusesUploadFields,
    beforeFeatures: state.beforeFeatures,
  };
  Object.assign(state, support);
  try {
    return await body();
  } finally {
    Object.assign(state, saved);
  }
}

/** Deploys from `folder` of the fixture project, `apps/api` by default. */
async function deployFrom(
  args: string[],
  folder: string[] = ["apps", "api"],
): Promise<{ requests: string[]; output: string[] }> {
  const current = await fixture();
  current.runtime.cwd = join(current.root, ...folder);
  const requestStart = state.requests.length;
  state.uploadFields = [];
  await run(current.runtime, ["--json", "--yes", "deploy", ...args]);
  return {
    requests: state.requests.slice(requestStart),
    output: current.output,
  };
}

/** Whether `request` reaches the API, after its first `start`, in time. */
async function arrives(request: string, start: number): Promise<boolean> {
  const deadline = Date.now() + ARRIVAL_LIMIT_MS;
  while (!state.requests.includes(request, start)) {
    if (Date.now() > deadline) return false;
    await delay(ARRIVAL_POLL_MS);
  }
  return true;
}

function uploadsOf(requests: string[]): string[] {
  return requests.filter((request) => request.endsWith("/source-deployments"));
}

describe("deploy --message", () => {
  test("sends the service folder's name and the trimmed message, not the project folder's", async () => {
    const { requests, output } = await deployFrom([
      "-m",
      "  Fix the footer links  ",
    ]);
    assert.deepEqual(uploadsOf(requests), [UPLOAD]);
    assert.deepEqual(state.uploadFields, [
      { folderName: "api", message: "Fix the footer links" },
    ]);
    assert.ok(!output.some((line) => line.includes(UNRECORDED)));
  });

  test("reads the features once for every service it uploads", async () => {
    const { requests } = await deployFrom(["-m", "Fix it"], []);
    assert.deepEqual(
      requests.filter((request) => request === FEATURES),
      [FEATURES],
    );
    assert.deepEqual(
      new Set(state.uploadFields.map((fields) => fields.folderName)),
      new Set(["api", "app"]),
    );
  });

  test("sends no message field when none is given", async () => {
    await deployFrom([]);
    assert.deepEqual(state.uploadFields, [{ folderName: "api" }]);
  });

  test("keeps a message of exactly 200 characters whole", async () => {
    const longest = "a".repeat(200);
    await deployFrom(["--message", longest]);
    assert.equal(state.uploadFields[0]?.message, longest);
  });

  const unkept: [string, LabelSupport][] = [
    [
      "an API without the features route",
      { features: null, refusesUploadFields: true },
    ],
    [
      "an API that predates the labels",
      { features: [], refusesUploadFields: true },
    ],
    [
      "an API with builds.upload-history off",
      { features: ["builds.image-scanning"], refusesUploadFields: false },
    ],
  ];
  for (const [api, support] of unkept) {
    test(`uploads once, without labels, to ${api}, and says the message is not recorded`, async () => {
      const { requests, output } = await against(support, () =>
        deployFrom(["-m", "Fix the footer links"]),
      );
      assert.deepEqual(uploadsOf(requests), [UPLOAD]);
      assert.deepEqual(state.uploadFields, [{}]);
      assert.equal(
        output.filter((line) => line.includes(UNRECORDED)).length,
        1,
      );
    });
  }

  test("says nothing of messages when none was given", async () => {
    const { output } = await against(
      { features: [], refusesUploadFields: true },
      () => deployFrom([]),
    );
    assert.deepEqual(state.uploadFields, [{}]);
    assert.ok(!output.some((line) => line.includes(UNRECORDED)));
  });

  test("tells a person in words that the message is not recorded", async () => {
    const current = await fixture();
    current.runtime.cwd = join(current.root, "apps", "api");
    await against({ features: null, refusesUploadFields: true }, () =>
      run(current.runtime, ["--yes", "deploy", "-m", "Fix it"]),
    );
    assert.ok(
      current.output.some((line) =>
        line.includes("This platform does not record deploy messages yet"),
      ),
    );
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

describe("the reads deploy starts with", () => {
  test("asks for the project without waiting for the features", async () => {
    const requestStart = state.requests.length;
    let isProjectAsked = false;
    await against(
      {
        features: ["builds.upload-history"],
        refusesUploadFields: false,
        beforeFeatures: async () => {
          isProjectAsked = await arrives(
            "GET /api/cloud/projects/project-1",
            requestStart,
          );
        },
      },
      () => deployFrom([]),
    );
    assert.ok(isProjectAsked);
  });

  test("says the message is not recorded before a project refused ahead of the features fails it", async () => {
    const current = await fixture();
    await writeProjectConfig(current.root, { ...config(), project: "quota" });
    const requestStart = state.requests.length;
    await against(
      {
        features: [],
        refusesUploadFields: true,
        beforeFeatures: async () => {
          await arrives("GET /api/cloud/projects/quota", requestStart);
          await delay(REFUSAL_DELIVERY_MS);
        },
      },
      () =>
        assert.rejects(
          run(current.runtime, ["--json", "--yes", "deploy", "-m", "Fix it"]),
          (error) => error instanceof CloudApiError && error.status === 429,
        ),
    );
    assert.equal(
      current.output.filter((line) => line.includes(UNRECORDED)).length,
      1,
    );
  });
});
