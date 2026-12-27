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
  runBinary,
  serveMockApi,
  state,
} from "./cli-fixture.js";
import { jsonAt, parseJson, parseJsonLines, textAt } from "./json.js";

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

function bearers(): string[] {
  return state.authorizations.filter((value) => value !== "");
}

describe("access token from the environment or --token", () => {
  for (const prefix of ["aclt", "acle"]) {
    test(`deploy --yes runs from ANTELOPE_CLOUD_TOKEN (${prefix}) with no saved session`, async () => {
      const current = await fixture();
      const token = tokenFor(prefix);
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
        state.requests.some((request) =>
          request.endsWith("/source-deployments"),
        ),
        "nothing was uploaded",
      );
      assert.deepEqual(new Set(bearers()), new Set([`Bearer ${token}`]));
      assert.ok(
        parseJsonLines(result.stdout.split("\n")).some(
          (line) => textAt(line, "type") === "deploy_succeeded",
        ),
      );
    });
  }
});

describe("which token a run sends", () => {
  test("without a token, the saved session's token is sent", async () => {
    const current = await fixture();
    state.authorizations = [];
    const result = await runBinary(
      ["--json", "--yes", "--api-url", origin, "status"],
      current.root,
      { XDG_CONFIG_HOME: current.runtime.configHome },
    );
    assert.equal(result.status, 0, result.stderr);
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

  test("--token wins over the saved session", async () => {
    const current = await fixture();
    const token = tokenFor("aclt");
    state.requests = [];
    state.authorizations = [];
    const result = await runBinary(
      ["--json", "--yes", "--api-url", origin, "--token", token, "status"],
      current.root,
      { XDG_CONFIG_HOME: current.runtime.configHome },
    );
    assert.equal(result.status, 0, result.stderr);
    assert.ok(bearers().length > 0);
    assert.deepEqual(new Set(bearers()), new Set([`Bearer ${token}`]));
  });
});

describe("commands run from an access token", () => {
  test("whoami from a token reports the decoded workspace and no console", async () => {
    const current = await fixture();
    const env = {
      XDG_CONFIG_HOME: await signedOutHome(),
      ANTELOPE_CLOUD_URL: origin,
      ANTELOPE_CLOUD_TOKEN: tokenFor("aclt", "tenant-9"),
    };
    const machine = await runBinary(["--json", "whoami"], current.root, env);
    assert.equal(machine.status, 0, machine.stderr);
    const data = jsonAt(parseJson(machine.stdout.trim()), "data");
    assert.equal(jsonAt(data, "workspace"), "tenant-9");
    assert.equal(jsonAt(data, "consoleUrl"), null);
    const human = await runBinary(["whoami"], current.root, env);
    assert.match(human.stdout, /tenant-9/);
    assert.doesNotMatch(human.stdout, /Console|null/);
  });

  test("open keeps a service's public URL and refuses a console page without a console", async () => {
    const current = await fixture();
    const env = {
      XDG_CONFIG_HOME: await signedOutHome(),
      ANTELOPE_CLOUD_URL: origin,
      ANTELOPE_CLOUD_TOKEN: tokenFor("aclt"),
    };
    const service = await runBinary(
      ["--json", "--no-browser", "open", "api"],
      current.root,
      env,
    );
    assert.equal(service.status, 0, service.stderr);
    assert.equal(
      textAt(parseJson(service.stdout.trim()), "data", "url"),
      "https://api.example.test",
    );
    const page = await runBinary(
      ["--json", "--no-browser", "open"],
      current.root,
      env,
    );
    assert.equal(page.status, 1);
    assert.equal(
      textAt(parseJson(page.stderr.trim()), "error", "code"),
      "console_unavailable",
    );
  });

  test("a malformed token fails with invalid_token before any request", async () => {
    const current = await fixture();
    const valid = tokenFor("aclt");
    const [, workspace, uuid, secret] = valid.split(".");
    const malformed = [
      "not-a-token",
      valid.replace("aclt", "other"),
      `aclt.${workspace}.${uuid}`,
      `aclt.${workspace}.not-a-uuid.${secret}`,
      `aclt.${workspace}.${uuid}.short`,
      `aclt.!!.${uuid}.${secret}`,
      `aclt..${uuid}.${secret}`,
      `aclt.YR.${uuid}.${secret}`,
    ];
    for (const token of malformed) {
      state.requests = [];
      const result = await runBinary(
        ["--json", "--yes", "--api-url", origin, "--token", token, "status"],
        current.root,
        { XDG_CONFIG_HOME: current.runtime.configHome },
      );
      assert.equal(result.status, 1, token);
      assert.equal(
        textAt(parseJson(result.stderr.trim()), "error", "code"),
        "invalid_token",
        token,
      );
      assert.deepEqual(state.requests, [], token);
      assert.equal(result.stderr.includes(secret), false, token);
    }
  });
});
