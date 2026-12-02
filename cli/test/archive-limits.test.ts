import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { CloudApiError } from "@antelopejs/cloud-sdk";
import {
  createSourceArchive,
  SOURCE_LIMITS,
  type SourceLimits,
} from "../src/archive.js";
import { describeApiError, describeFailure } from "../src/error-messages.js";
import { CliError } from "../src/errors.js";
import { archiveContents } from "./cli-fixture.js";

const GZIP_MAGIC = [0x1f, 0x8b];
const COMPRESSIBLE_BYTES = 200_000;

async function folder(files: Record<string, string | Buffer>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "cloud-limits-"));
  for (const [name, content] of Object.entries(files))
    await writeFile(join(root, name), content);
  return root;
}

function within(limits: Partial<SourceLimits>): SourceLimits {
  return { ...SOURCE_LIMITS, ...limits };
}

async function refusal(archive: Promise<Buffer>): Promise<CliError> {
  const error: unknown = await archive.then(
    () => assert.fail("the folder was packed"),
    (cause: unknown) => cause,
  );
  assert.ok(error instanceof CliError);
  return error;
}

describe("source archive: compression and limits", () => {
  test("sends the folder as a gzipped tar, smaller than its files", async () => {
    const root = await folder({ "data.txt": "a".repeat(COMPRESSIBLE_BYTES) });
    const archive = await createSourceArchive(root);
    assert.deepEqual([...archive.subarray(0, 2)], GZIP_MAGIC);
    assert.ok(archive.length < COMPRESSIBLE_BYTES / 10, `${archive.length}`);
    assert.deepEqual(await archiveContents(archive), {
      "data.txt": "a".repeat(COMPRESSIBLE_BYTES),
    });
  });

  test("refuses more files than a source holds, naming the count", async () => {
    const root = await folder({ a: "", b: "", c: "" });
    const error = await refusal(
      createSourceArchive(root, undefined, within({ files: 2 })),
    );
    assert.equal(error.code, "source_too_many_files");
    assert.equal(error.detail, "3");
    await createSourceArchive(root, undefined, within({ files: 3 }));
  });

  test("counts the bytes of the files, not of the compressed archive, against the expanded bound", async () => {
    const root = await folder({ "zeros.bin": Buffer.alloc(2000) });
    const error = await refusal(
      createSourceArchive(root, undefined, within({ expandedBytes: 1999 })),
    );
    assert.equal(error.code, "source_too_large");
    await createSourceArchive(root, undefined, within({ expandedBytes: 2000 }));
  });

  test("counts the compressed bytes against the upload cap", async () => {
    const zeros = await folder({ "zeros.bin": Buffer.alloc(2000) });
    await createSourceArchive(zeros, undefined, within({ archiveBytes: 200 }));
    const noise = await folder({ "noise.bin": randomBytes(2000) });
    const error = await refusal(
      createSourceArchive(noise, undefined, within({ archiveBytes: 2000 })),
    );
    assert.equal(error.code, "source_archive_too_large");
  });

  test("tells the console's limits and the .cloudignore hint", () => {
    const files = describeFailure(
      new CliError("source_too_many_files", "100001"),
      "en",
    );
    assert.equal(files?.title, "Too many files: the folder holds 100001");
    assert.equal(files?.reason, "A source holds at most 100,000 files.");
    assert.match(files?.fixes?.[0] ?? "", /\.cloudignore/);
    const expanded = describeFailure(
      new CliError("source_too_large", "1.2 GiB"),
      "fr",
    );
    assert.equal(
      expanded?.reason,
      "Une source fait au plus 1 Gio une fois décompressée.",
    );
    const sent = describeFailure(
      new CliError("source_archive_too_large", "96.0 MiB"),
      "en",
    );
    assert.equal(sent?.title, "The archive exceeds 95 MiB");
    assert.equal(sent?.reason, "Compressed, the folder weighs 96.0 MiB.");
  });

  test("names the upload limit the server sends with its 413", () => {
    const refused = new CloudApiError(
      413,
      "cloud.errors.limits.upload_bytes",
      undefined,
      { limit: "50 MiB" },
    );
    assert.equal(
      describeApiError(refused, "en").title,
      "This upload is larger than 50 MiB, the most one deploy may send",
    );
    const fr = describeApiError(refused, "fr");
    assert.equal(
      fr.title,
      "Cet envoi dépasse 50 MiB, le maximum qu’un déploiement peut envoyer",
    );
    assert.match(fr.fixes?.[0] ?? "", /\.cloudignore/);
    const older = describeApiError(
      new CloudApiError(409, "cloud.errors.limits.upload_bytes"),
      "en",
    );
    assert.equal(older.title, "This upload is larger than the plan allows");
    const proxy = describeApiError(new CloudApiError(413, "Payload Too Large"));
    assert.equal(proxy.title, "The upload is larger than the API accepts");
  });

  test("tells a malformed upload apart from a too-large one", () => {
    for (const lang of ["en", "fr"]) {
      const problem = describeApiError(
        new CloudApiError(400, "cloud.errors.builds.invalid_upload"),
        lang,
      );
      assert.doesNotMatch(
        [problem.title, ...(problem.fixes ?? [])].join(" "),
        /MiB|Mio|cloudignore/,
      );
      assert.match(problem.title, /API/);
    }
  });
});
