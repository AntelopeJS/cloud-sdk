import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { describe, test } from "node:test";
import { writeCredentials } from "../src/config.js";
import { jsonAt, parseJson } from "./json.js";
import { serverPort } from "./server.js";
import {
  CONSOLE,
  HISTORY_PATH,
  PROJECT_PATH,
  PROVISIONING_PATH,
  fixture,
  frame,
  origin,
  project,
  reply,
  requests,
  rollingOutRevision,
  routes,
  run,
  runBinary,
  serveMockApi,
  sse,
} from "./ux-fixture.js";

serveMockApi();

const REVOKE_PATH = "/api/cloud/cli/token";
const STILL_VALID =
  "▲ Logged out on this machine. The token stays valid until you revoke it in the console, under Settings › Security";

function savedSession(configHome: string): string {
  return join(configHome, "antelopejs", "cloud.json");
}

/** An origin nothing listens on: a server's port, once it is closed. */
async function closedOrigin(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = serverPort(server);
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return `http://127.0.0.1:${port}`;
}

describe("C6: command-line mistakes", () => {
  test("an unknown command is reported once", async () => {
    const result = await runBinary(["deplyo"]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /^\S+ Unknown command 'deplyo'\n/);
    assert.match(result.stderr, /Did you mean deploy\?/);
    assert.equal(result.stderr.match(/deplyo/g)?.length, 1);
  });

  test("a missing argument is reported once, as one JSON error in CI", async () => {
    const human = await runBinary(["link"]);
    assert.equal(human.status, 2);
    assert.equal(human.stderr.match(/Missing required argument/g)?.length, 1);
    const json = await runBinary(["--json", "link"]);
    assert.equal(json.stderr.trim().split("\n").length, 1);
    assert.equal(
      JSON.parse(json.stderr).error.code,
      "commander.missingArgument",
    );
    assert.equal(json.status, 2);
  });
});

describe("C7: help, version and session commands", () => {
  test("every command has a description", async () => {
    const result = await runBinary(["--help"]);
    const commands =
      result.stdout.split("Commands:\n")[1]?.split("\n\n")[0] ?? "";
    const rows = commands.split("\n").filter((row) => /^ {2}\S/.test(row));
    assert.ok(rows.length >= 9);
    for (const row of rows) assert.match(row, /\S\s{2,}\S/, row);
    assert.match(result.stdout, /Examples:/);
  });

  test("--version prints the package version", async () => {
    const result = await runBinary(["--version"]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /^\d+\.\d+\.\d+\n$/);
  });

  test("whoami shows the session and checks it is still accepted", async () => {
    const current = await fixture();
    await run(current.runtime, ["whoami"]);
    assert.deepEqual(current.streams.stdout, [
      "Workspace  workspace-1 (ready)",
      `API        ${origin}`,
      `Console    ${CONSOLE}`,
    ]);
    routes[PROVISIONING_PATH] = reply(401, "Unauthorized");
    const result = await runBinary(["whoami"], current);
    assert.match(
      result.stderr,
      /session has expired or was revoked\n(.*\n)*.*Run ajs cloud login again/,
    );
  });

  test("logout revokes the saved token at its API, then forgets the session", async () => {
    const current = await fixture();
    const presented: (string | undefined)[] = [];
    routes[`DELETE ${REVOKE_PATH}`] = (request, response) => {
      presented.push(request.headers.authorization);
      response.writeHead(200).end();
    };
    await run(current.runtime, ["logout"]);
    await assert.rejects(access(savedSession(current.runtime.configHome)));
    await run(current.runtime, ["logout"]);
    assert.deepEqual(presented, ["Bearer secret-token"]);
    assert.deepEqual(current.output, [
      "✔ Logged out: the token was revoked and removed from this machine",
      "– You were not logged in",
    ]);
  });

  test("logout says the token is revoked when the API already refuses it", async () => {
    const current = await fixture();
    routes[`DELETE ${REVOKE_PATH}`] = reply(401, "Unauthorized");
    await run(current.runtime, ["logout"]);
    assert.deepEqual(current.output, [
      "✔ Logged out: the token was revoked and removed from this machine",
    ]);
  });

  test("logout forgets the session and says the token stays valid when the API cannot revoke it", async () => {
    const older = await fixture();
    await run(older.runtime, ["logout"]);
    assert.deepEqual(requests, [`DELETE ${REVOKE_PATH}`]);

    const offline = await fixture();
    await writeCredentials(offline.runtime.configHome, {
      apiUrl: await closedOrigin(),
      consoleUrl: CONSOLE,
      token: "secret-token",
      workspace: "workspace-1",
    });
    await run(offline.runtime, ["logout"]);

    for (const current of [older, offline]) {
      await assert.rejects(access(savedSession(current.runtime.configHome)));
      assert.deepEqual(current.output, [STILL_VALID]);
    }
  });

  test("logs reads once without -f, and follows with it", async () => {
    const current = await fixture();
    const log = `id: c1\n${frame("log", { at: "2026-09-29T10:00:00Z", level: "info", message: "ready", instance: null })}`;
    routes["/api/cloud/services/service-web/logs"] = sse(
      `${log}${frame("end", {})}`,
    );
    routes["/api/cloud/services/service-web/logs?follow=true"] = sse(
      `${log}${frame("end", {})}`,
    );
    await run(current.runtime, ["logs", "web"]);
    await run(current.runtime, ["logs", "web", "-f"]);
    assert.deepEqual(
      requests.filter((request) => request.includes("/logs")),
      [
        "GET /api/cloud/services/service-web/logs",
        "GET /api/cloud/services/service-web/logs?follow=true",
      ],
    );
    assert.deepEqual(current.output, [
      "2026-09-29T10:00:00Z info ready",
      "2026-09-29T10:00:00Z info ready",
    ]);
  });

  test("logs of a service never deployed says so", async () => {
    const current = await fixture();
    routes["/api/cloud/services/service-web/logs"] = sse(
      frame("not_deployed", {}),
    );
    await run(current.runtime, ["logs", "web"]);
    assert.match(current.streams.stderr[0] ?? "", /no deployment yet/);
  });
});

describe("C8: status of a deployment on its way", () => {
  test("reports a queued first deployment instead of not deployed", async () => {
    const current = await fixture();
    routes[HISTORY_PATH] = reply(200, {
      revisions: [],
      desiredRevisionId: null,
      activeBuilds: [
        {
          id: "build-1",
          deploymentId: "deployment-1",
          status: "queued",
          queuePosition: 2,
          createdAt: "2026-09-29T10:00:00Z",
        },
      ],
    });
    await run(current.runtime, ["status"]);
    assert.deepEqual(current.output, [
      "web\tdeploying (queued, position in queue: 2)\thttps://web.example.test",
    ]);
    await run(current.runtime, ["--json", "status"]);
    const service = jsonAt(
      parseJson(current.output.at(-1) ?? ""),
      "data",
      "services",
      0,
    );
    assert.equal(jsonAt(service, "status"), "deploying");
    assert.deepEqual(jsonAt(service, "deployment"), {
      deploymentId: "deployment-1",
      status: "queued",
      queuePosition: 2,
    });
  });

  test("N6: reports a first deployment stuck rolling out instead of not deployed", async () => {
    const current = await fixture();
    routes[HISTORY_PATH] = reply(200, {
      activeBuilds: [],
      revisions: [rollingOutRevision("pending")],
      desiredRevisionId: "revision-1",
    });
    routes["/api/cloud/deployments/deployment-1"] = reply(200, {
      id: "deployment-1",
      status: "checking",
      failure: null,
    });
    await run(current.runtime, ["status"]);
    assert.deepEqual(current.output, [
      "web\tdeploying (rolling out)\thttps://web.example.test",
    ]);
    await run(current.runtime, ["--json", "status"]);
    const service = jsonAt(
      parseJson(current.output.at(-1) ?? ""),
      "data",
      "services",
      0,
    );
    assert.equal(jsonAt(service, "status"), "deploying");
    assert.deepEqual(jsonAt(service, "deployment"), {
      deploymentId: "deployment-1",
      status: "checking",
      queuePosition: null,
    });
  });

  test("N6: a rollout whose deployment cannot be read still reads as rolling out", async () => {
    const current = await fixture();
    routes[HISTORY_PATH] = reply(200, {
      revisions: [rollingOutRevision("preparing")],
      desiredRevisionId: "revision-1",
    });
    await run(current.runtime, ["status"]);
    assert.deepEqual(current.output, [
      "web\tdeploying (rolling out)\thttps://web.example.test",
    ]);
  });

  test("N6: a failed newest revision is not in flight", async () => {
    const current = await fixture();
    routes[HISTORY_PATH] = reply(200, {
      revisions: [rollingOutRevision("failed")],
      desiredRevisionId: null,
    });
    await run(current.runtime, ["status"]);
    assert.deepEqual(current.output, [
      "web\tnot deployed\thttps://web.example.test",
    ]);
  });

  test("N6: a revision whose deployment already ended is not in flight", async () => {
    const current = await fixture();
    routes[HISTORY_PATH] = reply(200, {
      revisions: [rollingOutRevision("pending")],
      desiredRevisionId: "revision-1",
    });
    routes["/api/cloud/deployments/deployment-1"] = reply(200, {
      id: "deployment-1",
      status: "cancelled",
      failure: null,
    });
    await run(current.runtime, ["status"]);
    assert.deepEqual(current.output, [
      "web\tnot deployed\thttps://web.example.test",
    ]);
  });
});

describe("a project without a production environment", () => {
  test("is refused before any service of another environment is read or changed", async () => {
    const current = await fixture();
    const staging = project();
    staging.environments[0].name = "staging";
    routes[PROJECT_PATH] = reply(200, staging);
    for (const command of [
      ["status"],
      ["deploy"],
      ["env", "set", "web", "API_KEY=x"],
      ["--yes", "rollback", "web"],
    ])
      await assert.rejects(run(current.runtime, command), {
        code: "project_has_no_environment",
      });
    assert.ok(requests.every((request) => !request.includes("/services/")));
    assert.ok(requests.every((request) => request.startsWith("GET ")));
  });
});

describe("revisions a rollback accepts", () => {
  const built = {
    branch: "main",
    commit: "3f9c2a7d41e0b8c5",
    commitMessage: "Fix the cart",
    durationSeconds: 42,
  };
  const history = {
    desiredRevisionId: "rev-c",
    revisions: [
      {
        id: "rev-c",
        number: 3,
        isDesired: true,
        canRollback: false,
        createdAt: "2026-11-30T10:00:00Z",
        origin: "build",
        build: built,
      },
      {
        id: "rev-b",
        number: 2,
        isDesired: false,
        canRollback: true,
        createdAt: "2026-11-29T09:00:00Z",
        origin: "image",
        build: null,
      },
      {
        id: "rev-a",
        number: 1,
        isDesired: false,
        canRollback: false,
        createdAt: "2026-11-28T08:00:00Z",
        origin: "build",
        build: { ...built, commit: null },
      },
    ],
  };

  test("lists each revision id with its date and commit, then rolls back to the one listed", async () => {
    const current = await fixture();
    routes[HISTORY_PATH] = reply(200, history);
    routes["POST /api/cloud/services/service-web/deployments/rev-b/rollback"] =
      reply(200, { revisionId: "rev-b", status: "changed" });
    await run(current.runtime, ["revisions", "web"]);
    assert.deepEqual(current.streams.stdout, [
      "rev-c\t3\t2026-11-30T10:00:00Z\t3f9c2a7\tcurrent",
      "rev-b\t2\t2026-11-29T09:00:00Z\t-\tavailable",
      "rev-a\t1\t2026-11-28T08:00:00Z\t-\t-",
    ]);
    await run(current.runtime, ["--yes", "rollback", "web", "rev-b"]);
    assert.ok(
      requests.includes(
        "POST /api/cloud/services/service-web/deployments/rev-b/rollback",
      ),
    );
  });

  test("a second rollback goes further back, never to the newer revision just left", async () => {
    const current = await fixture();
    const [left, serving, earlier] = history.revisions;
    routes[HISTORY_PATH] = reply(200, {
      desiredRevisionId: "rev-b",
      revisions: [
        { ...left, isDesired: false, canRollback: true },
        { ...serving, isDesired: true, canRollback: false },
        { ...earlier, canRollback: true },
      ],
    });
    routes["POST /api/cloud/services/service-web/deployments/rev-a/rollback"] =
      reply(200, { revisionId: "rev-a", status: "changed" });
    await run(current.runtime, ["--yes", "rollback", "web"]);
    assert.deepEqual(
      requests.filter((request) => request.startsWith("POST ")),
      ["POST /api/cloud/services/service-web/deployments/rev-a/rollback"],
    );
  });

  test("--json carries the full commit and whether rollback accepts each id", async () => {
    const current = await fixture();
    routes[HISTORY_PATH] = reply(200, history);
    await run(current.runtime, ["--json", "revisions", "web"]);
    const line = parseJson(current.streams.stdout.at(-1) ?? "");
    assert.equal(jsonAt(line, "type"), "revisions");
    assert.deepEqual(jsonAt(line, "data", "revisions", 0), {
      id: "rev-c",
      number: 3,
      createdAt: "2026-11-30T10:00:00Z",
      commit: "3f9c2a7d41e0b8c5",
      isCurrent: true,
      canRollback: false,
    });
  });

  test("a service with no revision says so instead of an empty table", async () => {
    const current = await fixture();
    await run(current.runtime, ["revisions", "web"]);
    assert.deepEqual(current.streams.stdout, []);
    assert.match(current.output.join("\n"), /No revisions of web yet/);
  });
});
