import { CloudApiError, InvalidApiResponseError } from "./api-error.js";
import { isRecord, isString } from "./guards.js";

/** What the API answers to an accepted source upload. */
export interface DeploymentReceipt {
  deploymentId: string;
  buildId: string;
  status: "queued";
}

/**
 * What an upload says of itself in the deployment history. A blank value is
 * not sent. A server that does not record them ignores them.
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
const HTTP_BAD_REQUEST = 400;
/** What a server too old to read text fields answers to any of them. */
const INVALID_UPLOAD = "cloud.errors.builds.invalid_upload";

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

async function upload(
  send: SendRequest,
  path: string,
  body: FormData,
): Promise<DeploymentReceipt> {
  const response = await send(path, { method: "POST", body });
  const receipt: unknown = await response.json();
  if (!isDeploymentReceipt(receipt)) throw new InvalidApiResponseError();
  return receipt;
}

/**
 * Uploads a source archive with its labels before it. A server that refuses
 * any text field as an invalid upload gets the archive once more, alone.
 */
export async function deploySource(
  send: SendRequest,
  serviceId: string,
  archive: Uint8Array,
  labels: SourceLabels,
): Promise<DeploymentReceipt> {
  const path = `/api/cloud/services/${encodeURIComponent(serviceId)}/source-deployments`;
  const fields = labelEntries(labels);
  try {
    return await upload(send, path, sourceForm(archive, fields));
  } catch (error) {
    const refusedFields =
      fields.length > 0 &&
      error instanceof CloudApiError &&
      error.status === HTTP_BAD_REQUEST &&
      error.code === INVALID_UPLOAD;
    if (!refusedFields) throw error;
    return upload(send, path, sourceForm(archive, []));
  }
}
