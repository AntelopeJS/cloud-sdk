import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CloudApiError } from "@antelopejs/cloud-sdk";
import { describeApiError } from "../src/error-messages.js";
import { CliError } from "../src/errors.js";
import {
  fixture,
  runBinary,
  serveMockApi,
  startBinary,
  told,
} from "./ux-fixture.js";

serveMockApi();

const REFUSALS: [number, string, Record<string, string>, RegExp, RegExp][] = [
  [404, "settings.unknown_service", {}, /role/, /rôle/],
  [
    422,
    "builds.library_package",
    { name: "@acme/ui" },
    /^@acme\/ui is a package/,
    /^@acme\/ui est un paquet/,
  ],
  [409, "builds.interrupted", {}, /interrupted before/, /interrompue avant/],
  [409, "builds.missing_port", {}, /port/, /port/],
  [409, "builds.not_upload_source", {}, /upload/, /envoi/],
  [409, "builds.quota_exhausted", {}, /build allowance/, /quota .*build/],
  [409, "services.app_name_taken", {}, /name/, /nom/],
  [422, "infra.rejected", {}, /as it is/, /en l’état/],
  [
    409,
    "deploy.interrupted",
    {},
    /may not have been applied/,
    /pas été appliqué/,
  ],
  [404, "deploy.revision_not_found", {}, /revision/, /révision/],
  [409, "deploy.rollback_target_is_desired", {}, /already/, /déjà/],
  [409, "deploy.revision_not_replayable", {}, /again/, /à nouveau/],
  [
    400,
    "settings.entry.invalid_value",
    { key: "API_KEY" },
    /^The value of API_KEY is too long/,
    /^La valeur de API_KEY est trop longue/,
  ],
];

describe("refusals of the current API", () => {
  for (const [status, code, params, en, fr] of REFUSALS)
    test(`${code} says what was refused, in both languages`, () => {
      const error = new CloudApiError(
        status,
        `cloud.errors.${code}`,
        undefined,
        params,
      );
      for (const [lang, expected] of [
        ["en", en],
        ["fr", fr],
      ] as const) {
        const { title, reason } = describeApiError(error, lang);
        assert.match([title, reason].join(" "), expected);
        assert.doesNotMatch(told(error, lang), /\{\w+\}/);
      }
    });
});

describe("advice as the terminal prints it", () => {
  test("no word of it is masked as a secret", async () => {
    const current = await fixture();
    for (const lang of ["en", "fr"]) {
      const token = await runBinary(
        ["--lang", lang, "--token", "bad", "whoami"],
        current,
      );
      assert.match(token.stderr, /--token.*ANTELOPE_CLOUD_TOKEN/);
      const value = startBinary(
        ["--lang", lang, "env", "set", "web", "API_KEY"],
        current.root,
        current.runtime.configHome,
      );
      value.child.stdin?.end();
      assert.equal(await value.exit, 2);
      assert.match(value.stderr(), /env set <service> API_KEY </);
      assert.doesNotMatch(token.stderr + value.stderr(), /\*\*\*/);
    }
  });

  test("points to nothing below it: the values and links come first", () => {
    for (const code of ["unknown_region", "deployment_failed"])
      assert.doesNotMatch(
        told(new CliError(code, "web")) + told(new CliError(code, "web"), "fr"),
        /below|ci-dessous/,
      );
  });
});
