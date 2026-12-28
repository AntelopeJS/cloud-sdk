import type { Middleware } from "openapi-fetch";
import {
  type ApiErrorParams,
  CloudApiError,
  InvalidApiResponseError,
} from "./api-error.js";
import { isObject, isRecord, isString } from "./guards.js";

interface ApiErrorFields {
  code?: unknown;
  error?: unknown;
  message?: unknown;
  params?: unknown;
}

/** A refusal as the OpenAPI document names it: a code, or an object naming it. */
export type ApiErrorBody = string | ApiErrorFields;

/** What an `openapi-fetch` call settles to. */
export interface ApiResult<T> {
  data?: T;
  error?: unknown;
  response: Response;
}

export function isApiErrorBody(value: unknown): value is ApiErrorBody {
  return isString(value) || isRecord(value);
}

const UNNAMED_REFUSAL = "api_error";
const PAGE_TYPE = "text/html";
/** A code is one word, such as `cloud.errors.projects.slug_taken`: a sentence is none. */
const CODE_PATTERN = /^[\w.-]+$/;

/** Whether the answer is a page for a browser, as a proxy in front of the API sends. */
function isPage(response: Response): boolean {
  return response.headers.get("content-type")?.startsWith(PAGE_TYPE) ?? false;
}

/** What a refusal's body says of it, most precise first: codes, or a sentence. */
function namesOf(body: ApiErrorBody | undefined): string[] {
  const names = isString(body)
    ? [body]
    : [body?.code, body?.error, body?.message];
  return names.filter(isString).filter(Boolean);
}

function errorCode(body: ApiErrorBody | undefined): string {
  return (
    namesOf(body).find((name) => CODE_PATTERN.test(name)) ?? UNNAMED_REFUSAL
  );
}

/** The string values a `{ message, params }` refusal interpolates. */
function errorParams(body: ApiErrorBody | undefined): ApiErrorParams {
  const params = isString(body) ? undefined : body?.params;
  if (!isObject(params)) return {};
  return Object.fromEntries(
    Object.entries(params).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    ),
  );
}

/** `Retry-After` as delta-seconds; the HTTP-date form, or nothing usable, is no hint. */
function retryAfterSeconds(header: string | null): number | undefined {
  if (!header || !/^\d+$/.test(header.trim())) return undefined;
  return Number(header.trim());
}

/** The refusal a response carries, with the wait its `Retry-After` asks for. */
export function refusal(
  response: Response,
  body: ApiErrorBody | undefined,
  text?: string,
): CloudApiError {
  return new CloudApiError(
    response.status,
    isPage(response) ? UNNAMED_REFUSAL : errorCode(body),
    isPage(response) ? undefined : text,
    errorParams(body),
    retryAfterSeconds(response.headers.get("retry-after")),
  );
}

function refusalOf({ error, response }: ApiResult<unknown>): CloudApiError {
  const body = isApiErrorBody(error) ? error : undefined;
  return refusal(response, body, namesOf(body)[0]);
}

/**
 * Leaves the answer's body to be read.
 *
 * @throws {InvalidApiResponseError} when it is not JSON, as a proxy's page
 */
export async function assertJson(response: Response): Promise<void> {
  try {
    JSON.parse(await response.clone().text());
  } catch {
    throw new InvalidApiResponseError();
  }
}

/** Refuses an accepted answer that is not JSON before `openapi-fetch` parses it. */
export const JSON_ANSWERS: Middleware = {
  async onResponse({ response, options }) {
    if (response.ok && options.parseAs === "json") await assertJson(response);
  },
};

/** The answer's body, or the refusal it carries. */
export function dataOf<T>(result: ApiResult<T>): T {
  if (!result.response.ok || result.error) throw refusalOf(result);
  if (result.data === undefined) throw new InvalidApiResponseError();
  return result.data;
}

/** For an answer that has no body: it only has to be accepted. */
export function acceptedOf(result: ApiResult<unknown>): void {
  if (!result.response.ok || result.error) throw refusalOf(result);
}
