import { realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import type { components } from "@antelopejs/cloud-sdk";
import { existingPath, isInDefaultIgnores, isOutside } from "./containment.js";
import { CliError } from "./errors.js";
import type {
  LinkOptions,
  ProjectConfig,
  ServiceLayout,
  ServicePath,
} from "./types.js";

export type Project = components["schemas"]["Project"];
export type Service = components["schemas"]["Service"];

interface ResolvedServicePath {
  name: string;
  resolved: string;
}

export type Environment = components["schemas"]["Environment"];

/** Name of the environment `deploy` targets. */
export const PRODUCTION_ENVIRONMENT = "production";

export function productionEnvironment(project: Project): Environment {
  const environment = project.environments.find(
    (item) => item.name === PRODUCTION_ENVIRONMENT,
  );
  if (!environment) throw new CliError("project_has_no_environment");
  return environment;
}

export function productionServices(project: Project): Service[] {
  return productionEnvironment(project).services;
}

/** The service's public URL, or null for a private service. */
export function publicUrl(service: Service): string | null {
  return service.primaryHost ? `https://${service.primaryHost}` : null;
}

export function serviceByName(project: Project, name: string): Service {
  const service = productionServices(project).find(
    (item) => item.name === name,
  );
  if (!service) throw new CliError("unknown_service", name);
  return service;
}

/**
 * The services in an order that ships each one after the ones it links to:
 * the tenants schema refuses an application whose links name one not
 * deployed yet, so a frontend sent before its web would never roll out.
 * Otherwise the given order holds; a cycle has no order and keeps it.
 */
export function backendsFirst(
  project: Project,
  names: readonly string[],
): string[] {
  const services = productionServices(project);
  const nameById = new Map(
    services.map((service) => [service.id, service.name]),
  );
  const linkedNames = new Map(
    services.map((service) => [
      service.name,
      new Set((service.linkedServiceIds ?? []).map((id) => nameById.get(id))),
    ]),
  );
  const ordered: string[] = [];
  let remaining = [...names];
  while (remaining.length > 0) {
    const ready = remaining.filter(
      (name) =>
        !remaining.some(
          (other) => other !== name && linkedNames.get(name)?.has(other),
        ),
    );
    const wave = ready.length > 0 ? ready : remaining;
    ordered.push(...wave);
    remaining = remaining.filter((name) => !wave.includes(name));
  }
  return ordered;
}

/**
 * The linked services a command run in `cwd` is about: the one asked for,
 * every one from the project folder, else the one `cwd` belongs to.
 *
 * @throws CliError `project_link_empty` when the link names no service
 */
export function selectedServiceNames(
  config: ProjectConfig,
  root: string,
  cwd: string,
  requested?: string,
): string[] {
  if (requested) {
    if (!Object.hasOwn(config.services, requested))
      throw new CliError("unknown_service", requested);
    return [requested];
  }
  if (Object.keys(config.services).length === 0)
    throw new CliError("project_link_empty");
  const location = relative(root, resolve(cwd));
  if (location === "") return Object.keys(config.services).sort();
  if (isOutside(root, resolve(cwd))) throw new CliError("outside_project");
  const matches = Object.entries(config.services)
    .map(([name, service]): ResolvedServicePath => ({
      name,
      resolved: resolve(root, service.path),
    }))
    .filter((entry) => !isOutside(entry.resolved, resolve(cwd)))
    .sort((left, right) => right.resolved.length - left.resolved.length);
  const match = matches[0];
  if (!match) throw new CliError("service_path_not_found");
  if (matches[1]?.resolved === match.resolved) {
    throw new CliError("ambiguous_service_path");
  }
  return [match.name];
}

export function parseServicePaths(
  values: string[],
): Record<string, ServicePath> {
  return Object.fromEntries(
    values.map((value) => {
      const [name, path] = splitAssignment(value, "invalid_service_path");
      assertInside(path);
      if (isInDefaultIgnores(relative(".", path)))
        throw new CliError("service_path_left_out", path);
      return [name, { path }];
    }),
  );
}

function splitAssignment(value: string, code: string): [string, string] {
  const separator = value.indexOf("=");
  if (separator < 1 || separator === value.length - 1) {
    throw new CliError(code, value);
  }
  return [value.slice(0, separator), value.slice(separator + 1)];
}

function assertInside(path: string): void {
  if (isAbsolute(path) || isOutside(".", path)) {
    throw new CliError("service_path_outside_project", path);
  }
}

/**
 * The services with the Dockerfiles `--dockerfile <name>=<path>` gives them,
 * each path relative to its service's folder. The last one given to a service
 * wins.
 */
export function withServiceDockerfiles(
  services: Record<string, ServicePath>,
  values: string[],
): Record<string, ServicePath> {
  const dockerfiles = new Map(
    values.map((value) => splitAssignment(value, "invalid_service_dockerfile")),
  );
  for (const [name, path] of dockerfiles) {
    if (!Object.hasOwn(services, name))
      throw new CliError("invalid_service_dockerfile", name);
    assertInside(path);
  }
  return Object.fromEntries(
    Object.entries(services).map(([name, service]) => {
      const dockerfile = dockerfiles.get(name);
      return [name, dockerfile ? { ...service, dockerfile } : service];
    }),
  );
}

/** The services `link` maps without `--service`: those of a starter. */
const DEFAULT_SERVICES = ["api=apps/api", "app=apps/app"];

/** The services a `link` command line maps, with their Dockerfiles. */
export function linkedServices(
  options: Pick<LinkOptions, "service" | "dockerfile">,
): Record<string, ServicePath> {
  const values = options.service.length ? options.service : DEFAULT_SERVICES;
  return withServiceDockerfiles(parseServicePaths(values), options.dockerfile);
}

/** The API's limit on the shared paths of one service. */
const MAX_SHARED_PATHS = 20;
const REPOSITORY_PATH_MAX_LENGTH = 255;
/** Plain segments joined by `/`: no leading slash, backslash, blank or drive. */
const REPOSITORY_PATH_PATTERN = /^[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;

/**
 * Whether the API would accept a path as a file or folder inside a
 * repository: relative, made of plain segments, none of them `.` or `..`.
 * The same rule the API applies, so a bad value is a usage error here and
 * never a request.
 */
function isValidRepositoryPath(path: string): boolean {
  return (
    path.length <= REPOSITORY_PATH_MAX_LENGTH &&
    REPOSITORY_PATH_PATTERN.test(path) &&
    path.split("/").every((segment) => segment !== "." && segment !== "..")
  );
}

/**
 * The `<service>=<path>` values of one option, each for a service `--service`
 * maps and each a repository path, refused under `code` otherwise.
 */
function repositoryPathAssignments(
  services: Record<string, ServicePath>,
  values: string[],
  code: string,
): Array<[string, string]> {
  return values.map((value) => {
    const [name, path] = splitAssignment(value, code);
    if (!Object.hasOwn(services, name)) throw new CliError(code, name);
    if (!isValidRepositoryPath(path)) throw new CliError(code, path);
    return [name, path];
  });
}

/**
 * How each repository service builds, from `--root <name>=<folder>` and
 * `--shared <name>=<path>`: one root folder per service, and up to 20 shared
 * paths, repeats kept once. A service named by neither has no layout.
 */
export function parseServiceLayouts(
  services: Record<string, ServicePath>,
  roots: string[],
  shared: string[],
): Map<string, ServiceLayout> {
  const layouts = new Map<string, ServiceLayout>();
  for (const [name, path] of repositoryPathAssignments(
    services,
    roots,
    "invalid_service_root",
  )) {
    const layout = layouts.get(name) ?? {};
    if (layout.rootPath !== undefined) {
      throw new CliError("invalid_service_root", `${name}=${path}`);
    }
    layouts.set(name, { ...layout, rootPath: path });
  }
  for (const [name, path] of repositoryPathAssignments(
    services,
    shared,
    "invalid_service_shared_path",
  )) {
    const layout = layouts.get(name) ?? {};
    const paths = layout.sharedPaths ?? [];
    if (paths.includes(path)) continue;
    if (paths.length >= MAX_SHARED_PATHS) {
      throw new CliError("invalid_service_shared_path", `${name}=${path}`);
    }
    layouts.set(name, { ...layout, sharedPaths: [...paths, path] });
  }
  return layouts;
}

/**
 * The real folder of a service, its links followed.
 *
 * @throws CliError `service_path_missing` when there is no such folder,
 * `service_path_outside_project` when it is outside the project,
 * `service_path_left_out` when its path, as written or with its
 * links followed, goes through a folder every upload leaves out.
 */
export async function resolveServiceRoot(
  projectRoot: string,
  servicePath: string,
): Promise<string> {
  const root = await realpath(projectRoot);
  const written = resolve(root, servicePath);
  const serviceRoot = await existingPath(
    written,
    "service_path_missing",
    servicePath,
  );
  if (isOutside(root, serviceRoot)) {
    throw new CliError("service_path_outside_project", servicePath);
  }
  const paths = [relative(root, written), relative(root, serviceRoot)];
  if (paths.some(isInDefaultIgnores))
    throw new CliError("service_path_left_out", servicePath);
  return serviceRoot;
}
