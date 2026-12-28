import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const CHECK = fileURLToPath(
  new URL("check-package-hosts.mjs", import.meta.url),
);
const root = mkdtempSync(path.join(tmpdir(), "package-hosts-test-"));

/**
 * A host under one of our domains that no deployment answers on, joined at
 * run time so the tracked tree never names a non-production host of ours.
 * @param {...string} labels
 */
const ownHost = (...labels) => labels.join(".");
const LEGACY = ownHost("legacy", "antelopejs", "com");
const UNLISTED = ownHost("unlisted", "antelopejs", "cloud");
const UNLISTED_EVENTS = ownHost("events", "unlisted", "antelopejs", "cloud");

/**
 * What the check says of one package that holds these files: packing one
 * takes npm about half a second, so the cases share two packages.
 * @param {string} name
 * @param {Record<string, string[]>} files The lines of each file, by its name
 */
function check(name, files) {
  const directory = path.join(root, name);
  mkdirSync(directory);
  writeFileSync(
    path.join(directory, "package.json"),
    JSON.stringify({ name, version: "1.0.0", files: Object.keys(files) }),
  );
  for (const [file, lines] of Object.entries(files))
    writeFileSync(path.join(directory, file), `${lines.join("\n")}\n`);
  return spawnSync(process.execPath, [CHECK, directory], {
    cwd: root,
    encoding: "utf8",
  });
}

after(() => rmSync(root, { recursive: true, force: true }));

describe("check-package-hosts", () => {
  it("passes production and reserved hosts, and the Apache-2.0 license text", () => {
    const result = check("clean", {
      "index.js": [
        'fetch("https://api.antelopejs.cloud/x"); "https://shop.antelopejs.io"; "http://api.example.test"',
      ],
      LICENSE: [
        "                              http://www.apache.org/licenses/",
      ],
    });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
  });
});

describe("check-package-hosts: a package that names what it must not", () => {
  const result = check("unsafe", {
    "staged.js": ['const url = "https://api-staging.example.test";'],
    "legacy.js": [`servers: [{ url: 'https://${LEGACY}' }]`],
    "hidden.js": [
      `const host = "${UNLISTED}"; const url = \`https://\${host}\`;`,
      `const events = "wss://${UNLISTED_EVENTS}/stream";`,
      'const spoof = "https://api.antelopejs.cloud@evil.net/x";',
      'const local = "http://localhost:5010";',
    ],
    "trailing.js": [
      "see https://evil.net, for details",
      "const local = `http://localhost:${port}/x`;",
      'const loopback = "http://[::1]:5010/x";',
      "const prod = `https://api.antelopejs.cloud${path}`;",
    ],
    "edges.js": [
      "See [docs](https://evil.net),[mail](mailto:support@example.com).",
      "https://evil.net,admin@example.com",
      'const feed = "https://team@ops@db.evil.net/feed";',
      'const db = "http://test_db:5432/app";',
      "see https://api.antelopejs.cloud... for more",
      'const u = `${secure ? "wss" : "ws"}://localhost:${port}/events`;',
      "const u = `https://${bucket}.s3.amazonaws.com/${key}`;",
    ],
  });

  /** @param {string} file */
  const findingsIn = (file) =>
    result.stderr
      .split("\n")
      .filter((line) => line.startsWith(`unsafe/${file}:`))
      .map((line) => line.slice(`unsafe/${file}:`.length));

  it("fails", () => {
    assert.equal(result.status, 1);
  });

  it("finds a staging endpoint", () => {
    assert.deepEqual(findingsIn("staged.js"), ["1: names staging"]);
  });

  it("finds a non-production host that does not say staging", () => {
    assert.deepEqual(findingsIn("legacy.js"), [`1: names host ${LEGACY}`]);
  });

  it("finds a host named without a scheme, another scheme or behind userinfo", () => {
    assert.deepEqual(findingsIn("hidden.js"), [
      `1: names host ${UNLISTED}`,
      `2: names host ${UNLISTED_EVENTS}`,
      "3: names host evil.net",
      "4: names host localhost",
    ]);
  });

  it("reads the host up to the punctuation or template that follows it", () => {
    assert.deepEqual(findingsIn("trailing.js"), [
      "1: names host evil.net",
      "2: names host localhost",
      "3: names host [::1]",
    ]);
  });

  it("keeps userinfo, underscores, ellipses and templates from hiding a host", () => {
    assert.deepEqual(findingsIn("edges.js"), [
      "1: names host evil.net",
      "2: names host evil.net",
      "3: names host db.evil.net",
      "4: names host test_db",
      "6: names host localhost",
      "7: names host s3.amazonaws.com",
    ]);
  });
});
