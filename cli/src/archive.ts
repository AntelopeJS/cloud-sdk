import { type Stats } from "node:fs";
import {
  lstat,
  readdir,
  readFile,
  readlink,
  realpath,
  stat,
} from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { Transform } from "node:stream";
import { buffer } from "node:stream/consumers";
import { createGzip } from "node:zlib";
import ignore, { type Ignore } from "ignore";
import { pack } from "tar-stream";
import {
  DEFAULT_IGNORES,
  existingPath,
  isInDefaultIgnores,
  isOutside,
} from "./containment.js";
import { CliError } from "./errors.js";

/**
 * Gitignore lines read ahead of the folder's `.cloudignore`, which can take a
 * file back with `!`: env files hold secrets, their templates do not. The
 * console and the platform apply the same lines.
 */
const ENV_RULES = [
  ".env",
  ".env.*",
  "!.env.example",
  "!.env.sample",
  "!.env.template",
];
const DEFAULT_RULES = [...DEFAULT_IGNORES, ...ENV_RULES];
const ENV_FILES = ignore().add(ENV_RULES);
/**
 * Files read for registry credentials, and their rule: the platform and the
 * console (`src/builds/context-exclusions.ts` in AntelopeJS/cloud) apply the
 * same, byte for byte.
 */
const REGISTRY_CONFIG_NAMES = new Set([".npmrc", ".yarnrc.yml"]);
/** A line of `.npmrc` or `.yarnrc.yml` setting a credential, and its value. */
const CREDENTIAL_SETTING =
  /^\s*["']?(?:\S*:)?(?:_authToken|_auth|_password|npmAuthToken|npmAuthIdent)["']?\s*[=:](?!\s*(?:""|'')[\s,}]*$)\s*["']?([^"'\s]*)/;
/** A credential set inside a YAML mapping written `{ key: value }`, and its value. */
const INLINE_CREDENTIAL =
  /([{,][ \t]*["']?(?:_authToken|_auth|_password|npmAuthToken|npmAuthIdent)["']?\s*:\s*)(\$\{[^{}]*\}|"(?:[^"\\]|\\.)*"|'[^']*'|[^\s"'{},][^{},\n]*)/g;
/**
 * A value npm or Yarn reads from the environment, with no fallback text
 * (`${NAME:-text}`, `${NAME-text}`): the file holds no secret.
 */
const ENVIRONMENT_REFERENCE = /^\$\{[^}-]*-?\}$/;
/** Every entry gets the same mtime so the same tree always packs to the same bytes. */
const ENTRY_MTIME = new Date(0);
const BYTES_PER_MIB = 1024 * 1024;
const BYTES_PER_GIB = 1024 * BYTES_PER_MIB;
const SIZE_DIGITS = 1;
const GZIP_BLOCK_BYTES = 64 * 1024;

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

/** A file or a link of the folder, by tar name, and whether the upload leaves it out. */
interface ListedFile {
  name: string;
  isLink: boolean;
  isIgnored: boolean;
}

const CLOUDIGNORE = ".cloudignore";

/** @throws CliError `source_link_outside` when `.cloudignore` is a link that leaves the folder. */
async function ignoreRules(root: string): Promise<string[]> {
  try {
    const path = await realpath(join(root, CLOUDIGNORE));
    if (isOutside(await realpath(root), path))
      throw new CliError("source_link_outside", CLOUDIGNORE);
    return [...DEFAULT_RULES, ...(await readFile(path, "utf8")).split("\n")];
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
      throw error;
    return DEFAULT_RULES;
  }
}

/**
 * The files of the folder, outside the default ignored folders. A link is
 * also tested as a folder, so a `.cloudignore` line such as `shared/` leaves
 * out the link `shared` to a folder. An ignored folder that cannot be read
 * lists nothing: none of it would be sent.
 */
async function filesUnder(
  root: string,
  filter: Ignore,
  directory = root,
): Promise<ListedFile[]> {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map(async (entry) => {
      const path = join(directory, entry.name);
      const name = tarName(relative(root, path));
      if (entry.isDirectory()) {
        if (isInDefaultIgnores(entry.name)) return [];
        return filesUnder(root, filter, path).catch((error: unknown) => {
          if (filter.ignores(`${name}/`)) return [];
          throw error;
        });
      }
      const isLink = entry.isSymbolicLink();
      const isIgnored =
        filter.ignores(name) || (isLink && filter.ignores(`${name}/`));
      return [{ name, isLink, isIgnored }];
    }),
  );
  return nested.flat();
}

function namesOf(files: ListedFile[]): string[] {
  return files.map((file) => file.name).sort();
}

/** The tar names of what links of the folder lead to, inside it; a link to nothing has none. */
async function linkedNames(
  folder: string,
  links: ListedFile[],
): Promise<string[]> {
  const targets = await Promise.all(
    links.map(({ name }) => realpath(join(folder, name)).catch(() => folder)),
  );
  return targets
    .filter((target) => target !== folder && !isOutside(folder, target))
    .map((target) => tarName(relative(folder, target)));
}

/** What an upload takes from a folder. */
interface UploadPlan {
  files: ListedFile[];
  /** Whether the upload leaves a path out, by the rules or as what a left out env file links to. */
  ignores: (name: string) => boolean;
  /** Whether a path is an env file, by its name or as what a left out one links to. */
  isEnvFile: (name: string) => boolean;
  /** Whether a path is a registry file, by its name or as what one of that name links to. */
  isRegistryFile: (name: string) => boolean;
}

/**
 * Reads the folder and its rules. A secret stays one under the name a link
 * leads to: `.env` linked to `secrets/prod` leaves out both, until
 * `.cloudignore` takes either back.
 */
async function uploadPlan(root: string): Promise<UploadPlan> {
  const rules = ignore().add(await ignoreRules(root));
  const [folder, files] = await Promise.all([
    realpath(root),
    filesUnder(root, rules),
  ]);
  const links = files.filter((file) => file.isLink);
  const [secrets, registryTargets] = await Promise.all([
    linkedNames(
      folder,
      links.filter((link) => link.isIgnored && ENV_FILES.ignores(link.name)),
    ),
    linkedNames(
      folder,
      links.filter((link) => isRegistryConfig(link.name)),
    ),
  ]);
  const isLinkedSecret = (name: string): boolean =>
    secrets.some((path) => name === path || name.startsWith(`${path}/`)) &&
    !rules.test(name).unignored;
  return {
    files: files.map((file) => ({
      ...file,
      isIgnored: file.isIgnored || isLinkedSecret(file.name),
    })),
    ignores: (name) => rules.ignores(name) || isLinkedSecret(name),
    isEnvFile: (name) => ENV_FILES.ignores(name) || isLinkedSecret(name),
    isRegistryFile: (name) =>
      isRegistryConfig(name) || registryTargets.includes(name),
  };
}

function tarName(path: string): string {
  return path.split(sep).join("/");
}

const DOCKERFILE = "Dockerfile";

/** Whether the upload leaves a path of the folder out, by its rules or its default folders. */
function isLeftOut(filter: Pick<Ignore, "ignores">, name: string): boolean {
  return filter.ignores(name) || isInDefaultIgnores(name);
}

/**
 * The Dockerfile a service names, its links followed, once it is known to be
 * a file of the service folder that the upload would hold. `link` checks the
 * path it is given, but `deploy` reads it back from `.antelope/cloud.json`, a
 * committed file anyone who can change the repository can edit: without this
 * check a path such as `../../.ssh/id_ed25519`, or one through a symlinked
 * folder, would pack a file of the deployer's machine into the upload.
 *
 * @throws CliError `dockerfile_missing` when there is no such file,
 * `service_path_outside_project` when the path leaves the folder,
 * `dockerfile_left_out` when the upload leaves out the file it names
 * or the one it links to.
 */
async function containedDockerfile(
  root: string,
  dockerfile: string,
  filter: Pick<Ignore, "ignores">,
): Promise<string> {
  const path = join(root, dockerfile);
  const [folder, target] = await Promise.all([
    realpath(root),
    existingPath(path, "dockerfile_missing", dockerfile),
  ]);
  if (isOutside(root, path) || isOutside(folder, target) || target === folder)
    throw new CliError("service_path_outside_project", dockerfile);
  const names = [relative(root, path), relative(folder, target)].map(tarName);
  if (names.some((name) => isLeftOut(filter, name)))
    throw new CliError("dockerfile_left_out", dockerfile);
  if (!(await stat(target)).isFile())
    throw new CliError("dockerfile_missing", dockerfile);
  return target;
}

/**
 * The target a link of the folder is packed with: relative and
 * `/`-separated, as the platform accepts it, to where the link resolves.
 * Null when that is outside the folder. Only the path is resolved: what a
 * link points to is never read.
 *
 * @param folder The service folder, its real path
 * @param name The link's path in the archive
 */
async function containedLinkTarget(
  folder: string,
  name: string,
): Promise<string | null> {
  const path = join(folder, name);
  const at = dirname(path);
  const reached = await realpath(path).catch(async (error: unknown) => {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return resolve(at, await readlink(path));
    throw error;
  });
  if (isOutside(folder, reached)) return null;
  return tarName(relative(at, reached)) || ".";
}

function sizeOf(bytes: number): string {
  return bytes >= BYTES_PER_GIB
    ? `${(bytes / BYTES_PER_GIB).toFixed(SIZE_DIGITS)} GiB`
    : `${(bytes / BYTES_PER_MIB).toFixed(SIZE_DIGITS)} MiB`;
}

/**
 * A registry file without its credentials: every line setting a token, a
 * password or basic credentials goes, with the lines indented under it, where
 * YAML carries on a value; every other line stays as written. Inside a YAML
 * mapping written `{ key: value }`, the value alone is emptied. A value read
 * from the environment (`${NPM_TOKEN}`) is no credential.
 *
 * @returns The text to pack; null when the file sets no credential
 */
function withoutCredentials(text: string): string | null {
  const emptied = text.replace(
    INLINE_CREDENTIAL,
    (setting, key: string, value: string) =>
      ENVIRONMENT_REFERENCE.test(value.replace(/^["']|["']$/g, ""))
        ? setting
        : `${key}""`,
  );
  const lines = emptied.split("\n");
  let removedIndent = -1;
  const kept = lines.filter((line) => {
    const indent = line.search(/\S/);
    if (indent === -1) return true;
    if (removedIndent !== -1 && indent > removedIndent) return false;
    const value = CREDENTIAL_SETTING.exec(line)?.[1];
    const isCredential =
      value !== undefined && !ENVIRONMENT_REFERENCE.test(value);
    removedIndent = isCredential ? indent : -1;
    return !isCredential;
  });
  const built = kept.join("\n");
  return built === text ? null : built;
}

/** Whether a file of the folder is a registry file, by its name. */
function isRegistryConfig(path: string): boolean {
  return REGISTRY_CONFIG_NAMES.has(basename(path));
}

/** A file's content as packed: a registry file loses its credentials, whatever name it is packed under. */
async function packedContent(
  path: string,
  isRegistryFile: boolean,
): Promise<Buffer> {
  const content = await readFile(path);
  if (!isRegistryFile) return content;
  const kept = withoutCredentials(content.toString("utf8"));
  return kept === null ? content : Buffer.from(kept);
}

/** What packing a folder leaves out or changes that the user is told of. */
export interface UploadNotice {
  /** Env files the rules leave out, and what they link to, which the build may read. */
  envFiles: string[];
  /**
   * `.npmrc` and `.yarnrc.yml` files, or what they link to, packed without
   * the lines that set a registry credential: the image would carry them.
   */
  credentialFiles: string[];
}

/** What {@link createSourceArchive} leaves out of the folder, or changes. */
export async function uploadNotice(root: string): Promise<UploadNotice> {
  const plan = await uploadPlan(root);
  const envFiles = plan.files.filter(
    (file) => file.isIgnored && plan.isEnvFile(file.name),
  );
  const kept = plan.files.filter((file) => !file.isIgnored);
  const changed = await Promise.all(
    namesOf(kept).map(async (name) => {
      const path = join(root, name);
      if (!plan.isRegistryFile(name)) return [];
      if (!(await lstat(path)).isFile()) return [];
      const content = await readFile(path, "utf8");
      return withoutCredentials(content) === null ? [] : [name];
    }),
  );
  return { envFiles: namesOf(envFiles), credentialFiles: changed.flat() };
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
 * Joins chunks into blocks of at most 64 KiB, as gzip makes one trip to the
 * thread pool per chunk. A chunk of that size or more goes through uncopied.
 */
function inBlocks(): Transform {
  let held: Buffer[] = [];
  let heldBytes = 0;
  return new Transform({
    transform(chunk: Buffer, _encoding, done) {
      if (heldBytes + chunk.length > GZIP_BLOCK_BYTES) {
        this.push(Buffer.concat(held));
        held = [];
        heldBytes = 0;
      }
      if (chunk.length >= GZIP_BLOCK_BYTES) return done(null, chunk);
      held.push(chunk);
      heldBytes += chunk.length;
      done();
    },
    flush(done) {
      done(null, Buffer.concat(held));
    },
  });
}

/**
 * The service folder as a gzipped tar archive. With `dockerfile`, that file
 * is packed as the archive's `Dockerfile`, in place of the folder's own. A
 * link that stays inside the folder is packed as a link.
 *
 * @throws CliError `dockerfile_left_out` when the upload leaves out that
 * Dockerfile, `source_link_outside` naming the links that leave the folder,
 * `source_too_many_files` or `source_too_large`, before any file is read;
 * `source_archive_too_large` when the archive is over `limits`.
 */
export async function createSourceArchive(
  root: string,
  dockerfile?: string,
  limits: SourceLimits = SOURCE_LIMITS,
): Promise<Buffer> {
  const plan = await uploadPlan(root);
  const suppliedDockerfile = dockerfile
    ? await containedDockerfile(root, dockerfile, plan)
    : undefined;
  const listed = namesOf(plan.files.filter((file) => !file.isIgnored));
  const names = dockerfile
    ? [...new Set([...listed, DOCKERFILE])].sort()
    : listed;
  const folder = await realpath(root);
  const entries = await Promise.all(
    names.map(async (name) => {
      if (suppliedDockerfile && name === DOCKERFILE) {
        const path = suppliedDockerfile;
        return { name, path, stats: await stat(path), linkname: null };
      }
      const path = join(root, name);
      const stats = await lstat(path);
      const linkname = stats.isSymbolicLink()
        ? await containedLinkTarget(folder, name)
        : null;
      return { name, path, stats, linkname };
    }),
  );
  const escaping = entries
    .filter((entry) => entry.stats.isSymbolicLink() && entry.linkname === null)
    .map((entry) => entry.name);
  if (escaping.length > 0) {
    throw new CliError("source_link_outside", {
      detail: escaping[0],
      details: escaping.length > 1 ? escaping : [],
    });
  }
  assertFolderFits(
    entries.filter((entry) => entry.stats.isFile()),
    limits,
  );
  const archive = pack();
  const compressed = buffer(archive.pipe(inBlocks()).pipe(createGzip()));
  for (const { name, path, stats, linkname } of entries) {
    const header = { name, mode: stats.mode, mtime: ENTRY_MTIME };
    if (linkname !== null) {
      archive.entry({ ...header, type: "symlink", linkname });
    } else if (stats.isFile()) {
      const source =
        path === suppliedDockerfile ? tarName(relative(folder, path)) : name;
      const isRegistryFile = plan.isRegistryFile(source);
      archive.entry(header, await packedContent(path, isRegistryFile));
    }
  }
  archive.finalize();
  const sent = await compressed;
  if (sent.length > limits.archiveBytes) {
    throw new CliError("source_archive_too_large", sizeOf(sent.length));
  }
  return sent;
}
