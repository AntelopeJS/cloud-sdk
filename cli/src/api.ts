import {
  CloudApi,
  CloudApiError,
  createDevice,
  type DeviceAuthorization,
  type DeviceToken,
  exchangeDevice,
  revokeToken,
} from "@antelopejs/cloud-sdk";
import { endpointFetch } from "./network.js";
import type { Credentials } from "./types.js";

/** How the console names a device the CLI logs in. */
const DEVICE_NAME = "AntelopeJS CLI";
const UNAUTHORIZED = 401;

/** The API client of a saved session, its network failures told with the endpoint. */
export function cloudApi(credentials: Credentials): CloudApi {
  return new CloudApi({
    baseUrl: credentials.apiUrl,
    token: credentials.token,
    fetch: endpointFetch(credentials.apiUrl),
  });
}

/** Starts a device login against `apiUrl`. */
export function requestDeviceCode(
  apiUrl: string,
): Promise<DeviceAuthorization> {
  return createDevice(DEVICE_NAME, {
    baseUrl: apiUrl,
    fetch: endpointFetch(apiUrl),
  });
}

/** Trades an approved device code from `apiUrl` for a token. */
export function exchangeDeviceCode(
  apiUrl: string,
  deviceCode: string,
): Promise<DeviceToken> {
  return exchangeDevice(deviceCode, {
    baseUrl: apiUrl,
    fetch: endpointFetch(apiUrl),
  });
}

/** How long logout waits for the API to confirm a revocation. */
const REVOKE_WAIT_MS = 10_000;

/**
 * Revokes a saved session's token at the API that issued it. True once the
 * token no longer works there: revoked now, or refused already (401). False
 * when the API did not confirm it: one that predates the route (404), an
 * error, or no answer within `waitMs`.
 */
export async function revokeSavedToken(
  credentials: Credentials,
  waitMs = REVOKE_WAIT_MS,
): Promise<boolean> {
  const send = endpointFetch(credentials.apiUrl);
  try {
    await revokeToken(credentials.token, {
      baseUrl: credentials.apiUrl,
      fetch: (input, init) =>
        send(input, { ...init, signal: AbortSignal.timeout(waitMs) }),
    });
    return true;
  } catch (error) {
    return error instanceof CloudApiError && error.status === UNAUTHORIZED;
  }
}
