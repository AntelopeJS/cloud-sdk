import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { writeCredentials } from "../src/config.js";
import {
  fixture,
  origin,
  run,
  runBinary,
  runFailure,
  serveMockApi,
  state,
} from "./cli-fixture.js";
import { jsonAt, parseJson, parseJsonLines, textAt } from "./json.js";
import { testRuntime } from "./runtime.js";

serveMockApi();

const SECRET = "s".repeat(40);

/** A token of the shape the platform issues, for the fixture's workspace. */
function tokenFor(prefix: string, workspace = "workspace-1"): string {
  const encoded = Buffer.from(workspace, "utf8").toString("base64url");
  return `${prefix}.${encoded}.${randomUUID()}.${SECRET}`;
}

/** A config home that holds no saved session. */
async function signedOutHome(): Promise<string> {
  return mkdtemp(join(tmpdir(), "cloud-token-"));
}

/** The fixture's folder, for a run that finds no saved session. */
async function signedOut() {
  const { root } = await fixture();
  const { runtime, output } = testRuntime(root, await signedOutHome());
  return { runtime, streams: output };
}

/** The options that sign a run in with an access token. */
function signedBy(token: string): string[] {
  return ["--api-url", origin, "--token", token];
}

function bearers(): string[] {
  return state.authorizations.filter((value) => value !== "");
}

describe("access token from the environment or --token", () => {
  test("deploy --yes runs from ANTELOPE_CLOUD_TOKEN with no saved session", async () => {
    const current = await fixture();
    const token = tokenFor("aclt");
    state.requests = [];
    state.authorizations = [];
    const result = await runBinary(
      ["--json", "--yes", "deploy"],
      current.root,
      {
        XDG_CONFIG_HOME: await signedOutHome(),
        ANTELOPE_CLOUD_URL: origin,
        ANTELOPE_CLOUD_TOKEN: token,
      },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.ok(
      state.requests.some((request) => request.endsWith("/source-deployments")),
      "nothing was uploaded",
    );
    assert.deepEqual(new Set(bearers()), new Set([`Bearer ${token}`]));
    assert.ok(
      parseJsonLines(result.stdout.split("\n")).some(
        (line) => textAt(line, "type") === "deploy_succeeded",
      ),
    );
  });
});

describe("which token a run sends", () => {
  test("without a token, the saved session's token is sent", async () => {
    const current = await fixture();
    state.authorizations = [];
    await run(current.runtime, ["--yes", "--api-url", origin, "status"]);
    assert.ok(bearers().length > 0);
    assert.deepEqual(new Set(bearers()), new Set(["Bearer secret-token"]));
  });

  test("an empty XDG_CONFIG_HOME reads the session of the home folder, not of the current one", async () => {
    const current = await fixture();
    const home = await signedOutHome();
    await writeCredentials(join(home, ".config"), {
      apiUrl: origin,
      consoleUrl: origin,
      token: "home-token",
      workspace: "workspace-1",
    });
    state.authorizations = [];
    const result = await runBinary(["--json", "status"], current.root, {
      XDG_CONFIG_HOME: "",
      HOME: home,
      USERPROFILE: home,
    });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(new Set(bearers()), new Set(["Bearer home-token"]));
  });

  for (const prefix of ["aclt", "acle"]) {
    test(`--token wins over the saved session (${prefix})`, async () => {
      const current = await fixture();
      const token = tokenFor(prefix);
      state.authorizations = [];
      await run(current.runtime, [...signedBy(token), "status"]);
      assert.ok(bearers().length > 0);
      assert.deepEqual(new Set(bearers()), new Set([`Bearer ${token}`]));
    });
  }
});

describe("commands run from an access token", () => {
  test("whoami from a token reports the decoded workspace and no console", async () => {
    const { runtime, streams } = await signedOut();
    const args = [...signedBy(tokenFor("aclt", "tenant-9")), "whoami"];
    await run(runtime, ["--json", ...args]);
    const data = jsonAt(parseJson(streams.stdout[0]), "data");
    assert.equal(jsonAt(data, "workspace"), "tenant-9");
    assert.equal(jsonAt(data, "consoleUrl"), null);
    streams.stdout.length = 0;
    await run(runtime, args);
    const human = streams.stdout.join("\n");
    assert.match(human, /tenant-9/);
    assert.doesNotMatch(human, /Console|null/);
  });

  test("open keeps a service's public URL and refuses a console page without a console", async () => {
    const { runtime, streams } = await signedOut();
    const args = [...signedBy(tokenFor("aclt")), "--no-browser", "open"];
    await run(runtime, [...args, "api"]);
    assert.deepEqual(streams.stdout, ["https://api.example.test"]);
    assert.equal((await runFailure(runtime, args)).code, "console_unavailable");
  });

  test("a malformed token fails with invalid_token before any request", async () => {
    const { runtime } = await signedOut();
    const [, workspace, uuid, secret] = tokenFor("aclt").split(".");
    const malformed = [
      "not-a-token",
      `other.${workspace}.${uuid}.${secret}`,
      `aclt.${workspace}.${uuid}`,
      `aclt.${workspace}.not-a-uuid.${secret}`,
      `aclt.${workspace}.${uuid}.short`,
      `aclt.!!.${uuid}.${secret}`,
      `aclt..${uuid}.${secret}`,
      `aclt.YR.${uuid}.${secret}`,
    ];
    state.requests = [];
    for (const token of malformed) {
      const error = await runFailure(runtime, [...signedBy(token), "status"]);
      assert.equal(error.code, "invalid_token", token);
    }
    assert.deepEqual(state.requests, []);
  });

  test("a refused token is never printed", async () => {
    const current = await fixture();
    const token = tokenFor("other");
    const result = await runBinary(
      ["--json", "--yes", ...signedBy(token), "status"],
      current.root,
      { XDG_CONFIG_HOME: current.runtime.configHome },
    );
    assert.equal(result.status, 1);
    assert.equal(
      textAt(parseJson(result.stderr.trim()), "error", "code"),
      "invalid_token",
    );
    assert.equal(result.stderr.includes(SECRET), false);
  });
});
