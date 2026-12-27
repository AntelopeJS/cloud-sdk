import { DEFAULT_DEPLOY_TIMEOUT_MINUTES } from "./constants.js";
import { CliError } from "./errors.js";
import { parseMaintenanceWindow } from "./maintenance-window.js";
import {
  isValidPort,
  isValidProjectSlug,
  isValidServiceName,
} from "./naming.js";
import {
  parseServiceLayouts,
  parseServicePaths,
  withServiceDockerfiles,
} from "./project.js";
import type {
  DeployOptions,
  EnvSetOptions,
  GlobalOptions,
  LinkOptions,
  MaintenanceSetOptions,
} from "./types.js";
import { uploadMessageOf } from "./upload-labels.js";
import { assertVariableArgument } from "./variables.js";

const MINUTE_MS = 60_000;
const PORT_PATTERN = /^\d+$/;
const WEB_PROTOCOLS = ["http:", "https:"];

/**
 * An URL as it may be shown back: without the credentials, query or fragment
 * that make it invalid, since they may be secrets.
 */
function shownUrl(url: URL): string {
  const shown = new URL(url.href);
  shown.username = "";
  shown.password = "";
  shown.search = "";
  shown.hash = "";
  return shown.href;
}

/**
 * The API URL without its trailing slash, refused when it is not a plain
 * http(s) URL: a token is never sent with credentials, a query or a fragment
 * someone else chose.
 */
export function normalizedApiUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new CliError("invalid_api_url", value);
  }
  const isPlain =
    WEB_PROTOCOLS.includes(url.protocol) &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash;
  if (!isPlain) throw new CliError("invalid_api_url", shownUrl(url));
  return url.href.replace(/\/$/, "");
}

/** The longest delay a Node.js timer holds, 24.8 days: a longer one fires at once. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/** Milliseconds to follow a deployment, from `--timeout` in minutes: 24.8 days at most. */
export function timeoutOf(value: string | undefined): number {
  const minutes = Number(value ?? DEFAULT_DEPLOY_TIMEOUT_MINUTES);
  if (!Number.isFinite(minutes) || minutes <= 0)
    throw new CliError("invalid_timeout", value);
  return Math.min(minutes * MINUTE_MS, MAX_TIMER_MS);
}

/** Whether a port given as text is a whole number from 1 to 65535. */
export function isValidPortText(value: string): boolean {
  return PORT_PATTERN.test(value) && isValidPort(Number(value));
}

/** Fails before any work on a global option no command could use. */
export function validateGlobalOptions(options: GlobalOptions): void {
  if (options.apiUrl !== undefined) normalizedApiUrl(options.apiUrl);
}

/**
 * Fails before any request on a value `deploy` would only refuse after
 * reading the session, the link and the project.
 */
export function validateDeployArguments(
  service: string | undefined,
  options: DeployOptions,
): void {
  timeoutOf(options.timeout);
  uploadMessageOf(options.message);
  if (options.port !== undefined && !isValidPortText(options.port))
    throw new CliError("invalid_port", options.port);
  if (options.project !== undefined && !isValidProjectSlug(options.project))
    throw new CliError("invalid_project_slug", options.project);
  if (service !== undefined && !isValidServiceName(service))
    throw new CliError("invalid_service_name", service);
}

/**
 * Fails before any request on a service name, or a `KEY=value` or `KEY` with its
 * `env set` options, the API would only refuse after the session, the link
 * and the project were read.
 */
export function validateEnvArguments(
  service: string | undefined,
  assignment?: string,
  options: EnvSetOptions = {},
): void {
  if (service !== undefined && !isValidServiceName(service))
    throw new CliError("invalid_service_name", service);
  if (assignment !== undefined) assertVariableArgument(assignment, options);
}

/**
 * Fails before any request on a service name, or a maintenance window the
 * API would refuse.
 */
export function validateMaintenanceArguments(
  service: string,
  options?: MaintenanceSetOptions,
): void {
  if (!isValidServiceName(service))
    throw new CliError("invalid_service_name", service);
  if (options !== undefined) parseMaintenanceWindow(options);
}

export function validateLinkOptions(options: LinkOptions): void {
  const services = parseServicePaths(options.service);
  withServiceDockerfiles(services, options.dockerfile);
  parseServiceLayouts(services, options.root, options.shared);
}
