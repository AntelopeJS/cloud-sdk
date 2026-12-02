import {
  lstat,
  readdir,
  readFile,
  readlink,
  realpath,
  stat,
} from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { buffer } from "node:stream/consumers";
import ignore from "ignore";
import { pack } from "tar-stream";
import { CliError } from "./errors.js";

const DEFAULT_IGNORES = [".git", "node_modules", ".antelope"];
const DEFAULT_IGNORE_SET = new Set(DEFAULT_IGNORES);
/** Every entry gets the same mtime so the same tree always packs to the same bytes. */
const ENTRY_MTIME = new Date(0);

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

/**
 * The files of the folder the filter keeps, by tar name. A link is also
 * tested as a folder, so a `.cloudignore` line such as `shared/` leaves out
 * the link `shared` to a folder.
 */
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
      const ignored =
        filter.ignores(name) ||
        (entry.isSymbolicLink() && filter.ignores(`${name}/`));
      return ignored ? [] : [name];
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

function isOutside(folder: string, path: string): boolean {
  const inside = relative(folder, path);
  return inside === ".." || inside.startsWith(`..${sep}`) || isAbsolute(inside);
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

/**
 * The service folder as a tar archive. With `dockerfile`, that file is packed
 * as the archive's `Dockerfile`, in place of the folder's own. A link that
 * stays inside the folder is packed as a link.
 *
 * @throws CliError `source_link_outside` naming the links that leave the
 * folder, before any file is read.
 */
export async function createSourceArchive(
  root: string,
  dockerfile?: string,
): Promise<Buffer> {
  const suppliedDockerfile = dockerfile
    ? await containedDockerfile(root, dockerfile)
    : undefined;
  const filter = ignore().add(await ignoreRules(root));
  const listed = await filesUnder(root, filter);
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
  const archive = pack();
  const complete = buffer(archive);
  for (const { name, path, stats, linkname } of entries) {
    const header = { name, mode: stats.mode, mtime: ENTRY_MTIME };
    if (linkname !== null) {
      archive.entry({ ...header, type: "symlink", linkname });
    } else if (stats.isFile()) {
      archive.entry(header, await readFile(path));
    }
  }
  archive.finalize();
  return complete;
}
