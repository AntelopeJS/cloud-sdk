import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { buffer } from "node:stream/consumers";
import { describe, test } from "node:test";
import { stripVTControlCharacters } from "node:util";
import { CloudApiError } from "@antelopejs/cloud-sdk";
import { describeApiError, describeFailure } from "../src/error-messages.js";
import { CliError } from "../src/errors.js";
import { hiddenAnswer } from "../src/variable-input.js";
import { parseVariableAssignment, variableWriteOf } from "../src/variables.js";
import { runBinary as runCliBinary } from "./cli-fixture.js";
import { type JsonValue, jsonAt, parseJson } from "./json.js";
import {
  fixture,
  json,
  reply,
  requests,
  routes,
  run,
  serveMockApi,
  startBinary,
  types,
} from "./ux-fixture.js";

serveMockApi();

const ENVIRONMENT = "/api/cloud/projects/project-1/environments/environment-1";
const VARIABLES_PATH = `${ENVIRONMENT}/variables`;
const SITE_URL_PATH = `${ENVIRONMENT}/services/service-web/variables/NEXT_PUBLIC_SITE_URL`;
const MARKED = {
  serviceId: "service-web",
  key: "NEXT_PUBLIC_SITE_URL",
  secret: false,
  value: "https://one.example",
  buildTime: true,
  origin: { type: "manual" },
};

/** The environment's variables as the API lists them: marked, secret, wired from an older API. */
function listed(): JsonValue {
  return {
    variables: [
      MARKED,
      {
        serviceId: "service-web",
        key: "API_KEY",
        secret: true,
        value: null,
        buildTime: false,
        origin: { type: "manual" },
      },
      {
        serviceId: "service-web",
        key: "MONGO_URL",
        secret: false,
        value: null,
        origin: {
          type: "resource",
          serviceId: "service-db",
          publishedKey: "MONGO_URL",
        },
      },
    ],
  };
}

/** Answers a write with the marked row and keeps the body it received. */
function recordedWrite(bodies: string[]) {
  routes[`PUT ${SITE_URL_PATH}`] = async (request, response) => {
    bodies.push((await buffer(request)).toString("utf8"));
    json(response, 200, MARKED);
  };
}

describe("env list", () => {
  test("lists each variable with its value, its mask or its publisher, and whether the builds get it", async () => {
    const current = await fixture();
    routes[VARIABLES_PATH] = reply(200, listed());
    await run(current.runtime, ["env", "list"]);
    assert.deepEqual(current.output, [
      "web\tAPI_KEY\t(secret)\truntime",
      "web\tMONGO_URL\twired from service-db\truntime",
      "web\tNEXT_PUBLIC_SITE_URL\thttps://one.example\tbuild and runtime",
    ]);
  });

  test("names the service, filters on it, and keeps the mark in the JSON record", async () => {
    const current = await fixture();
    routes[VARIABLES_PATH] = reply(200, listed());
    await run(current.runtime, ["--json", "env", "list", "web"]);
    assert.deepEqual(types(current.output), ["variables"]);
    const record = parseJson(current.output[0] ?? "");
    assert.equal(jsonAt(record, "data", "environment"), "production");
    const variables = jsonAt(record, "data", "variables");
    assert.ok(Array.isArray(variables));
    assert.deepEqual(
      variables.map((row) => [
        jsonAt(row, "service"),
        jsonAt(row, "key"),
        jsonAt(row, "buildTime"),
      ]),
      [
        ["web", "API_KEY", false],
        ["web", "MONGO_URL", false],
        ["web", "NEXT_PUBLIC_SITE_URL", true],
      ],
    );
    await assert.rejects(
      run(current.runtime, ["env", "list", "worker"]),
      (error) => error instanceof CliError && error.code === "unknown_service",
    );
  });

  test("says when a service holds no variable", async () => {
    const current = await fixture();
    routes[VARIABLES_PATH] = reply(200, { variables: [] });
    await run(current.runtime, ["--lang", "fr", "env", "list"]);
    assert.deepEqual(current.output, ["ℹ Aucune variable"]);
  });
});

describe("env set", () => {
  test("marks a visible value as available at build time, says it is public, and answers the row", async () => {
    const current = await fixture();
    const bodies: string[] = [];
    recordedWrite(bodies);
    await run(current.runtime, [
      "env",
      "set",
      "web",
      "NEXT_PUBLIC_SITE_URL=https://one.example",
      "--build-time",
    ]);
    assert.deepEqual(bodies.map(parseJson), [
      { value: "https://one.example", secret: false, buildTime: true },
    ]);
    assert.deepEqual(current.output, [
      "✔ NEXT_PUBLIC_SITE_URL set on web: the next deployment reads it",
      "▲ NEXT_PUBLIC_SITE_URL is public: its value is written into the image, where anyone who can pull it reads it",
    ]);
  });

  test("a secret by default, a visible value with --plain, and --no-build-time clears the mark", async () => {
    const current = await fixture();
    const bodies: string[] = [];
    recordedWrite(bodies);
    const assignment = "NEXT_PUBLIC_SITE_URL=https://one.example?a=b";
    await run(current.runtime, ["--json", "env", "set", "web", assignment]);
    await run(current.runtime, [
      "--json",
      "env",
      "set",
      "web",
      assignment,
      "--plain",
    ]);
    await run(current.runtime, [
      "--json",
      "env",
      "set",
      "web",
      assignment,
      "--no-build-time",
    ]);
    assert.deepEqual(bodies.map(parseJson), [
      { value: "https://one.example?a=b" },
      { value: "https://one.example?a=b", secret: false },
      { value: "https://one.example?a=b", buildTime: false },
    ]);
    assert.deepEqual(types(current.output), [
      "variable_set",
      "build_time_public",
      "variable_set",
      "build_time_public",
      "variable_set",
      "build_time_public",
    ]);
    assert.equal(
      jsonAt(parseJson(current.output[0] ?? ""), "data", "buildTime"),
      true,
    );
  });
});

/** What a person sees of an output: its text, without the terminal modes it sets. */
function textShown(output: PassThrough): string {
  return stripVTControlCharacters(String(output.read()));
}

describe("env set: a value given aside from the command line", () => {
  test("reads it from standard input, less one final line break", async () => {
    const values = [
      ["secret\r\n", "secret"],
      ["first=1\nsecond\n\n", "first=1\nsecond\n"],
    ];
    for (const [given, sent] of values) {
      const current = await fixture();
      const bodies: string[] = [];
      recordedWrite(bodies);
      const { child, exit } = startBinary(
        ["env", "set", "web", "NEXT_PUBLIC_SITE_URL"],
        current.root,
        current.runtime.configHome,
      );
      child.stdin?.end(given);
      assert.equal(await exit, 0);
      assert.deepEqual(bodies.map(parseJson), [{ value: sent }]);
    }
  });

  test("stops before any request when no value comes, or the name is refused", async () => {
    const current = await fixture();
    const refusals: [string[], RegExp][] = [
      [["API_KEY"], /No value for API_KEY/],
      [
        ["NODE_ENV", "--build-time"],
        /NODE_ENV cannot be a build-time variable/,
      ],
      [[""], /Invalid variable ""/],
    ];
    for (const [args, told] of refusals) {
      const binary = startBinary(
        ["env", "set", "web", ...args],
        current.root,
        current.runtime.configHome,
      );
      binary.child.stdin?.end("\n");
      assert.equal(await binary.exit, 2);
      assert.match(binary.stderr(), told);
    }
    assert.deepEqual(requests, []);
  });

  test("asks for it at a terminal without showing it, and Ctrl+C gives none", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const answer = hiddenAnswer("Value of API_KEY", input, output);
    input.write("wrong\u0015sk_live_1é\u007f\u001b[A3\r");
    assert.equal(await answer, "sk_live_13");
    assert.equal(textShown(output), "Value of API_KEY: \n");
    const cancelled = hiddenAnswer("Value of API_KEY", input, output);
    input.write("sk_live\u0003");
    await assert.rejects(cancelled, { name: "CancelledError" });
    assert.equal(textShown(output), "Value of API_KEY: \n");
  });

  test("keeps every line of a pasted value, whatever line breaks the terminal sends", async () => {
    const pastes = [
      ["-----BEGIN\rMII=\r-----END\r", "-----BEGIN\nMII=\n-----END"],
      ["a: 1\r\nb: 2", "a: 1\nb: 2"],
      ["one\n\n\ttwo", "one\n\n\ttwo"],
    ];
    for (const [pasted, value] of pastes) {
      const input = new PassThrough();
      const output = new PassThrough();
      const answer = hiddenAnswer("Value of API_KEY", input, output);
      assert.ok(String(output.read()).includes("\u001b[?2004h"));
      input.write(`\u001b[200~${pasted}\u001b[201~\r`);
      assert.equal(await answer, value);
      assert.ok(String(output.read()).includes("\u001b[?2004l"));
    }
  });
});

describe("env set: Ctrl+C at its question", () => {
  const PRESS_CTRL_C_AT_A_TERMINAL = [
    "process.stdin.isTTY = true;",
    "process.stderr.isTTY = true;",
    'process.stdin.push("\\u0003");',
  ].join("");

  test("exits with 130, with --json as without", async () => {
    const current = await fixture();
    for (const flags of [[], ["--json"]]) {
      const result = await runCliBinary(
        [...flags, "env", "set", "web", "API_KEY"],
        current.root,
        {
          XDG_CONFIG_HOME: current.runtime.configHome,
          NODE_OPTIONS: `--import data:text/javascript,${encodeURIComponent(PRESS_CTRL_C_AT_A_TERMINAL)}`,
        },
      );
      assert.match(result.stderr, /cancelled/i);
      assert.equal(result.status, 130, flags.join(" "));
    }
  });
});

describe("env set: what is refused", () => {
  test("refuses a name or a value the API would refuse, before any request", async () => {
    const refusedNames = [
      "NODE_ENV",
      "HTTP_PROXY",
      "BUILDKIT_SYNTAX",
      "next_public_url",
      "1URL",
      "A-B",
    ];
    for (const name of refusedNames) {
      assert.throws(
        () => parseVariableAssignment(`${name}=x`, { buildTime: true }),
        (error) =>
          error instanceof CliError &&
          error.code === "invalid_build_time_name" &&
          error.detail === name,
        name,
      );
      assert.deepEqual(parseVariableAssignment(`${name}=x`), {
        key: name,
        value: "x",
      });
    }
    for (const value of ["a\nb", "a\tb", "x".repeat(1025)]) {
      assert.throws(
        () => parseVariableAssignment(`URL=${value}`, { buildTime: true }),
        (error) =>
          error instanceof CliError &&
          error.code === "invalid_build_time_value" &&
          error.detail === "URL",
      );
    }
    assert.deepEqual(
      parseVariableAssignment(`_URL=${"é".repeat(1024)}`, { buildTime: true }),
      { key: "_URL", value: "é".repeat(1024) },
    );
    for (const text of ["URL", "URL=", "=x", ""]) {
      assert.throws(
        () => parseVariableAssignment(text),
        (error) =>
          error instanceof CliError &&
          error.code === "invalid_variable_assignment" &&
          error.detail !== "x",
        text,
      );
    }
    assert.deepEqual(variableWriteOf({ key: "K", value: "v" }, {}), {
      value: "v",
    });

    const current = await fixture();
    const before = requests.length;
    await assert.rejects(
      run(current.runtime, [
        "env",
        "set",
        "web",
        "NODE_ENV=test",
        "--build-time",
      ]),
      (error) =>
        error instanceof CliError &&
        error.code === "invalid_build_time_name" &&
        describeFailure(error, "en")?.exitCode === 2,
    );
    assert.equal(requests.length, before);
  });

  test("a refused mark is told in both languages", () => {
    const secret = new CloudApiError(
      400,
      "cloud.errors.settings.entry.build_time_secret",
    );
    assert.equal(
      describeApiError(secret, "en").title,
      "A secret is never available at build time",
    );
    assert.equal(
      describeApiError(secret, "fr").title,
      "Un secret n’est jamais disponible au build",
    );
    const limit = new CloudApiError(
      409,
      "cloud.errors.settings.build_time_limit",
    );
    assert.match(describeApiError(limit, "en").reason ?? "", /32 variables/);
    assert.match(describeApiError(limit, "fr").reason ?? "", /32 variables/);
  });
});

describe("env unset", () => {
  test("removes the variable at its path and says so", async () => {
    const current = await fixture();
    routes[`DELETE ${SITE_URL_PATH}`] = (_, response) => {
      response.writeHead(200);
      response.end();
    };
    await run(current.runtime, ["env", "unset", "web", "NEXT_PUBLIC_SITE_URL"]);
    assert.deepEqual(current.output, [
      "✔ NEXT_PUBLIC_SITE_URL removed from web",
    ]);
    await run(current.runtime, [
      "--json",
      "env",
      "unset",
      "web",
      "NEXT_PUBLIC_SITE_URL",
    ]);
    assert.deepEqual(types(current.output.slice(1)), ["variable_removed"]);
    assert.ok(requests.includes(`DELETE ${SITE_URL_PATH}`));
  });

  test("refuses an empty name before any request, as a script's unset variable gives", async () => {
    const current = await fixture();
    await assert.rejects(run(current.runtime, ["env", "unset", "web", ""]), {
      code: "variable_name_missing",
    });
    assert.deepEqual(requests, []);
  });
});
