import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  CloudApi,
  CloudApiError,
  InvalidApiResponseError,
} from "../src/index.js";

const RECEIPT = { deploymentId: "d-1", buildId: "b-1", status: "queued" };
const INVALID_UPLOAD = "cloud.errors.builds.invalid_upload";

/** The parts of one upload, in the order they were sent, files by name. */
type Parts = [string, string][];

function answer(status: number, body: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** An API that answers each upload with the next of `answers`. */
function uploads(...answers: Response[]) {
  const sent: Parts[] = [];
  const send: typeof fetch = async (input, init) => {
    const form = await new Request(input, init).formData();
    sent.push(
      [...form.entries()].map(([name, value]) => [
        name,
        value instanceof File ? value.name : value,
      ]),
    );
    const next = answers.shift();
    assert.ok(next, "no answer left for this upload");
    return next;
  };
  return { sent, api: new CloudApi({ token: "t", fetch: send }) };
}

describe("source upload labels", () => {
  test("the labels go before the archive, a blank one is not sent", async () => {
    const { sent, api } = uploads(answer(202, RECEIPT));
    const receipt = await api.deploy("s", new Uint8Array([1]), {
      folderName: "my-site",
      message: "  ",
    });
    assert.deepEqual(receipt, RECEIPT);
    assert.deepEqual(sent, [
      [
        ["folderName", "my-site"],
        ["source", "source.tar"],
      ],
    ]);
  });

  test("an upload the API refuses is not sent again, labels or not", async () => {
    const { sent, api } = uploads(answer(400, { message: INVALID_UPLOAD }));
    await assert.rejects(
      api.deploy("s", new Uint8Array([1]), {
        folderName: "my-site",
        message: "Fix the footer",
      }),
      (error) =>
        error instanceof CloudApiError && error.code === INVALID_UPLOAD,
    );
    assert.equal(sent.length, 1);
  });

  test("a refused label is reported, not dropped", async () => {
    const code = "cloud.errors.builds.invalid_upload_message";
    const { sent, api } = uploads(answer(400, { message: code }));
    await assert.rejects(
      api.deploy("s", new Uint8Array([1]), { message: "x" }),
      (error) => error instanceof CloudApiError && error.code === code,
    );
    assert.equal(sent.length, 1);
  });
});

/** An API that answers its feature list with `response`, and the paths read. */
function features(response: Response) {
  const read: string[] = [];
  const send: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    read.push(`${request.method} ${new URL(request.url).pathname}`);
    return response;
  };
  return { read, api: new CloudApi({ token: "t", fetch: send }) };
}

describe("enabled features", () => {
  test("lists the flags the API turns on", async () => {
    const { read, api } = features(
      new Response(JSON.stringify({ enabled: ["builds.upload-history"] }), {
        headers: { "content-type": "application/json" },
      }),
    );
    assert.deepEqual(await api.enabledFeatures(), ["builds.upload-history"]);
    assert.deepEqual(read, ["GET /api/cloud/features"]);
  });

  test("an API without the route refuses with its status", async () => {
    const { api } = features(answer(404, { error: "not_found" }));
    await assert.rejects(
      api.enabledFeatures(),
      (error) => error instanceof CloudApiError && error.status === 404,
    );
  });

  test("an answer that is not a list of names is refused, not trusted", async () => {
    const { api } = features(answer(200, { enabled: "builds.upload-history" }));
    await assert.rejects(api.enabledFeatures(), InvalidApiResponseError);
  });
});
