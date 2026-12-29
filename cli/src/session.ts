import { type CloudApi, DEFAULT_API_URL } from "@antelopejs/cloud-sdk";
import { cloudApi } from "./api.js";
import {
  findProjectRoot,
  readCredentials,
  readProjectConfig,
} from "./config.js";
import { CliError } from "./errors.js";
import { type Service, serviceByName } from "./project.js";
import type { Credentials, GlobalOptions, Runtime } from "./types.js";
import { normalizedApiUrl } from "./validation.js";

/** A signed-in command working in a linked folder. */
export interface LinkedContext {
  root: string;
  config: Awaited<ReturnType<typeof readProjectConfig>>;
  credentials: Credentials;
  api: CloudApi;
}

const TOKEN_PREFIXES: ReadonlySet<string> = new Set(["aclt", "acle"]);
const TOKEN_PARTS = 4;
const WORKSPACE_SEGMENT = /^[A-Za-z0-9_-]{1,256}$/;
const UUID_SEGMENT =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SECRET_SEGMENT = /^[A-Za-z0-9_-]{40,}$/;

/**
 * The API endpoint of a run: `--api-url` or `ANTELOPE_CLOUD_URL`, else the
 * platform's.
 */
export function apiUrlOf(options: GlobalOptions): string {
  return options.apiUrl ?? DEFAULT_API_URL;
}

/**
 * The workspace an access token is for, read from the token itself:
 * `<prefix>.<base64url workspace id>.<uuid>.<secret>`, null when the value is
 * not shaped like one.
 */
function workspaceOfToken(token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== TOKEN_PARTS) return null;
  const [prefix, encoded, id, secret] = parts;
  if (
    !TOKEN_PREFIXES.has(prefix) ||
    !WORKSPACE_SEGMENT.test(encoded) ||
    !UUID_SEGMENT.test(id) ||
    !SECRET_SEGMENT.test(secret)
  )
    return null;
  const workspace = Buffer.from(encoded, "base64url").toString("utf8");
  return Buffer.from(workspace, "utf8").toString("base64url") === encoded
    ? workspace
    : null;
}

/**
 * The session of the run: the access token of `--token` or
 * `ANTELOPE_CLOUD_TOKEN` when there is one, else the saved session, refused
 * when an `--api-url` override points elsewhere: the saved token is never sent
 * to an endpoint it was not issued by.
 */
export async function session(
  runtime: Runtime,
  options: GlobalOptions,
): Promise<Credentials> {
  if (options.token) {
    const workspace = workspaceOfToken(options.token);
    if (workspace === null) throw new CliError("invalid_token");
    return {
      apiUrl: apiUrlOf(options),
      consoleUrl: null,
      token: options.token,
      workspace,
    };
  }
  const credentials = await readCredentials(runtime.configHome);
  if (
    options.apiUrl !== undefined &&
    normalizedApiUrl(options.apiUrl) !== normalizedApiUrl(credentials.apiUrl)
  ) {
    throw new CliError("api_url_mismatch");
  }
  return credentials;
}

/**
 * The session, then the folder's link: a signed-out user is told to log in
 * before being told the folder is not linked, since that is the first step.
 */
export async function linkedContext(
  runtime: Runtime,
  options: GlobalOptions,
  signedIn?: Credentials,
): Promise<LinkedContext> {
  const credentials = signedIn ?? (await session(runtime, options));
  const root = await findProjectRoot(runtime.cwd);
  const config = await readProjectConfig(root);
  if (credentials.workspace !== config.workspace)
    throw new CliError("workspace_mismatch");
  return { root, config, credentials, api: cloudApi(credentials) };
}

/** The client and the service of the linked project's production environment a command names. */
export async function serviceTarget(
  runtime: Runtime,
  options: GlobalOptions,
  serviceName: string,
): Promise<{ api: CloudApi; service: Service }> {
  const { config, api } = await linkedContext(runtime, options);
  const project = await api.readProject(config.project);
  return { api, service: serviceByName(project, serviceName) };
}
