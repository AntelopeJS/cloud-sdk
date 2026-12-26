import { InvalidApiResponseError } from "./api-error.js";

const BYTES_PER_MIB = 1024 * 1024;
/** The most an accepted answer may hold, event streams aside: the largest lists stay far below it. */
const MAX_ANSWER_BYTES = 16 * BYTES_PER_MIB;
/** The most a refusal may hold: a code, or an object naming it. */
const MAX_REFUSAL_BYTES = BYTES_PER_MIB;
/** What stands for a refusal too long to read, whose status still says what it is. */
const UNREAD_REFUSAL = "api_error";

/** The whole body; null, the rest left unread, once it passes `limit` bytes. */
async function bytesUpTo(
  body: ReadableStream<Uint8Array>,
  limit: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const reader = body.getReader();
  let bytes = new Uint8Array(0);
  let length = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) return bytes.subarray(0, length);
    const end = length + value.length;
    if (end > limit) {
      await reader.cancel();
      return null;
    }
    if (end > bytes.length) {
      const grown = new Uint8Array(Math.min(limit, Math.max(end, 2 * length)));
      grown.set(bytes.subarray(0, length));
      bytes = grown;
    }
    bytes.set(value, length);
    length = end;
  }
}

/**
 * The same response, its body read already, within the bounds of an answer.
 *
 * @throws {InvalidApiResponseError} when an accepted answer passes 16 MiB; a
 * refusal that passes 1 MiB keeps its status and loses its body
 */
export async function boundedResponse(response: Response): Promise<Response> {
  if (!response.body) return response;
  const limit = response.ok ? MAX_ANSWER_BYTES : MAX_REFUSAL_BYTES;
  const body = await bytesUpTo(response.body, limit);
  if (body === null && response.ok) throw new InvalidApiResponseError();
  return new Response(body ?? UNREAD_REFUSAL, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

/** Sends as `send` does, and reads each answer within bounds: for calls that answer no event stream. */
export function boundedFetch(send: typeof fetch): typeof fetch {
  return async (input, init) => boundedResponse(await send(input, init));
}
