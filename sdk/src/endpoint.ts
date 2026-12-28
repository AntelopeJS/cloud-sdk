import createClient from "openapi-fetch";
import { boundedFetch } from "./bounded-response.js";
import type { components, paths } from "./generated/cloud-api.js";
import { acceptedOf, dataOf, JSON_ANSWERS } from "./result.js";

export type DeviceAuthorization = components["schemas"]["DeviceAuthorization"];
export type DeviceToken = components["schemas"]["DeviceToken"];

/** The production Cloud API, used when no `baseUrl` is given. */
export const DEFAULT_API_URL = "https://api.antelopejs.cloud";

/** Where requests go and how they are sent, without a session. */
export interface EndpointOptions {
  /** The API origin, such as a test deployment. Defaults to {@link DEFAULT_API_URL}. */
  baseUrl?: string;
  /** Sends every request, in place of the global `fetch`. */
  fetch?: typeof fetch;
}

function endpointClient(options: EndpointOptions = {}) {
  const client = createClient<paths>({
    baseUrl: options.baseUrl ?? DEFAULT_API_URL,
    fetch: boundedFetch(options.fetch ?? fetch),
  });
  client.use(JSON_ANSWERS);
  return client;
}

/**
 * Starts a device login (RFC 8628): the codes a person approves in the console.
 *
 * @param deviceName How the console names the device asking for a token
 * @throws {CloudApiError} carrying `retryAfterS` when the API rate-limits logins
 */
export async function createDevice(
  deviceName: string,
  options?: EndpointOptions,
): Promise<DeviceAuthorization> {
  const result = await endpointClient(options).POST("/api/cloud/cli/device", {
    body: { device_name: deviceName },
  });
  return dataOf(result);
}

/**
 * Trades an approved device code for a token. Until a person approves it,
 * the API refuses with `authorization_pending` or `slow_down`.
 */
export async function exchangeDevice(
  deviceCode: string,
  options?: EndpointOptions,
): Promise<DeviceToken> {
  const result = await endpointClient(options).POST("/api/cloud/cli/token", {
    body: { device_code: deviceCode },
  });
  return dataOf(result);
}

/**
 * Revokes `token` itself, as a terminal does when it logs out. Only that
 * token is revoked. The API then refuses it, so a second call answers 401.
 *
 * @throws {CloudApiError} 401 when the token is unknown or already revoked,
 * 404 from an API that predates the route
 */
export async function revokeToken(
  token: string,
  options?: EndpointOptions,
): Promise<void> {
  const result = await endpointClient(options).DELETE("/api/cloud/cli/token", {
    headers: { Authorization: `Bearer ${token}` },
    parseAs: "text",
  });
  acceptedOf(result);
}
