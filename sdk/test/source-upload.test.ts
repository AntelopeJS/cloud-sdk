import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CloudApi, CloudApiError } from "../src/index.js";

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

  test("a server that refuses text fields gets the archive once more, alone", async () => {
    const { sent, api } = uploads(
      answer(400, { message: INVALID_UPLOAD }),
      answer(202, RECEIPT),
    );
    const receipt = await api.deploy("s", new Uint8Array([1]), {
      folderName: "my-site",
      message: "Fix the footer",
    });
    assert.deepEqual(receipt, RECEIPT);
    assert.deepEqual(sent, [
      [
        ["folderName", "my-site"],
        ["message", "Fix the footer"],
        ["source", "source.tar"],
      ],
      [["source", "source.tar"]],
    ]);
  });

  test("an archive sent alone is not sent twice", async () => {
    const { sent, api } = uploads(answer(400, { message: INVALID_UPLOAD }));
    await assert.rejects(api.deploy("s", new Uint8Array([1])), CloudApiError);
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

  test("the archive is sent twice at most", async () => {
    const { sent, api } = uploads(
      answer(400, { message: INVALID_UPLOAD }),
      answer(400, { message: INVALID_UPLOAD }),
    );
    await assert.rejects(
      api.deploy("s", new Uint8Array([1]), { folderName: "my-site" }),
      CloudApiError,
    );
    assert.equal(sent.length, 2);
  });
});
