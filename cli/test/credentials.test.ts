import assert from "node:assert/strict";
import {
  chmod,
  mkdir,
  mkdtemp,
  open,
  readFile,
  rename,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import {
  deleteCredentials,
  readCredentials,
  writeCredentials,
} from "../src/config.js";
import { CliError } from "../src/errors.js";

const SAVED = {
  apiUrl: "https://api.example.test",
  consoleUrl: "https://console.example.test",
  token: "secret-token",
  workspace: "workspace-1",
};

async function configHomeHolding(text: string): Promise<string> {
  const home = await mkdtemp(join(tmpdir(), "cloud-credentials-"));
  const path = join(home, "antelopejs", "cloud.json");
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
  return home;
}

describe("saved credentials", () => {
  test("reads back what login saved", async () => {
    const home = await mkdtemp(join(tmpdir(), "cloud-credentials-"));
    await writeCredentials(home, SAVED);
    assert.deepEqual(await readCredentials(home), SAVED);
  });

  test("deletes a session file it cannot read, and the file a link leads to", async (t) => {
    if (process.platform === "win32")
      return t.skip("Windows has no such file modes");
    const home = await configHomeHolding(JSON.stringify(SAVED));
    const path = join(home, "antelopejs", "cloud.json");
    await chmod(path, 0o000);
    assert.equal(await deleteCredentials(home), true);
    await assert.rejects(stat(path), { code: "ENOENT" });
    assert.equal(await deleteCredentials(home), false);

    const elsewhere = join(home, "dotfiles.json");
    await writeCredentials(home, SAVED);
    await rename(path, elsewhere);
    await symlink(elsewhere, path);
    assert.equal(await deleteCredentials(home), true);
    await assert.rejects(stat(elsewhere), { code: "ENOENT" });
    assert.equal(await deleteCredentials(home), false);
  });

  test("never writes the token to a file others opened while they could read it", async (t) => {
    if (process.platform === "win32")
      return t.skip("Windows has no such file modes");
    const home = await configHomeHolding("{}");
    const path = join(home, "antelopejs", "cloud.json");
    await chmod(path, 0o644);
    const reader = await open(path, "r");
    await writeCredentials(home, SAVED);
    const seen = await reader.readFile("utf8");
    await reader.close();
    assert.doesNotMatch(seen, /secret-token/);
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    assert.match(await readFile(path, "utf8"), /secret-token/);
  });

  test("reads anything that is not a complete session as signed out", async () => {
    const texts = [
      "",
      '{"apiUrl":"https://api.exam',
      "null",
      "[]",
      "7",
      JSON.stringify({ ...SAVED, token: 5 }),
      JSON.stringify({ ...SAVED, token: "" }),
      JSON.stringify({ ...SAVED, workspace: undefined }),
      JSON.stringify({ ...SAVED, apiUrl: ["https://api.example.test"] }),
      JSON.stringify({ ...SAVED, consoleUrl: undefined }),
    ];
    for (const text of texts) {
      const home = await configHomeHolding(text);
      await assert.rejects(
        readCredentials(home),
        (error) =>
          error instanceof CliError && error.code === "not_authenticated",
        text,
      );
    }
  });
});
