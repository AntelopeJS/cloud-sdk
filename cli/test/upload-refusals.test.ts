import assert from "node:assert/strict";
import type { IncomingMessage, ServerResponse } from "node:http";
import { describe, test } from "node:test";
import { CloudApiError } from "@antelopejs/cloud-sdk";
import { describeApiError } from "../src/error-messages.js";
import { jsonAt, parseJson } from "./json.js";
import {
  fixture,
  requests,
  routes,
  run,
  serveMockApi,
  told,
} from "./ux-fixture.js";

serveMockApi();

const UPLOAD_PATH = "/api/cloud/services/service-web/source-deployments";
const UPLOADS_BUSY = "cloud.errors.builds.uploads_busy";

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

/** The API's refusal of a busy pod: answered before the body is read. */
function busy(retryAfter: string): Handler {
  return (_, response) => {
    response.writeHead(503, {
      "content-type": "application/json",
      "retry-after": retryAfter,
    });
    response.end(JSON.stringify({ message: UPLOADS_BUSY, params: {} }));
  };
}

/** Answers busy `times` times, then as the upload route of the fixture. */
function busyThenAccepted(times: number, retryAfter: string): Handler {
  const accepted = routes[UPLOAD_PATH];
  let refused = 0;
  return (request, response) => {
    if (refused >= times) return void accepted(request, response);
    refused += 1;
    busy(retryAfter)(request, response);
  };
}

function uploads(): string[] {
  return requests.filter((request) => request === `POST ${UPLOAD_PATH}`);
}

function refusal(status: number, code: string, params = {}): CloudApiError {
  return new CloudApiError(status, code, undefined, params);
}

describe("upload refusals of the current API", () => {
  test("a monorepo upload names the two ways out, in both languages", () => {
    const error = refusal(
      422,
      "cloud.errors.builds.monorepo_unsupported_upload",
    );
    const en = describeApiError(error, "en");
    assert.equal(en.title, "This folder is the root of a monorepo");
    assert.match(en.fixes?.[0] ?? "", /--service <name>=apps\/web/);
    assert.match(en.fixes?.[1] ?? "", /Dockerfile/);
    const fr = describeApiError(error, "fr");
    assert.equal(fr.title, "Ce dossier est la racine d’un monorepo");
  });

  test("a workspace-dependencies upload names the packages it installs", () => {
    const error = refusal(
      422,
      "cloud.errors.builds.workspace_dependencies_unsupported_upload",
      { dependencies: "@acme/ui" },
    );
    assert.equal(
      describeApiError(error, "en").title,
      "This app installs packages of its repository: @acme/ui",
    );
    assert.equal(
      describeApiError(error, "fr").title,
      "Cette application installe des paquets de son dépôt : @acme/ui",
    );
    assert.match(describeApiError(error).fixes?.[0] ?? "", /root folder/);
  });

  test("a folder too large once expanded names the limits the API sends", () => {
    const error = refusal(422, "cloud.errors.builds.source_too_large_upload", {
      limit: "1 GiB",
      files: "100000",
    });
    const en = describeApiError(error, "en");
    assert.equal(
      en.title,
      "Once expanded, this folder holds more than 1 GiB or 100000 files",
    );
    assert.match(en.fixes?.[0] ?? "", /\.cloudignore/);
    assert.doesNotMatch(told(error, "fr"), /\{limit\}|\{files\}/);
  });

  test("a member who sees the service but may not deploy it is told the deploy right is missing", () => {
    const deploy = refusal(403, "cloud.errors.access.missing_capability", {
      permission: "projects:project-1:deploy",
    });
    assert.equal(
      describeApiError(deploy, "en").title,
      "Your role does not allow deploying this service",
    );
    assert.equal(
      describeApiError(deploy, "fr").title,
      "Votre rôle ne permet pas de déployer ce service",
    );
    const other = refusal(403, "cloud.errors.access.missing_capability", {
      permission: "projects:project-1:observe",
    });
    assert.equal(
      describeApiError(other, "en").title,
      "You do not have permission to perform this operation",
    );
  });

  test("an upload the platform dropped for silence says to check the network and deploy again", () => {
    const error = refusal(408, "cloud.errors.builds.upload_stalled");
    assert.equal(
      describeApiError(error, "en").title,
      "The upload stopped sending data for 30 seconds",
    );
    assert.equal(
      describeApiError(error, "fr").title,
      "L’envoi n’a plus transmis de données pendant 30 secondes",
    );
  });

  test("a platform fault while the upload is prepared says to deploy again later", () => {
    const error = refusal(503, "cloud.errors.infra.unavailable");
    assert.equal(
      describeApiError(error, "en").title,
      "The deployment platform is unavailable right now",
    );
  });

  test("a key this CLI does not know keeps the generic text and the key", () => {
    const problem = describeApiError(
      refusal(422, "cloud.errors.builds.something_newer_upload"),
      "en",
    );
    assert.equal(problem.title, "The API refused the request");
    assert.deepEqual(problem.details, [
      "cloud.errors.builds.something_newer_upload (HTTP 422)",
    ]);
  });
});

describe("an upload a busy platform refuses", () => {
  test("a busy platform gets the upload once more after the wait it asks for", async () => {
    const current = await fixture();
    routes[UPLOAD_PATH] = busyThenAccepted(1, "30");
    const startedAt = current.clock.now;
    await run(current.runtime, ["deploy"]);
    assert.equal(uploads().length, 2);
    assert.equal(current.clock.now - startedAt, 30_000);
    assert.ok(
      current.streams.stderr.includes(
        "▲ web: the platform is busy preparing other uploads, sending again in 30 s",
      ),
      current.streams.stderr.join("\n"),
    );
    assert.deepEqual(current.streams.stdout, ["https://web.example.test"]);
  });

  test("a busy platform's wait is held to a minute, and the JSON says it", async () => {
    const current = await fixture();
    routes[UPLOAD_PATH] = busyThenAccepted(1, "600");
    const startedAt = current.clock.now;
    await run(current.runtime, ["--json", "deploy"]);
    assert.equal(current.clock.now - startedAt, 60_000);
    const retrying = current.output
      .map((line) => parseJson(line))
      .find((line) => jsonAt(line, "type") === "deploy_retrying");
    assert.deepEqual(retrying && jsonAt(retrying, "data"), {
      service: "web",
      retryInS: 60,
    });
  });

  test("a platform still busy after one more upload stops with the advice", async () => {
    const current = await fixture();
    routes[UPLOAD_PATH] = busyThenAccepted(2, "5");
    await assert.rejects(run(current.runtime, ["deploy"]), (error) => {
      assert.ok(error instanceof CloudApiError);
      assert.match(told(error), /busy preparing other uploads/);
      assert.match(told(error, "fr"), /prépare déjà d’autres envois/);
      assert.match(told(error), /deploy again in a minute/);
      return true;
    });
    assert.equal(uploads().length, 2);
  });
});
