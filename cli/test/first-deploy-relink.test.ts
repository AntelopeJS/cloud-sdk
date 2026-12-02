import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { readProjectConfig } from "../src/config.js";
import { describeFailure } from "../src/error-messages.js";
import { CliError } from "../src/errors.js";
import { api, run, scripted, serveMockApi } from "./first-deploy-fixture.js";

const RELINK = /link (\S+) --service (\S+)=\. /;

serveMockApi();

async function refusal(deploy: Promise<void>): Promise<CliError> {
  const error: unknown = await deploy.then(
    () => assert.fail("the deploy went through"),
    (cause: unknown) => cause,
  );
  assert.ok(error instanceof CliError);
  assert.equal(error.code, "project_slug_taken");
  return error;
}

describe("a deployed folder whose link is gone", () => {
  test("names the link command that restores it, and that command does", async () => {
    api.services.push({
      id: "service-web",
      name: "web",
      status: "online",
      primaryHost: null,
    });
    const current = await scripted("demo");
    const error = await refusal(run(current.runtime, ["--yes", "deploy"]));
    const fix = describeFailure(error, "en")?.fixes?.[0] ?? "";
    assert.match(fix, /lost its \.antelope\/cloud\.json/);
    const [, project, service] = RELINK.exec(fix) ?? [];
    assert.deepEqual([project, service], ["demo", "web"]);
    await run(current.runtime, ["link", project, "--service", `${service}=.`]);
    assert.equal(
      (await readProjectConfig(current.root)).project,
      "project-demo",
    );
    await run(current.runtime, ["--yes", "deploy"]);
    assert.ok(
      api.requests.includes(
        "POST /api/cloud/services/service-web/source-deployments",
      ),
    );
  });

  test("names the service the deploy was asked for, in both languages", async () => {
    const current = await scripted("demo");
    const error = await refusal(
      run(current.runtime, ["--yes", "deploy", "api"]),
    );
    for (const lang of ["en", "fr"]) {
      const fix = describeFailure(error, lang)?.fixes?.[0] ?? "";
      assert.deepEqual(RELINK.exec(fix)?.slice(1), ["demo", "api"]);
    }
  });
});
