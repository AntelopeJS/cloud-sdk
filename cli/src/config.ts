import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { leadsOutside } from "./containment.js";
import { CliError } from "./errors.js";
import { isRecord, isString } from "./guards.js";
import type { Credentials, ProjectConfig, ServicePath } from "./types.js";

export const PROJECT_CONFIG_PATH = join(".antelope", "cloud.json");
const CREDENTIALS_PATH = join("antelopejs", "cloud.json");
const MISSING_FILE = "ENOENT";

/** A linked service: a `path` text and, if any, a `dockerfile` text. */
function isServicePath(service: unknown): service is ServicePath {
  return (
    isRecord(service) &&
    typeof service.path === "string" &&
    (service.dockerfile === undefined || typeof service.dockerfile === "string")
  );
}

function isProjectConfig(value: unknown): value is ProjectConfig {
  if (!isRecord(value) || typeof value.workspace !== "string") return false;
  if (typeof value.project !== "string" || !isRecord(value.services))
    return false;
  return Object.values(value.services).every(
    (service) => isServicePath(service) && service.path.trim() !== "",
  );
}

/** A saved session: the three values every request needs, and the console it was approved on. */
function isCredentials(value: unknown): value is Credentials {
  return (
    isRecord(value) &&
    isString(value.consoleUrl) &&
    [value.apiUrl, value.token, value.workspace].every(
      (field) => isString(field) && field !== "",
    )
  );
}

/** @throws CliError `not_authenticated` when no complete session is saved. */
export async function readCredentials(
  configHome: string,
): Promise<Credentials> {
  let value: unknown;
  try {
    value = JSON.parse(
      await readFile(join(configHome, CREDENTIALS_PATH), "utf8"),
    );
  } catch (error) {
    const isMissing =
      error instanceof Error && "code" in error && error.code === MISSING_FILE;
    if (!isMissing && !(error instanceof SyntaxError)) throw error;
  }
  if (!isCredentials(value)) throw new CliError("not_authenticated");
  return value;
}

/** The file holding the saved session, its links followed; null when there is none. */
async function savedSessionFile(path: string): Promise<string | null> {
  try {
    return await realpath(path);
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      error.code === MISSING_FILE
    )
      return null;
    throw error;
  }
}

/**
 * Saves the session in a new file only its owner can read, put in place of
 * the former one: whoever has that one open never sees the token.
 */
export async function writeCredentials(
  configHome: string,
  credentials: Credentials,
): Promise<void> {
  const path = join(configHome, CREDENTIALS_PATH);
  await mkdir(dirname(path), { recursive: true });
  const saved = (await savedSessionFile(path)) ?? path;
  const draft = `${saved}.${randomUUID()}.tmp`;
  try {
    await writeFile(draft, `${JSON.stringify(credentials, null, 2)}\n`, {
      flag: "wx",
      mode: 0o600,
    });
    await rename(draft, saved);
  } catch (error) {
    await rm(draft, { force: true });
    throw error;
  }
}

/**
 * Forgets the saved session, readable or not, with the file a link leads to;
 * false when there was none.
 */
export async function deleteCredentials(configHome: string): Promise<boolean> {
  const path = join(configHome, CREDENTIALS_PATH);
  const saved = await savedSessionFile(path);
  if (saved === null) return false;
  await rm(saved);
  await rm(path, { force: true });
  return true;
}

/**
 * Refuses a folder whose project link, or the `.antelope` folder holding it,
 * is a link that leads out of the folder.
 *
 * @throws CliError `project_link_outside` naming the link
 */
export async function assertLinkInside(root: string): Promise<void> {
  for (const path of [dirname(PROJECT_CONFIG_PATH), PROJECT_CONFIG_PATH]) {
    if (await leadsOutside(root, join(root, path)))
      throw new CliError("project_link_outside", join(root, path));
  }
}

async function holdsProjectLink(folder: string): Promise<boolean> {
  try {
    await lstat(join(folder, PROJECT_CONFIG_PATH));
    return true;
  } catch {
    return false;
  }
}

const ROOT_USER = 0;

/**
 * Whether the link of `root`, a folder above `start`, belongs to whoever runs
 * the command: it was written by them or by the machine's administrator, or
 * the linked folder, its link and `start` all have one owner, as in a
 * container that runs as another user than the one who checked the project
 * out. Windows gives files no such owner, so every link belongs there.
 */
async function isOwnLink(root: string, start: string): Promise<boolean> {
  const user = process.getuid?.();
  if (user === undefined) return true;
  const config = join(root, PROJECT_CONFIG_PATH);
  const [folder, from, ...link] = await Promise.all([
    stat(root),
    stat(start),
    lstat(dirname(config)),
    lstat(config),
    stat(config),
  ]);
  const owners = new Set([user, ROOT_USER]);
  if (folder.uid === from.uid) owners.add(folder.uid);
  return link.every((entry) => owners.has(entry.uid));
}

/**
 * Closest folder holding a project link, or null when none does.
 *
 * @throws CliError `project_link_outside` when that link leads out of its
 * folder, `project_link_foreign` when it is above `start` and someone else
 * placed it.
 */
export async function locateProjectRoot(start: string): Promise<string | null> {
  const from = resolve(start);
  let current = from;
  while (!(await holdsProjectLink(current))) {
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
  await assertLinkInside(current);
  if (current !== from && !(await isOwnLink(current, from)))
    throw new CliError("project_link_foreign", current);
  return current;
}

export async function findProjectRoot(start: string): Promise<string> {
  const root = await locateProjectRoot(start);
  if (root === null) throw new CliError("project_not_linked");
  return root;
}

/** The project link a text holds; null when it is not JSON, or not a link. */
function projectConfigOf(text: string): ProjectConfig | null {
  try {
    const value: unknown = JSON.parse(text);
    return isProjectConfig(value) ? value : null;
  } catch {
    return null;
  }
}

/** @throws CliError `invalid_project_config` when the file does not hold a link. */
export async function readProjectConfig(root: string): Promise<ProjectConfig> {
  const text = await readFile(join(root, PROJECT_CONFIG_PATH), "utf8");
  const config = projectConfigOf(text);
  if (config === null) throw new CliError("invalid_project_config");
  return config;
}

export async function writeProjectConfig(
  root: string,
  config: ProjectConfig,
): Promise<void> {
  await assertLinkInside(root);
  const path = join(root, PROJECT_CONFIG_PATH);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(config, null, 2)}\n`);
}
