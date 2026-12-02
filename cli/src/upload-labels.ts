import { basename } from "node:path";
import type { CloudApi } from "@antelopejs/cloud-sdk";
import { CliError } from "./errors.js";

/** The API flag under which uploads keep their folder name and message. */
const UPLOAD_HISTORY = "builds.upload-history";
/** Characters of a deploy message, as the console's text box counts them. */
const MAX_UPLOAD_MESSAGE_LENGTH = 200;
/** Characters of a folder name: no file system allows a longer one. */
const MAX_FOLDER_NAME_LENGTH = 255;
/**
 * Control characters, line breaks included, and the bidirectional controls
 * that can make a line read otherwise than it is.
 */
const UNPRINTABLE = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/u;

function isShowable(value: string, maxLength: number): boolean {
  return value.length <= maxLength && !UNPRINTABLE.test(value);
}

/**
 * `--message` trimmed, undefined when blank, refused unless it is one line
 * of at most 200 characters the deployment history can show.
 */
export function uploadMessageOf(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (!isShowable(trimmed, MAX_UPLOAD_MESSAGE_LENGTH))
    throw new CliError("invalid_upload_message");
  return trimmed;
}

/**
 * The name of the folder an upload is made from, undefined when the
 * deployment history could not show it: the upload goes without it.
 */
export function folderNameOf(folder: string): string | undefined {
  const name = basename(folder).trim();
  return name && isShowable(name, MAX_FOLDER_NAME_LENGTH) ? name : undefined;
}

/**
 * Whether the API keeps an upload's folder name and message. An API that
 * predates them refuses the upload that carries them, so an API that cannot
 * say, or answers nothing usable, gets uploads without them.
 */
export async function keepsUploadLabels(api: CloudApi): Promise<boolean> {
  try {
    return (await api.enabledFeatures()).includes(UPLOAD_HISTORY);
  } catch {
    return false;
  }
}
