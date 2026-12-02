import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { createSourceArchive } from "../src/archive.js";
import {
  archiveNames,
  fixture,
  run,
  serveMockApi,
  state,
} from "./cli-fixture.js";
import { parseJson } from "./json.js";

const FAKE_TOKEN = "fake-token-for-tests";

serveMockApi();

async function folder(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "cloud-secrets-"));
  for (const [name, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true });
    await writeFile(join(root, name), content);
  }
  return root;
}

describe("source archive: secrets left out", () => {
  test("leaves .env files out at any depth and keeps their templates", async () => {
    const root = await folder({
      ".env": "SECRET=1",
      ".env.production": "SECRET=2",
      "api/.env.local": "SECRET=3",
      ".env.example": "SECRET=",
      ".env.sample": "SECRET=",
      "api/.env.template": "SECRET=",
      "app.js": "",
    });
    const { bytes } = await createSourceArchive(root);
    assert.deepEqual(await archiveNames(bytes), [
      ".env.example",
      ".env.sample",
      "api/.env.template",
      "app.js",
    ]);
  });

  test("takes back an env file a .cloudignore line names with !", async () => {
    const root = await folder({
      ".env": "SECRET=1",
      ".env.production": "PUBLIC=1",
      ".cloudignore": "!.env.production\r\n",
    });
    const { bytes } = await createSourceArchive(root);
    assert.deepEqual(await archiveNames(bytes), [
      ".cloudignore",
      ".env.production",
    ]);
  });

  test("leaves out a registry file holding a credential whatever .cloudignore says, and names it", async () => {
    const root = await folder({
      ".npmrc": `//registry.npmjs.org/:_authToken=${FAKE_TOKEN}\n`,
      "web/.yarnrc.yml": `npmScopes:\n  acme:\n    npmAuthToken: "${FAKE_TOKEN}"\n`,
      "api/.npmrc": "//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n",
      "docs/.npmrc": "registry=https://registry.example.test/\n",
      ".cloudignore": "!.npmrc\n",
    });
    const { bytes, credentialFiles } = await createSourceArchive(root);
    assert.deepEqual(credentialFiles, [".npmrc", "web/.yarnrc.yml"]);
    assert.deepEqual(await archiveNames(bytes), [
      ".cloudignore",
      "api/.npmrc",
      "docs/.npmrc",
    ]);
  });

  test("deploy names the registry file it left out, in text and in --json", async () => {
    const current = await fixture();
    current.runtime.cwd = join(current.root, "apps", "api");
    await writeFile(
      join(current.runtime.cwd, ".npmrc"),
      `//registry.npmjs.org/:_authToken=${FAKE_TOKEN}\n`,
    );
    state.archive = null;
    await run(current.runtime, ["--json", "--yes", "deploy"]);
    assert.ok(state.archive);
    assert.deepEqual(await archiveNames(state.archive), ["index.js"]);
    const records = current.output
      .filter((line) => line.startsWith("{"))
      .map((line) => parseJson(line));
    assert.ok(
      records.some(
        (entry) =>
          JSON.stringify(entry) ===
          JSON.stringify({
            version: 1,
            type: "deploy_files_left_out",
            data: { service: "api", files: [".npmrc"] },
          }),
      ),
    );
    const human = await fixture();
    human.runtime.cwd = join(human.root, "apps", "api");
    await writeFile(join(human.runtime.cwd, ".npmrc"), `_auth=${FAKE_TOKEN}\n`);
    await run(human.runtime, ["--yes", "deploy"]);
    assert.ok(
      human.output.some(
        (line) =>
          line.includes("The upload leaves out .npmrc") &&
          line.includes("Private npm registries"),
      ),
    );
  });
});
