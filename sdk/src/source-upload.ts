import { InvalidApiResponseError } from "./api-error.js";
import { boundedResponse } from "./bounded-response.js";
import type { components } from "./generated/cloud-api.js";
import { isRecord, isString } from "./guards.js";
import { assertJson } from "./result.js";

/** What the API answers to an accepted source upload. */
export type DeploymentReceipt = components["schemas"]["DeploymentReceipt"];

/**
 * What an upload says of itself in the deployment history. A blank value is
 * not sent. Send them only while the API's `builds.upload-history` flag is on
 * (`CloudApi.enabledFeatures`): an API that predates them refuses the
 * upload, one that has the flag off ignores them.
 */
export interface SourceLabels {
  /** Name of the folder the archive was made from, at most 255 characters. */
  folderName?: string;
  /** One line on what this version changes, at most 200 characters. */
  message?: string;
}

/** Sends one request to the API and answers its accepted response. */
type SendRequest = (path: string, init: RequestInit) => Promise<Response>;

const SOURCE_MIME_TYPE = "application/x-tar";
const SOURCE_FILENAME = "source.tar";

function isDeploymentReceipt(value: unknown): value is DeploymentReceipt {
  return (
    isRecord(value) &&
    isString(value.deploymentId) &&
    isString(value.buildId) &&
    value.status === "queued"
  );
}

function labelEntries(labels: SourceLabels): [string, string][] {
  return Object.entries(labels).filter(
    (entry): entry is [string, string] =>
      isString(entry[1]) && entry[1].trim().length > 0,
  );
}

function sourceForm(archive: Uint8Array, fields: [string, string][]): FormData {
  const body = new FormData();
  for (const [name, value] of fields) body.append(name, value);
  body.append(
    "source",
    new Blob([new Uint8Array(archive)], { type: SOURCE_MIME_TYPE }),
    SOURCE_FILENAME,
  );
  return body;
}

/** Uploads a source archive, with its labels before it, in one request. */
export async function deploySource(
  send: SendRequest,
  serviceId: string,
  archive: Uint8Array,
  labels: SourceLabels,
): Promise<DeploymentReceipt> {
  const response = await send(
    `/api/cloud/services/${encodeURIComponent(serviceId)}/source-deployments`,
    { method: "POST", body: sourceForm(archive, labelEntries(labels)) },
  );
  const accepted = await boundedResponse(response);
  await assertJson(accepted);
  const receipt: unknown = await accepted.json();
  if (!isDeploymentReceipt(receipt)) throw new InvalidApiResponseError();
  return receipt;
}
