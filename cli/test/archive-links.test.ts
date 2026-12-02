import assert from "node:assert/strict";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { describe, test, type TestContext } from "node:test";
import { gunzipSync } from "node:zlib";
import { extract } from "tar-stream";
import { createSourceArchive } from "../src/archive.js";
import { describeFailure } from "../src/error-messages.js";
import { CliError } from "../src/errors.js";

/** An entry as the platform reads it: a file's content, or a link's target. */
type Entry = { file: string } | { link: string };

async function entriesOf(archive: Buffer): Promise<Record<string, Entry>> {
  const unpack = extract();
  const entries: Record<string, Entry> = {};
  unpack.end(gunzipSync(archive));
  for await (const entry of unpack) {
    const { name, type, linkname } = entry.header;
    const content = await buffer(entry);
    entries[name] =
      type === "symlink"
        ? { link: linkname ?? "" }
        : { file: content.toString("utf8") };
  }
  return entries;
}

/**
 * A service folder `app` beside a folder `outside`, or null where this
 * machine cannot create symbolic links.
 */
async function folders(
  t: TestContext,
): Promise<{ app: string; outside: string } | null> {
  const parent = await mkdtemp(join(tmpdir(), "cloud-links-"));
  const app = join(parent, "app");
  const outside = join(parent, "outside");
  await mkdir(join(app, "config"), { recursive: true });
  await mkdir(join(app, "assets"));
  await mkdir(join(outside, "deep"), { recursive: true });
  await writeFile(join(app, "server.js"), "server");
  await writeFile(join(app, "config", "prod.js"), "prod");
  await writeFile(join(app, "assets", "logo.svg"), "logo");
  await writeFile(join(outside, "secret.txt"), "not for upload");
  const linked = await symlink("server.js", join(app, "probe"), "file").then(
    () => true,
    () => false,
  );
  if (!linked) {
    t.skip("symbolic links cannot be created here");
    return null;
  }
  await writeFile(join(app, ".cloudignore"), "probe\n");
  return { app, outside };
}

async function refusal(archive: Promise<Buffer>): Promise<CliError> {
  const error: unknown = await archive.then(
    () => assert.fail("the folder was packed"),
    (cause: unknown) => cause,
  );
  assert.ok(error instanceof CliError);
  return error;
}

describe("source archive: links", () => {
  test("packs a link that stays inside the folder as a link, never as what it points to", async (t) => {
    const made = await folders(t);
    if (!made) return;
    const { app } = made;
    await symlink("config/prod.js", join(app, "config.js"), "file");
    await symlink("assets", join(app, "public"), "dir");
    await symlink(join(app, "assets"), join(app, "static"), "junction");
    await symlink("../app/server.js", join(app, "main.js"), "file");
    await symlink("gone.js", join(app, "missing.js"), "file");
    assert.deepEqual(await entriesOf(await createSourceArchive(app)), {
      ".cloudignore": { file: "probe\n" },
      "assets/logo.svg": { file: "logo" },
      "config.js": { link: "config/prod.js" },
      "config/prod.js": { file: "prod" },
      "main.js": { link: "server.js" },
      "missing.js": { link: "gone.js" },
      public: { link: "assets" },
      "server.js": { file: "server" },
      static: { link: "assets" },
    });
  });

  test("refuses every link that leaves the folder, through another link too, naming them", async (t) => {
    const made = await folders(t);
    if (!made) return;
    const { app, outside } = made;
    await symlink("../outside/secret.txt", join(app, "secret.txt"), "file");
    await symlink(outside, join(app, "shared"), "junction");
    await symlink("shared/secret.txt", join(app, "via.txt"), "file");
    const error = await refusal(createSourceArchive(app));
    assert.equal(error.code, "source_link_outside");
    assert.deepEqual(error.details, ["secret.txt", "shared", "via.txt"]);
    const problem = describeFailure(error, "en");
    assert.equal(
      problem?.title,
      'The link "secret.txt" points outside the folder',
    );
    assert.match(problem?.fixes?.[0] ?? "", /\.cloudignore/);
  });

  for (const line of ["shared", "shared/", "/shared/"]) {
    test(`leaves out a link to a folder the .cloudignore lists as ${line}`, async (t) => {
      const made = await folders(t);
      if (!made) return;
      const { app, outside } = made;
      await symlink(outside, join(app, "shared"), "junction");
      await writeFile(join(app, ".cloudignore"), `probe\n${line}\n`);
      const entries = await entriesOf(await createSourceArchive(app));
      assert.equal(Object.hasOwn(entries, "shared"), false);
      assert.equal(Object.hasOwn(entries, "server.js"), true);
    });
  }
});
