import assert from "node:assert/strict";
import fs, {
  access,
  mkdir,
  readFile,
  rename,
  symlink,
  writeFile,
} from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { dirname, join } from "node:path";
import { describe, mock, test, type TestContext } from "node:test";
import { createSourceArchive } from "../src/archive.js";
import { readProjectConfig, writeProjectConfig } from "../src/config.js";
import { detectApp } from "../src/detect.js";
import { CliError } from "../src/errors.js";
import { archiveNames } from "./cli-fixture.js";
import {
  api,
  run,
  scripted,
  serveMockApi,
  told,
} from "./first-deploy-fixture.js";

const LINK = join(".antelope", "cloud.json");
const CONFIG = {
  workspace: "workspace-1",
  project: "project-demo",
  services: { web: { path: "." } },
};
const UPLOAD = "POST /api/cloud/services/service-web/source-deployments";
const FIRST_DEPLOY = ["--yes", "deploy", "--project", "fresh"];

serveMockApi();

async function refused(command: Promise<unknown>): Promise<CliError> {
  const error: unknown = await command.then(
    () => assert.fail("the command went through"),
    (cause: unknown) => cause,
  );
  assert.ok(error instanceof CliError);
  return error;
}

async function linkTo(
  t: TestContext,
  target: string,
  path: string,
  type: "file" | "junction",
): Promise<boolean> {
  await mkdir(dirname(path), { recursive: true });
  return symlink(target, path, type).then(
    () => true,
    () => {
      t.skip("symbolic links cannot be created here");
      return false;
    },
  );
}

function deployedService(): void {
  api.services.push({
    id: "service-web",
    name: "web",
    status: "online",
    primaryHost: null,
  });
}

/** The fixture's folder, linked, with a folder `work` inside it to run from. */
async function linkedParent() {
  const current = await scripted("demo");
  await writeProjectConfig(current.root, CONFIG);
  const work = join(current.root, "work");
  await mkdir(work);
  await writeFile(join(work, "Dockerfile"), "FROM node:22\nEXPOSE 8080\n");
  current.runtime.cwd = work;
  deployedService();
  return { ...current, work };
}

/** Until the test ends, `.antelope` and what it holds have another owner. */
function givenByAnotherUser(t: TestContext): void {
  const read = fs.lstat;
  mock.method(fs, "lstat", async (path: string) => {
    const stats = await read(path);
    if (path.includes(".antelope")) stats.uid += 1;
    return stats;
  });
  syncBuiltinESMExports();
  t.after(() => {
    mock.restoreAll();
    syncBuiltinESMExports();
  });
}

describe("a project link that is a symbolic link", () => {
  for (const isThere of [true, false]) {
    test(`link leaves ${isThere ? "a file" : "no file"} outside the folder as it was, and asks the API nothing`, async (t) => {
      const current = await scripted("demo");
      const outside = join(current.root, "..", "notes.txt");
      if (isThere) await writeFile(outside, "mine\n");
      if (!(await linkTo(t, outside, join(current.root, LINK), "file"))) return;
      const error = await refused(
        run(current.runtime, ["link", "demo", "--service", "web=."]),
      );
      assert.equal(error.code, "project_link_outside");
      assert.match(told(error), /leads outside the project folder/);
      if (isThere) assert.equal(await readFile(outside, "utf8"), "mine\n");
      else await assert.rejects(access(outside));
      assert.deepEqual(api.requests, []);
    });
  }

  test("a first deploy creates nothing when .antelope leads outside the folder", async (t) => {
    const current = await scripted("fresh");
    const outside = join(current.root, "..", "elsewhere");
    await mkdir(outside);
    const antelope = join(current.root, ".antelope");
    if (!(await linkTo(t, outside, antelope, "junction"))) return;
    const error = await refused(run(current.runtime, FIRST_DEPLOY));
    assert.equal(error.code, "project_link_outside");
    await assert.rejects(access(join(outside, "cloud.json")));
    assert.ok(!api.requests.some((request) => request.startsWith("POST")));
  });

  test("one that stays inside the folder is read and written", async (t) => {
    const current = await scripted("demo");
    await writeProjectConfig(current.root, CONFIG);
    const kept = join(current.root, "deploy.json");
    await rename(join(current.root, LINK), kept);
    if (!(await linkTo(t, kept, join(current.root, LINK), "file"))) return;
    deployedService();
    await run(current.runtime, ["deploy"]);
    assert.ok(api.requests.includes(UPLOAD));
    await run(current.runtime, ["link", "demo", "--service", "web=work"]);
    assert.match(await readFile(kept, "utf8"), /"path": "work"/);
  });
});

describe("a project link that names no service", () => {
  test("deploy fails and says to link one, instead of reporting a deployment", async () => {
    const current = await scripted("demo");
    await writeProjectConfig(current.root, { ...CONFIG, services: {} });
    const error = await refused(run(current.runtime, ["deploy"]));
    assert.equal(error.code, "project_link_empty");
    assert.match(told(error), /ajs cloud link <project> --service/);
    assert.ok(!api.requests.some((request) => request.startsWith("POST")));
  });
});

describe("a project link above the folder", () => {
  const skip =
    process.getuid === undefined && "files have no owner to compare here";

  test("deploys from any folder below when the project is one's own", async () => {
    const current = await linkedParent();
    await run(current.runtime, ["deploy"]);
    assert.ok(api.requests.includes(UPLOAD));
  });

  test(
    "deploys as another user than the one who owns the whole project",
    { skip },
    async (t) => {
      const current = await linkedParent();
      const { getuid } = process;
      t.after(() => {
        process.getuid = getuid;
      });
      process.getuid = () => Number.MAX_SAFE_INTEGER;
      await run(current.runtime, ["deploy"]);
      assert.ok(api.requests.includes(UPLOAD));
    },
  );

  test(
    "uploads nothing through the link of another user, and says what to do",
    { skip },
    async (t) => {
      const current = await linkedParent();
      givenByAnotherUser(t);
      const error = await refused(run(current.runtime, ["deploy"]));
      assert.equal(error.code, "project_link_foreign");
      assert.ok(told(error).includes(`run the command from ${current.root}`));
      assert.match(told(error, "fr"), /Un autre utilisateur de cette machine/);
      assert.equal(api.archive, null);
      current.runtime.cwd = current.root;
      await run(current.runtime, ["deploy"]);
      assert.ok(api.requests.includes(UPLOAD));
    },
  );

  test(
    "--project deploys the folder on its own instead",
    { skip },
    async (t) => {
      const current = await linkedParent();
      givenByAnotherUser(t);
      await run(current.runtime, FIRST_DEPLOY);
      assert.equal(
        (await readProjectConfig(current.work)).project,
        "project-new",
      );
    },
  );
});

describe("the folder of a service", () => {
  async function linkedTo(path: string) {
    const current = await scripted("demo");
    deployedService();
    await writeProjectConfig(current.root, {
      ...CONFIG,
      services: { web: { path } },
    });
    return current;
  }

  async function folderOf(root: string, path: string): Promise<void> {
    await mkdir(join(root, path), { recursive: true });
    await writeFile(join(root, path, "kept.txt"), "kept\n");
  }

  for (const path of [
    ".git",
    "./.git/",
    ".antelope",
    "node_modules/app",
    "apps/web/.git/hooks",
  ]) {
    test(`link and deploy refuse ${path}`, async () => {
      const { root, runtime } = await linkedTo(path);
      await folderOf(root, path);
      const error = await refused(run(runtime, ["deploy"]));
      assert.equal(error.code, "service_path_left_out");
      assert.equal(error.detail, path);
      assert.match(told(error), /leaves out the service folder/);
      assert.match(told(error, "fr"), /laisse de côté le dossier de service/);
      assert.equal(api.archive, null);
      const before = await readFile(join(root, LINK), "utf8");
      const unlinked = await refused(
        run(runtime, ["link", "demo", "--service", `web=${path}`]),
      );
      assert.equal(unlinked.code, "service_path_left_out");
      assert.equal(await readFile(join(root, LINK), "utf8"), before);
    });
  }

  for (const [name, target, path] of [
    ["to one", ".git", "app"],
    ["to a folder above one", ".", "app/.git"],
    ["inside one", "source", "node_modules/app"],
  ]) {
    test(`deploy refuses a symbolic link ${name}`, async (t) => {
      const { root, runtime } = await linkedTo(path);
      await folderOf(root, target);
      await folderOf(root, ".git");
      const link = path.replace("/.git", "");
      if (!(await linkTo(t, join(root, target), join(root, link), "junction")))
        return;
      const error = await refused(run(runtime, ["deploy"]));
      assert.equal(error.code, "service_path_left_out");
      assert.equal(api.archive, null);
    });
  }

  for (const path of ["apps/web", ".github/site", "node_modules.old/app"]) {
    test(`${path} deploys, named or reached through a symbolic link`, async (t) => {
      const { root, runtime } = await linkedTo(path);
      await folderOf(root, path);
      await run(runtime, ["deploy"]);
      assert.ok(api.archive);
      assert.deepEqual(await archiveNames(api.archive), ["kept.txt"]);
      api.archive = null;
      if (!(await linkTo(t, join(root, path), join(root, "app"), "junction")))
        return;
      await run(runtime, ["link", "demo", "--service", "web=app"]);
      await run(runtime, ["deploy"]);
      assert.ok(api.archive);
      assert.deepEqual(await archiveNames(api.archive), ["kept.txt"]);
    });
  }

  test("a folder or a Dockerfile that is gone is named with the link to fix, not as a system error", async () => {
    const { root, runtime } = await linkedTo("moved");
    const folder = await refused(run(runtime, ["deploy"]));
    assert.equal(folder.code, "service_path_missing");
    assert.match(told(folder), /No folder \\"moved\\"/);
    assert.match(told(folder, "fr"), /Aucun dossier « moved »/);
    await folderOf(root, "moved");
    await writeProjectConfig(root, {
      ...CONFIG,
      services: { web: { path: "moved", dockerfile: "web.Dockerfile" } },
    });
    const dockerfile = await refused(run(runtime, ["deploy"]));
    assert.equal(dockerfile.code, "dockerfile_missing");
    assert.match(told(dockerfile), /No Dockerfile \\"web\.Dockerfile\\"/);
    assert.match(
      told(dockerfile, "fr"),
      /Aucun Dockerfile « web\.Dockerfile »/,
    );
    assert.equal(api.archive, null);
  });

  test("a project kept in a node_modules folder deploys", async () => {
    const { root, runtime } = await linkedTo("web");
    const inner = join(root, "node_modules", "project");
    await folderOf(root, "node_modules/project/web");
    await mkdir(join(inner, ".antelope"));
    await rename(join(root, LINK), join(inner, LINK));
    runtime.cwd = inner;
    await run(runtime, ["deploy"]);
    assert.ok(api.archive);
    assert.deepEqual(await archiveNames(api.archive), ["kept.txt"]);
  });
});

describe("other files read of the folder", () => {
  test("a .cloudignore or a Dockerfile that leads outside is not read", async (t) => {
    const { root } = await scripted("demo");
    const outside = join(root, "..", "outside.txt");
    await writeFile(outside, "EXPOSE 9999\n.cloudignore\n");
    await rename(join(root, "Dockerfile"), join(root, "own.Dockerfile"));
    if (!(await linkTo(t, outside, join(root, "Dockerfile"), "file"))) return;
    assert.equal((await detectApp(root)).port, null);
    await rename(join(root, "Dockerfile"), join(root, ".cloudignore"));
    const error = await refused(createSourceArchive(root));
    assert.equal(error.code, "source_link_outside");
    assert.equal(error.detail, ".cloudignore");
  });
});
