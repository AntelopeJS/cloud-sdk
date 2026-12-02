import { type Stats } from "node:fs";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { buffer } from "node:stream/consumers";
import { createGzip } from "node:zlib";
import ignore from "ignore";
import { pack } from "tar-stream";
import { CliError } from "./errors.js";

const DEFAULT_IGNORES = [".git", "node_modules", ".antelope"];
const DEFAULT_IGNORE_SET = new Set(DEFAULT_IGNORES);
/** Every entry gets the same mtime so the same tree always packs to the same bytes. */
const ENTRY_MTIME = new Date(0);
const BYTES_PER_MIB = 1024 * 1024;
const BYTES_PER_GIB = 1024 * BYTES_PER_MIB;
const SIZE_DIGITS = 1;

/** The bounds an upload must fit before it is sent. */
export interface SourceLimits {
  /** Files the archive holds. */
  files: number;
  /** Bytes those files add up to. */
  expandedBytes: number;
  /** Bytes of the compressed archive, what is sent. */
  archiveBytes: number;
}

/**
 * The source-deployments route's bounds, checked before anything is sent as
 * the console checks them. What is sent stays below the 100 MB request body
 * Cloudflare forwards.
 */
export const SOURCE_LIMITS: SourceLimits = {
  files: 100_000,
  expandedBytes: BYTES_PER_GIB,
  archiveBytes: 95 * BYTES_PER_MIB,
};

interface PackedFile {
  name: string;
  path: string;
  stats: Stats;
}

async function ignoreRules(root: string): Promise<string[]> {
  try {
    return [
      ...DEFAULT_IGNORES,
      ...(await readFile(join(root, ".cloudignore"), "utf8")).split("\n"),
    ];
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
      throw error;
    return DEFAULT_IGNORES;
  }
}

async function filesUnder(
  root: string,
  filter: ReturnType<typeof ignore>,
  directory = root,
): Promise<string[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const path = join(directory, entry.name);
      const name = tarName(relative(root, path));
      if (entry.isDirectory()) {
        return DEFAULT_IGNORE_SET.has(entry.name)
          ? []
          : filesUnder(root, filter, path);
      }
      return filter.ignores(name) ? [] : [name];
    }),
  );
  return nested.flat().sort();
}

function tarName(path: string): string {
  return path.split(sep).join("/");
}

const DOCKERFILE = "Dockerfile";

/**
 * The Dockerfile a service names, once it is known to be a file of the
 * service folder. `link` checks the path it is given, but `deploy` reads it
 * back from `.antelope/cloud.json`, a committed file anyone who can change
 * the repository can edit: without this check a path such as
 * `../../.ssh/id_ed25519`, or one through a symlinked folder, would pack a
 * file of the deployer's machine into the upload.
 *
 * @throws CliError `service_path_outside_project` when the path leaves the folder.
 */
async function containedDockerfile(
  root: string,
  dockerfile: string,
): Promise<string> {
  const path = join(root, dockerfile);
  const [folder, target] = await Promise.all([realpath(root), realpath(path)]);
  const inside = relative(folder, target);
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) {
    throw new CliError("service_path_outside_project", dockerfile);
  }
  return path;
}

function sizeOf(bytes: number): string {
  return bytes >= BYTES_PER_GIB
    ? `${(bytes / BYTES_PER_GIB).toFixed(SIZE_DIGITS)} GiB`
    : `${(bytes / BYTES_PER_MIB).toFixed(SIZE_DIGITS)} MiB`;
}

/**
 * @throws CliError `source_too_many_files` or `source_too_large`, with what
 * the folder holds, before any file is read.
 */
function assertFolderFits(files: PackedFile[], limits: SourceLimits): void {
  if (files.length > limits.files) {
    throw new CliError("source_too_many_files", files.length.toString());
  }
  const bytes = files.reduce((total, file) => total + file.stats.size, 0);
  if (bytes > limits.expandedBytes) {
    throw new CliError("source_too_large", sizeOf(bytes));
  }
}

/**
 * The service folder as a gzipped tar archive. With `dockerfile`, that file
 * is packed as the archive's `Dockerfile`, in place of the folder's own.
 *
 * @throws CliError `source_too_many_files`, `source_too_large` or
 * `source_archive_too_large` when the folder is over `limits`.
 */
export async function createSourceArchive(
  root: string,
  dockerfile?: string,
  limits: SourceLimits = SOURCE_LIMITS,
): Promise<Buffer> {
  const suppliedDockerfile = dockerfile
    ? await containedDockerfile(root, dockerfile)
    : undefined;
  const filter = ignore().add(await ignoreRules(root));
  const listed = await filesUnder(root, filter);
  const names = dockerfile
    ? [...new Set([...listed, DOCKERFILE])].sort()
    : listed;
  const candidates = await Promise.all(
    names.map(async (name) => {
      const path =
        suppliedDockerfile && name === DOCKERFILE
          ? suppliedDockerfile
          : join(root, name);
      return { name, path, stats: await lstat(path) };
    }),
  );
  const files = candidates.filter((file) => file.stats.isFile());
  assertFolderFits(files, limits);
  const archive = pack();
  const compressed = buffer(archive.pipe(createGzip()));
  for (const file of files) {
    archive.entry(
      { name: file.name, mode: file.stats.mode, mtime: ENTRY_MTIME },
      await readFile(file.path),
    );
  }
  archive.finalize();
  const sent = await compressed;
  if (sent.length > limits.archiveBytes) {
    throw new CliError("source_archive_too_large", sizeOf(sent.length));
  }
  return sent;
}
