import assert from "node:assert/strict";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { createSourceArchive, uploadNotice } from "../src/archive.js";
import { describeFailure } from "../src/error-messages.js";
import { CliError } from "../src/errors.js";
import {
  archiveContents,
  archiveNames,
  fixture,
  run,
  serveMockApi,
  state,
} from "./cli-fixture.js";
import { parseJson } from "./json.js";

const FAKE_TOKEN = "fake-token-for-tests";

/**
 * Registry files and what is packed of them: the cases the cloud's
 * `check:frontend-contracts` holds the console and the platform to, so the
 * three copies of the rule are tested on the same texts.
 */
const REGISTRY_FILES: [string, string][] = [
  [
    "legacy-peer-deps=true\n//registry.npmjs.org/:_authToken=fake-token\n",
    "legacy-peer-deps=true\n",
  ],
  ["_auth = fake-token\r\nstrict-ssl=false\r\n", "strict-ssl=false\r\n"],
  [
    "npmScopes:\n  acme:\n    npmAuthToken: >-\n      fake-token\n\n    npmAlwaysAuth: true\n",
    "npmScopes:\n  acme:\n\n    npmAlwaysAuth: true\n",
  ],
  [
    "//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n",
    "//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n",
  ],
  [
    "# _authToken=fake-token\nfund=false\n",
    "# _authToken=fake-token\nfund=false\n",
  ],
  [
    '"//registry.npmjs.org/:_authToken"=fake-token\nfund=false\n',
    "fund=false\n",
  ],
  [
    "'npmAuthToken': fake-token\nnodeLinker: node-modules\n",
    "nodeLinker: node-modules\n",
  ],
  [
    'npmScopes: {acme: {npmAuthToken: "fake-token", npmAlwaysAuth: true}}\n',
    'npmScopes: {acme: {npmAuthToken: "", npmAlwaysAuth: true}}\n',
  ],
  [
    'npmScopes: {acme: {npmAuthToken: "${NPM_TOKEN}"}}\n',
    'npmScopes: {acme: {npmAuthToken: "${NPM_TOKEN}"}}\n',
  ],
  ["'_password' = fake-token\nfund=false\n", "fund=false\n"],
  [
    '"npmAuthToken": >-\n  fake-token\nnodeLinker: node-modules\n',
    "nodeLinker: node-modules\n",
  ],
  [
    "npmScopes: {acme: {\"npmAuthToken\": 'fake-token', npmAlwaysAuth: true}}\n",
    'npmScopes: {acme: {"npmAuthToken": "", npmAlwaysAuth: true}}\n',
  ],
  [
    'npmRegistries: {\n  "//npm.acme.test": { "npmAlwaysAuth": true, \'npmAuthIdent\': fake-token }\n}\n',
    'npmRegistries: {\n  "//npm.acme.test": { "npmAlwaysAuth": true, \'npmAuthIdent\': ""}\n}\n',
  ],
  ['npmAuthToken: "${NPM_TOKEN}"\n', 'npmAuthToken: "${NPM_TOKEN}"\n'],
];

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
  test("leaves .env files out at any depth, keeps their templates, and names them", async () => {
    const root = await folder({
      ".env": "SECRET=1",
      ".env.production": "SECRET=2",
      "api/.env.local": "SECRET=3",
      ".env.example": "SECRET=",
      ".env.sample": "SECRET=",
      "api/.env.template": "SECRET=",
      "node_modules/x/.env": "SECRET=4",
      "app.js": "",
    });
    assert.deepEqual(await archiveNames(await createSourceArchive(root)), [
      ".env.example",
      ".env.sample",
      "api/.env.template",
      "app.js",
    ]);
    assert.deepEqual(await uploadNotice(root), {
      envFiles: [".env", ".env.production", "api/.env.local"],
      credentialFiles: [],
    });
  });

  test("takes back an env file a .cloudignore line names with !, and names only the rest", async () => {
    const root = await folder({
      ".env": "SECRET=1",
      ".env.production": "PUBLIC=1",
      ".cloudignore": "!.env.production\r\n",
    });
    assert.deepEqual(await archiveNames(await createSourceArchive(root)), [
      ".cloudignore",
      ".env.production",
    ]);
    assert.deepEqual((await uploadNotice(root)).envFiles, [".env"]);
  });

  test("deploy says what it leaves out before uploading, in text and in --json", async () => {
    const current = await fixture();
    current.runtime.cwd = join(current.root, "apps", "api");
    await writeFile(
      join(current.runtime.cwd, ".npmrc"),
      `legacy-peer-deps=true\n//registry.npmjs.org/:_authToken=${FAKE_TOKEN}\n`,
    );
    await writeFile(
      join(current.runtime.cwd, ".env.production"),
      "VITE_API_URL=https://api.test\n",
    );
    state.archive = null;
    await run(current.runtime, ["--json", "--yes", "deploy"]);
    assert.ok(state.archive);
    const sent = await archiveContents(state.archive);
    assert.deepEqual(Object.keys(sent).sort(), [".npmrc", "index.js"]);
    assert.equal(sent[".npmrc"], "legacy-peer-deps=true\n");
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
            data: {
              service: "api",
              envFiles: [".env.production"],
              credentialFiles: [".npmrc"],
            },
          }),
      ),
    );
    const human = await fixture();
    human.runtime.cwd = join(human.root, "apps", "api");
    await writeFile(join(human.runtime.cwd, ".env"), "SECRET=fake\n");
    await run(human.runtime, ["--yes", "deploy"]);
    const warning = human.output.find((line) =>
      line.includes("The upload leaves out .env:"),
    );
    assert.ok(warning);
    assert.ok(warning.includes("!.env.production"));
    assert.ok(warning.includes("env set api KEY=value --build-time"));
  });
});

/** A service folder whose `data` refuses to be listed, wherever the system and the user honor `chmod`. */
async function folderWithUnreadableData(
  t: TestContext,
  cloudignore: string,
): Promise<string> {
  const root = await folder({
    ".cloudignore": cloudignore,
    "app.js": "",
    "cache/.env": "SECRET=1",
    "data/db": "",
  });
  const data = join(root, "data");
  await chmod(data, 0);
  t.after(() => chmod(data, 0o700));
  return root;
}

describe("source archive: a folder that cannot be read", () => {
  test("stops nothing when the upload leaves it out", async (t) => {
    const root = await folderWithUnreadableData(t, "data/\n");
    assert.deepEqual(await archiveNames(await createSourceArchive(root)), [
      ".cloudignore",
      "app.js",
    ]);
    assert.deepEqual((await uploadNotice(root)).envFiles, ["cache/.env"]);
  });

  test("stops the upload that needs it", async (t) => {
    const root = await folderWithUnreadableData(t, "");
    const isReadable = await readdir(join(root, "data")).then(
      () => true,
      () => false,
    );
    if (isReadable)
      return t.skip("chmod does not stop this user from reading a folder here");
    await assert.rejects(createSourceArchive(root), { code: "EACCES" });
  });
});

describe("source archive: registry files", () => {
  test("packs a registry file without its credential lines, as the platform and the console rewrite it", async () => {
    const files = Object.fromEntries(
      REGISTRY_FILES.map(([text], index) => [`p${index}/.npmrc`, text]),
    );
    const root = await folder(files);
    const contents = await archiveContents(await createSourceArchive(root));
    for (const [index, [text, packed]] of REGISTRY_FILES.entries()) {
      assert.equal(contents[`p${index}/.npmrc`], packed, JSON.stringify(text));
    }
    assert.deepEqual(
      (await uploadNotice(root)).credentialFiles,
      REGISTRY_FILES.flatMap(([text, packed], index) =>
        text === packed ? [] : [`p${index}/.npmrc`],
      ).sort(),
    );
  });

  test("keeps the other settings of a registry file holding a credential, and names it", async () => {
    const root = await folder({
      ".npmrc": `legacy-peer-deps=true\n//registry.npmjs.org/:_authToken=${FAKE_TOKEN}\n`,
      "web/.yarnrc.yml": `nodeLinker: node-modules\nnpmScopes:\n  acme:\n    npmAuthToken: "${FAKE_TOKEN}"\n`,
      "api/.npmrc": "//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n",
      "docs/.npmrc": "registry=https://registry.example.test/\n",
      "old/.npmrc": `_password=${FAKE_TOKEN}\n`,
      ".cloudignore": "old/\n",
    });
    const contents = await archiveContents(await createSourceArchive(root));
    assert.equal(contents[".npmrc"], "legacy-peer-deps=true\n");
    assert.equal(
      contents["web/.yarnrc.yml"],
      "nodeLinker: node-modules\nnpmScopes:\n  acme:\n",
    );
    assert.equal(
      contents["api/.npmrc"],
      "//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n",
    );
    assert.ok(!Object.values(contents).join("\n").includes(FAKE_TOKEN));
    assert.deepEqual((await uploadNotice(root)).credentialFiles, [
      ".npmrc",
      "web/.yarnrc.yml",
    ]);
  });
});

describe("source archive: the Dockerfile a service names", () => {
  test("refuses a service's Dockerfile the upload leaves out, by any path to it, until .cloudignore takes it back", async () => {
    const root = await folder({
      ".env": "SECRET=1",
      ".git/config": "[core]\n",
      "api/node_modules/x/Dockerfile": "FROM x\n",
      "docker/api.Dockerfile": "FROM api\n",
      "web.Dockerfile": "FROM web\n",
      ".cloudignore": "docker/\n*.Dockerfile\n!web.Dockerfile\n",
    });
    const left = [
      ".env",
      "./api/../.env",
      ".git/config",
      "api/node_modules/x/Dockerfile",
      "docker/api.Dockerfile",
    ];
    for (const path of left) {
      await assert.rejects(
        createSourceArchive(root, path),
        (error) =>
          error instanceof CliError &&
          error.code === "dockerfile_left_out" &&
          describeFailure(error, "en")?.title ===
            `The upload leaves out the Dockerfile "${path}"`,
        path,
      );
    }
    const packed = await archiveContents(
      await createSourceArchive(root, "web.Dockerfile"),
    );
    assert.equal(packed.Dockerfile, "FROM web\n");
  });

  test("refuses a Dockerfile that links to a file the upload leaves out", async (t) => {
    const root = await folder({ ".env": "SECRET=1" });
    const isLinked = await symlink(".env", join(root, "Dockerfile.web")).then(
      () => true,
      () => false,
    );
    if (!isLinked) return t.skip("symbolic links cannot be created here");
    await assert.rejects(
      createSourceArchive(root, "Dockerfile.web"),
      /dockerfile_left_out/,
    );
  });

  test("refuses a folder named as the Dockerfile", async () => {
    const root = await folder({ "docker/Dockerfile": "FROM api\n" });
    await assert.rejects(createSourceArchive(root, "docker"), {
      code: "dockerfile_missing",
    });
  });

  test("a registry file named as the Dockerfile loses its credentials too", async () => {
    const root = await folder({
      ".npmrc": `_authToken=${FAKE_TOKEN}\nfund=false\n`,
    });
    const packed = await archiveContents(
      await createSourceArchive(root, ".npmrc"),
    );
    assert.equal(packed.Dockerfile, "fund=false\n");
  });
});
