import assert from "node:assert/strict";
import type { IncomingMessage } from "node:http";
import { pipeline } from "node:stream/promises";
import Busboy from "busboy";

const MAX_SOURCE_BYTES = 95 * 1024 * 1024;
const MAX_TEXT_FIELDS = 8;

/** An upload as the API reads it: the archive, and the text fields before it. */
export interface TestUpload {
  archive: Buffer;
  fields: Record<string, string>;
}

/**
 * Parses the API's upload contract over the actual HTTP transport: one
 * `source` tar file, after at most 8 text fields each named once.
 */
export async function receiveTestSource(
  request: IncomingMessage,
  maxBytes = MAX_SOURCE_BYTES,
): Promise<TestUpload> {
  const parser = Busboy({
    headers: request.headers,
    limits: { files: 1, fields: MAX_TEXT_FIELDS, fileSize: maxBytes },
  });
  const chunks: Buffer[] = [];
  const fields: Record<string, string> = {};
  let files = 0;
  let invalid = false;
  parser.on("field", (name, value) => {
    invalid ||= files > 0 || Object.hasOwn(fields, name);
    fields[name] = value;
  });
  parser.on("file", (field, stream, info) => {
    files += 1;
    invalid ||= field !== "source" || !info.filename?.endsWith(".tar");
    invalid ||= info.mimeType !== "application/x-tar";
    stream.on("data", (chunk: Buffer) => chunks.push(chunk));
    stream.on("limit", () => {
      invalid = true;
    });
  });
  parser.on("filesLimit", () => {
    invalid = true;
  });
  parser.on("fieldsLimit", () => {
    invalid = true;
  });
  await pipeline(request, parser);
  const archive = Buffer.concat(chunks);
  assert.equal(invalid, false, "invalid source multipart upload");
  assert.equal(files, 1);
  assert.ok(archive.length > 0);
  return { archive, fields };
}
