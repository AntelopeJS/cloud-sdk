import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, normalize, relative, sep } from "node:path";
import { CliError } from "./errors.js";

/** Folders every upload leaves out, at any depth. */
export const DEFAULT_IGNORES = [".git", "node_modules", ".antelope"];

/** Whether a relative path is, or goes through, a folder every upload leaves out. */
export function isInDefaultIgnores(path: string): boolean {
  return normalize(path)
    .split(sep)
    .some((segment) => DEFAULT_IGNORES.includes(segment));
}

/** Whether a path is neither the folder nor below it, both as they are written. */
export function isOutside(folder: string, path: string): boolean {
  const inside = relative(folder, path);
  return inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside);
}

/**
 * The real path of what exists at `path`, its links followed.
 *
 * @throws CliError `code`, naming the path as `shown`, when nothing is there
 */
export async function existingPath(
  path: string,
  code: string,
  shown: string,
): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      throw new CliError(code, { detail: shown, cause: error });
    throw error;
  }
}

/**
 * Whether what exists at `path` is reached outside `folder`, once every link
 * is followed. A link to nothing counts as outside: a write would create its
 * target, wherever it is. A path that does not exist is not outside.
 */
export async function leadsOutside(
  folder: string,
  path: string,
): Promise<boolean> {
  try {
    await lstat(path);
  } catch {
    return false;
  }
  try {
    return isOutside(await realpath(folder), await realpath(path));
  } catch {
    return true;
  }
}
