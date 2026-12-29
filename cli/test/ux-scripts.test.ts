import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { describe, test } from "node:test";
import { CloudApiError, InvalidApiResponseError } from "@antelopejs/cloud-sdk";
import { describeApiError, describeFailure } from "../src/error-messages.js";
import { CliError } from "../src/errors.js";
import { defaultRuntime } from "../src/runtime.js";
import { jsonAt, parseJson, textAt } from "./json.js";
import {
  HISTORY_PATH,
  PROJECT_PATH,
  PROVISIONING_PATH,
  fixture,
  provisioning,
  refusedUpload,
  reply,
  requests,
  rollingOutRevision,
  routes,
  run,
  runBinary,
  serveMockApi,
  told,
} from "./ux-fixture.js";

serveMockApi();

/** Long enough for the headers of an answer to arrive before its connection is cut. */
const CUT_DELAY_MS = 50;

describe("readable errors", () => {
  test("local failure codes read as problems in both languages", () => {
    assert.deepEqual(
      describeFailure(new CliError("unknown_service", "api"), "en"),
      {
        title: 'The project has no service named "api"',
        reason: undefined,
        details: undefined,
        fixes: ["Run ajs cloud status to list its services"],
        exitCode: undefined,
      },
    );
    assert.match(
      told(new CliError("rollback_revision_unavailable", "web"), "fr"),
      /Aucune révision antérieure de web/,
    );
    assert.equal(
      describeFailure(new CliError("invalid_timeout", "abc"), "en")?.exitCode,
      2,
    );
    const offline = describeFailure(
      Object.assign(new TypeError("fetch failed"), {
        cause: { code: "ECONNREFUSED" },
      }),
      "en",
    );
    assert.equal(offline?.title, "Cannot reach AntelopeJS Cloud");
    assert.deepEqual(offline?.details, ["ECONNREFUSED"]);
  });

  test("an answer cut before its end is told as a network failure, not as undici words it", async () => {
    const current = await fixture();
    routes[PROJECT_PATH] = (_, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.write('{"id":');
      setTimeout(() => response.destroy(), CUT_DELAY_MS);
    };
    const result = await runBinary(["--json", "status"], current);
    assert.equal(result.status, 1);
    const error = parseJson(result.stderr);
    assert.equal(jsonAt(error, "error", "code"), "network_error");
    assert.match(textAt(error, "error", "message"), /Cannot reach/);
  });

  test("a deleted project points to link or a new deploy", () => {
    const error = new CloudApiError(
      404,
      "cloud.errors.project.unknown_project",
    );
    assert.match(told(error), /no longer exists.*ajs cloud link/);
  });

  test("an unknown API refusal still names its code", () => {
    const error = new CloudApiError(422, "cloud.errors.something_new");
    assert.deepEqual(describeApiError(error, "en"), {
      title: "The API refused the request",
      reason: undefined,
      fixes: undefined,
      details: ["cloud.errors.something_new (HTTP 422)"],
    });
  });

  test("a deployment receipt in another shape is refused", async () => {
    const current = await fixture();
    routes["/api/cloud/services/service-web/source-deployments"] =
      refusedUpload(202, { deploymentId: "deployment-1" });
    await assert.rejects(run(current.runtime, ["deploy"]), (error) => {
      assert.ok(error instanceof InvalidApiResponseError);
      assert.equal(error.code, "invalid_api_response");
      return true;
    });
    const machine = await runBinary(["--json", "deploy"], current);
    assert.equal(machine.status, 1);
    assert.equal(
      jsonAt(parseJson(machine.stderr), "error", "code"),
      "invalid_api_response",
    );
  });

  test("defaultRuntime reflects TTY streams and the CI variable", () => {
    const stdinTty = process.stdin.isTTY;
    const stderrTty = process.stderr.isTTY;
    const ci = process.env.CI;
    try {
      const cases: [boolean, boolean, string | undefined, boolean][] = [
        [true, true, undefined, true],
        [true, true, "true", false],
        [true, true, "false", true],
        [false, true, undefined, false],
        [true, false, undefined, false],
      ];
      for (const [stdin, stderr, ciValue, expected] of cases) {
        process.stdin.isTTY = stdin;
        process.stderr.isTTY = stderr;
        if (ciValue === undefined) delete process.env.CI;
        else process.env.CI = ciValue;
        assert.equal(
          defaultRuntime().isInteractive,
          expected,
          `stdin=${stdin} stderr=${stderr} CI=${ciValue}`,
        );
      }
    } finally {
      process.stdin.isTTY = stdinTty;
      process.stderr.isTTY = stderrTty;
      if (ci === undefined) delete process.env.CI;
      else process.env.CI = ci;
    }
  });
});

describe("help of a name that is no command", () => {
  test("fails whatever flag comes with it, and is named in JSON", async () => {
    for (const flags of [[], ["-y"], ["--lang", "fr"]]) {
      const result = await runBinary(["help", "bogus", ...flags]);
      assert.equal(result.status, 2);
      assert.match(result.stderr, /Unknown command 'bogus'/);
      assert.equal(result.stdout, "");
    }
    const json = await runBinary(["--json", "help", "bogus"]);
    assert.equal(json.status, 2);
    assert.equal(
      jsonAt(parseJson(json.stderr), "error", "code"),
      "commander.unknownCommand",
    );
  });
});

/** Invalid CLI arguments that must fail with exit code 2 before any request. */
const INVALID_OPTION_CASES: [string[], RegExp][] = [
  [["deploy", "--port", "99999"], /Invalid port "99999"/],
  [["deploy", "--project", "A"], /Invalid project name "A"/],
  [["deploy", "Bad_Name"], /Invalid service name "Bad_Name"/],
  [["deploy", "--timeout", "abc"], /Invalid --timeout "abc"/],
  [["deploy", "-m", "line1\nline2"], /Invalid --message/],
  [["env", "list", "Bad_Name"], /Invalid service name "Bad_Name"/],
  [
    ["services", "maintenance-window", "show", "Bad_Name"],
    /Invalid service name "Bad_Name"/,
  ],
  [
    [
      "services",
      "maintenance-window",
      "set",
      "web",
      "--day",
      "nope",
      "--start",
      "2",
      "--hours",
      "3",
      "--zone",
      "UTC",
    ],
    /Invalid --day value "nope"/,
  ],
];

describe("C9: scripts, pipes and exit codes", () => {
  test("a bare invocation prints the help on stdout and succeeds", async () => {
    const result = await runBinary([]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /^ajs cloud \d+\.\d+\.\d+/);
    assert.match(result.stdout, /Commands:/);
    assert.equal(result.stderr, "");
  });

  test("help environment lists the variables the CLI reads", async () => {
    const result = await runBinary(["help", "environment"]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /ANTELOPE_CLOUD_URL/);
    assert.match(result.stdout, /XDG_CONFIG_HOME/);
    for (const args of [
      ["--lang", "fr", "help", "environment"],
      ["help", "environment", "-y"],
    ])
      assert.deepEqual(await runBinary(args), result, args.join(" "));
  });

  test("a rollback nobody can confirm names --yes instead of hanging", async () => {
    const current = await fixture();
    routes[HISTORY_PATH] = reply(200, {
      revisions: [{ ...rollingOutRevision("superseded"), canRollback: true }],
      desiredRevisionId: null,
    });
    const result = await runBinary(["rollback", "web"], current);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /ajs cloud rollback web --yes/);
    assert.ok(!requests.some((request) => request.startsWith("POST ")));
  });

  test("a first deploy nobody can answer names its flags before any write", async () => {
    const current = await fixture({ isLinked: false });
    const result = await runBinary(["deploy"], current);
    assert.equal(result.status, 2);
    assert.match(
      result.stderr,
      /ajs cloud deploy --project <name> --port <port> --yes/,
    );
    assert.ok(!requests.some((request) => request.startsWith("POST ")));
  });

  test("an invalid option fails with the usage code before any request", async () => {
    const current = await fixture();
    for (const [args, expected] of INVALID_OPTION_CASES) {
      const result = await runBinary(args, current);
      assert.equal(result.status, 2, args.join(" "));
      assert.match(result.stderr, expected, args.join(" "));
    }
    assert.deepEqual(requests, []);
  });

  test("a build refusal reads as what, why and how to fix, values filled", async () => {
    const current = await fixture();
    routes["/api/cloud/services/service-web/source-deployments"] =
      refusedUpload(422, {
        message: "cloud.errors.builds.node_version_unsupported",
        params: { requested: ">=26", supported: "20, 22, 24" },
      });
    const human = await runBinary(["deploy"], current);
    assert.equal(human.status, 1);
    assert.equal(human.stdout, "");
    assert.match(human.stderr, /No supported Node\.js version matches >=26/);
    assert.match(human.stderr, /Supported versions: 20, 22, 24\./);
    assert.match(human.stderr, /engines\.node/);
    assert.match(
      human.stderr,
      /cloud\.errors\.builds\.node_version_unsupported \(HTTP 422\)/,
    );
    assert.doesNotMatch(human.stderr, /\{requested\}|\{supported\}/);
  });

  test("a build refusal sent as a bare key still names its fix", async () => {
    const current = await fixture();
    routes["/api/cloud/services/service-web/source-deployments"] =
      refusedUpload(422, "cloud.errors.builds.missing_start_script");
    const result = await runBinary(["deploy"], current);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /package\.json has no start script/);
    assert.match(result.stderr, /"start": "npx serve dist"/);
  });

  test("a quiet deploy prints only its public URL", async () => {
    const current = await fixture();
    const result = await runBinary(["deploy", "-q"], current);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "https://web.example.test\n");
    assert.equal(result.stderr, "");
  });

  test("a declined rollback changes nothing", async () => {
    const current = await fixture();
    routes[HISTORY_PATH] = reply(200, {
      revisions: [{ ...rollingOutRevision("superseded"), canRollback: true }],
      desiredRevisionId: null,
    });
    current.answers.confirms.push(false);
    await run(current.runtime, ["rollback", "web"]);
    assert.deepEqual(current.output, ["– Nothing was changed"]);
    assert.ok(!requests.some((request) => request.startsWith("POST ")));
  });
});

describe("C10: start-up cost", () => {
  const hook = [
    'import { registerHooks } from "node:module";',
    "registerHooks({ resolve(specifier, context, next) {",
    "  const resolved = next(specifier, context);",
    '  process.stderr.write("LOAD " + resolved.url + "\\n");',
    "  return resolved;",
    "} });",
  ].join("\n");

  test("--help loads neither the actions nor the API client", async () => {
    const result = await new Promise<string>((resolve) => {
      const child = spawn(
        process.execPath,
        [
          "--import",
          `data:text/javascript,${encodeURIComponent(hook)}`,
          join(process.cwd(), "dist", "bin.js"),
          "--help",
        ],
        { env: { PATH: process.env.PATH } },
      );
      let stderr = "";
      child.stderr.on("data", (chunk) => {
        stderr += String(chunk);
      });
      child.on("close", () => resolve(stderr));
    });
    assert.match(result, /dist\/command\.js/);
    for (const heavy of ["actions.js", "api.js", "openapi-fetch", "tar-stream"])
      assert.equal(result.includes(heavy), false, heavy);
  });
});

describe("C9: a first deploy without a terminal", () => {
  test("a refused first deploy shows the plan --yes would run, existing service included", async () => {
    const current = await fixture({ isLinked: false });
    routes["/api/cloud/projects/"] = reply(200, {
      projects: [{ id: "project-1", slug: "demo", status: "ready" }],
    });
    const result = await runBinary(["deploy", "--project", "demo"], current);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Project\s+demo \(existing\)/);
    assert.match(
      result.stderr,
      /Service\s+web \(existing: the upload replaces what runs there\)/,
    );
    assert.match(
      result.stderr,
      /Deployment plan[\s\S]*ajs cloud deploy --port <port> --yes/,
    );
    assert.ok(!requests.some((request) => request.startsWith("POST ")));
  });

  test("a refused first deploy on a workspace still being prepared says so and refuses at once, never waiting for it", async () => {
    const current = await fixture({ isLinked: false });
    routes["/api/cloud/projects/"] = reply(200, {
      projects: [{ id: "project-1", slug: "demo", status: "ready" }],
    });
    routes[PROVISIONING_PATH] = reply(
      200,
      provisioning("pending", "delivery_pending"),
    );
    const result = await runBinary(["deploy", "--project", "demo"], current);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Project\s+demo \(existing\)/);
    assert.match(result.stderr, /workspace is still being prepared/);
    assert.match(result.stderr, /ajs cloud deploy --port <port> --yes/);
    assert.equal(
      requests.filter((request) => request === `GET ${PROVISIONING_PATH}`)
        .length,
      1,
      "fails when the plan waits for the workspace, polling it, before the refusal",
    );
    assert.ok(!requests.some((request) => request.startsWith("POST ")));
  });
});
