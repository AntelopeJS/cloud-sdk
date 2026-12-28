import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { readCredentials, writeCredentials } from "../src/config.js";
import { describeFailure } from "../src/error-messages.js";
import {
  credentials,
  fixture,
  origin,
  otherOrigin,
  otherRequests,
  run,
  runBinary,
  runFailure,
  serveMockApi,
  state,
} from "./cli-fixture.js";
import { jsonAt, parseJson, textAt } from "./json.js";

serveMockApi();

const authenticatedCommands = [
  ["link", "demo"],
  ["deploy", "api"],
  ["status"],
  ["logs", "api", "-f"],
  ["open", "api"],
  ["rollback", "api"],
];

/** An endpoint override, as the flag or the variable that carries it. */
function overrideOf(source: "flag" | "env", url: string) {
  return source === "flag"
    ? { args: ["--api-url", url], env: {} }
    : { args: [], env: { ANTELOPE_CLOUD_URL: url } };
}

describe("API endpoint session binding", () => {
  for (const command of authenticatedCommands) {
    test(`a mismatch blocks ${command[0]} before any request`, async () => {
      const current = await fixture();
      state.requests = [];
      otherRequests.length = 0;
      const error = await runFailure(current.runtime, [
        "--yes",
        "--api-url",
        otherOrigin,
        ...command,
      ]);
      assert.equal(error.code, "api_url_mismatch");
      assert.deepEqual(state.requests, [], "stored endpoint contacted");
      assert.deepEqual(otherRequests, [], "override endpoint contacted");
    });
  }

  for (const source of ["flag", "env"] as const) {
    test(`${source} mismatch fails the run with one JSON error, before any request`, async () => {
      const current = await fixture();
      state.requests = [];
      otherRequests.length = 0;
      const { args, env } = overrideOf(source, otherOrigin);
      const result = await runBinary(
        ["--json", "--yes", ...args, "status"],
        current.root,
        { XDG_CONFIG_HOME: current.runtime.configHome, ...env },
      );
      assert.deepEqual(state.requests, [], "stored endpoint contacted");
      assert.deepEqual(otherRequests, [], "override endpoint contacted");
      assert.equal(result.status, 1);
      const error = jsonAt(parseJson(result.stderr), "error");
      assert.equal(jsonAt(error, "code"), "api_url_mismatch");
      assert.match(
        textAt(error, "message"),
        /logged in to another API endpoint/i,
      );
      assert.equal(result.stdout, "");
    });
  }
});

describe("equivalent API endpoints", () => {
  for (const source of ["flag", "env"] as const) {
    test(`${source} allows the session's endpoint in another spelling`, async () => {
      const current = await fixture();
      state.requests = [];
      otherRequests.length = 0;
      const { args, env } = overrideOf(
        source,
        `${origin.replace("http:", "HTTP:")}/`,
      );
      const result = await runBinary(
        ["--json", "--yes", ...args, "rollback", "api"],
        current.root,
        {
          XDG_CONFIG_HOME: current.runtime.configHome,
          ANTELOPE_CLOUD_URL: otherOrigin,
          ...env,
        },
      );
      assert.equal(result.status, 0, result.stderr);
      assert.ok(state.requests.length > 0);
      assert.deepEqual(otherRequests, []);
    });
  }
});

describe("an empty API endpoint", () => {
  test("counts as unset in ANTELOPE_CLOUD_URL, and stays refused in --api-url", async () => {
    const current = await fixture();
    const env = {
      XDG_CONFIG_HOME: current.runtime.configHome,
      ANTELOPE_CLOUD_URL: "",
    };
    const unset = await runBinary(["--json", "status"], current.root, env);
    assert.equal(unset.status, 0, unset.stderr);
    const empty = await runBinary(
      ["--json", "--api-url", "", "status"],
      current.root,
      env,
    );
    assert.equal(empty.status, 2);
    assert.equal(
      textAt(parseJson(empty.stderr), "error", "code"),
      "invalid_api_url",
    );
  });
});

describe("API URL normalization", () => {
  test("normalizes host case and default port without changing the session", async () => {
    const current = await fixture();
    const saved = {
      ...credentials(),
      apiUrl: "https://EXAMPLE.test:443/base/",
    };
    await writeCredentials(current.runtime.configHome, saved);
    await run(current.runtime, [
      "--yes",
      "--api-url",
      "https://example.test/base",
      "open",
    ]);
    assert.deepEqual(await readCredentials(current.runtime.configHome), saved);
  });
});

describe("invalid or distinct API endpoints", () => {
  const overrides = {
    path: (url) => `${url}/different`,
    scheme: (url) => url.replace("http:", "https:"),
    query: (url) => `${url}?key=example`,
    fragment: (url) => `${url}#example`,
    userinfo: (url) => url.replace("http://", "http://user:password@"),
    protocol: (url) => url.replace("http:", "file:"),
    malformed: () => "not-a-url",
    "userinfo of an unreadable URL": () => "https://user:password@bad host",
    "userinfo holding a #": () => "https://user:pass#password@api.example.test",
    "userinfo read as a host and a port": () =>
      "https://password:12#34@api.example.test",
    "userinfo without a scheme": () => "user:password@api.example.test",
  } satisfies Record<string, (url: string) => string>;
  for (const [kind, override] of Object.entries(overrides)) {
    test(`rejects ${kind} without sending a request`, async () => {
      const current = await fixture();
      state.requests = [];
      otherRequests.length = 0;
      const error = await runFailure(current.runtime, [
        "--yes",
        "--api-url",
        override(origin),
        "status",
      ]);
      assert.match(error.code, /^(api_url_mismatch|invalid_api_url)$/);
      const told = describeFailure(error, "en");
      assert.equal(
        told?.exitCode,
        error.code === "invalid_api_url" ? 2 : undefined,
      );
      assert.deepEqual(state.requests, []);
      assert.deepEqual(otherRequests, []);
      assert.equal(JSON.stringify(told).includes("password"), false);
    });
  }
});
