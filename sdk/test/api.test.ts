import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
  CloudApi,
  CloudApiError,
  createDevice,
  DEFAULT_API_URL,
  exchangeDevice,
  InvalidApiResponseError,
  revokeToken,
} from "../src/index.js";

interface Sent {
  url: string;
  method: string;
  authorization: string | null;
  idempotencyKey: string | null;
  body: string;
}

/** A `fetch` that records each request and answers every one with `answer`. */
function recorder(answer: () => Response) {
  const sent: Sent[] = [];
  const send: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    sent.push({
      url: request.url,
      method: request.method,
      authorization: request.headers.get("authorization"),
      idempotencyKey: request.headers.get("idempotency-key"),
      body: await request.text(),
    });
    return answer();
  };
  return { sent, send };
}

function json(status: number, text: string, headers?: HeadersInit): Response {
  const all = new Headers(headers);
  all.set("content-type", "application/json");
  return new Response(text, { status, headers: all });
}

const OTHER_ORIGIN = "http://127.0.0.1:4010";
const GATEWAY = `${OTHER_ORIGIN}/cloud`;

describe("endpoint", () => {
  test("a client without a base URL talks to the production API", async () => {
    const { sent, send } = recorder(() => json(200, JSON.stringify([])));
    await new CloudApi({ token: "t-1", fetch: send }).listProjects();
    assert.equal(
      sent[0]?.url,
      "https://api.antelopejs.cloud/api/cloud/projects/",
    );
    assert.equal(sent[0]?.authorization, "Bearer t-1");
  });

  test("a base URL and its path move typed calls, uploads and streams alike", async () => {
    const receipt = { deploymentId: "d-1", buildId: "b-1", status: "queued" };
    const { sent, send } = recorder(() => json(202, JSON.stringify(receipt)));
    const api = new CloudApi({
      token: "t",
      baseUrl: `${GATEWAY}/`,
      fetch: send,
    });
    await api.deploy("service/api", new Uint8Array([1, 2]));
    await api.listProjects().catch(() => undefined);
    await api.logs("s", { follow: true }).next();
    assert.deepEqual(
      sent.map((request) => request.url),
      [
        `${GATEWAY}/api/cloud/services/service%2Fapi/source-deployments`,
        `${GATEWAY}/api/cloud/projects/`,
        `${GATEWAY}/api/cloud/services/s/logs?follow=true`,
      ],
    );
  });

  test("the device login names the device and follows the base URL", async () => {
    const device = {
      device_code: "dc",
      user_code: "UC",
      verification_uri: "https://console.example/device",
      expires_in: 600,
      interval: 5,
    };
    const { sent, send } = recorder(() => json(200, JSON.stringify(device)));
    await createDevice("Antelope DMS", { baseUrl: OTHER_ORIGIN, fetch: send });
    await exchangeDevice("dc", { fetch: send }).catch(() => undefined);
    assert.equal(sent[0]?.url, `${OTHER_ORIGIN}/api/cloud/cli/device`);
    assert.deepEqual(JSON.parse(sent[0]?.body ?? ""), {
      device_name: "Antelope DMS",
    });
    assert.equal(sent[1]?.url, `${DEFAULT_API_URL}/api/cloud/cli/token`);
  });

  test("a token revokes itself with a DELETE that presents it, and a refusal keeps its status", async () => {
    const accepted = recorder(() => new Response(null, { status: 200 }));
    await revokeToken("aclt.t-1", {
      baseUrl: OTHER_ORIGIN,
      fetch: accepted.send,
    });
    const [request] = accepted.sent;
    assert.equal(request?.method, "DELETE");
    assert.equal(request?.url, `${OTHER_ORIGIN}/api/cloud/cli/token`);
    assert.equal(request?.authorization, "Bearer aclt.t-1");

    for (const status of [401, 404]) {
      const refused = recorder(() => json(status, JSON.stringify("refused")));
      await assert.rejects(
        revokeToken("aclt.t-1", { fetch: refused.send }),
        (error) => error instanceof CloudApiError && error.status === status,
      );
    }
  });
});

describe("projects", () => {
  test("a project created from a repository sends the repository and the branch it builds", async () => {
    const created = {
      projectId: "p-1",
      slug: "shop",
      region: "eu",
      environmentId: "e-1",
      serviceId: "s-1",
    };
    const { sent, send } = recorder(() => json(200, JSON.stringify(created)));
    const api = new CloudApi({ token: "t", fetch: send });
    const project = await api.createProject({
      slug: "shop",
      repository: "acme/shop",
      branch: "main",
    });
    assert.equal(project.serviceId, "s-1");
    assert.deepEqual(JSON.parse(sent[0]?.body ?? ""), {
      slug: "shop",
      repository: "acme/shop",
      branch: "main",
    });
  });

  test("a create sends its idempotency key as the Idempotency-Key header, and no header without one", async () => {
    const created = {
      projectId: "p-1",
      slug: "shop",
      region: "eu",
      environmentId: "e-1",
      serviceId: null,
    };
    const { sent, send } = recorder(() => json(200, JSON.stringify(created)));
    const api = new CloudApi({ token: "t", fetch: send });
    await api.createProject(
      { slug: "shop" },
      { idempotencyKey: "setup-2f6c1e0a" },
    );
    await api.createProject({ slug: "shop" });
    assert.deepEqual(
      sent.map((request) => request.idempotencyKey),
      ["setup-2f6c1e0a", null],
    );
    assert.deepEqual(JSON.parse(sent[0]?.body ?? ""), { slug: "shop" });
  });
});

describe("refusals", () => {
  test("a refusal carries its code and string params", async () => {
    const body = {
      message: "cloud.errors.node",
      params: { versions: "22, 24", n: 1 },
    };
    const { send } = recorder(() => json(422, JSON.stringify(body)));
    const api = new CloudApi({ token: "t", fetch: send });
    await assert.rejects(api.readProject("p"), (error) => {
      assert.ok(error instanceof CloudApiError);
      assert.equal(error.status, 422);
      assert.equal(error.code, "cloud.errors.node");
      assert.deepEqual(error.params, { versions: "22, 24" });
      return true;
    });
  });

  test("a refusal that names no code is an api_error, not an empty code or a proxy's page", async () => {
    const page = "<html><body><h1>502 Bad Gateway</h1></body></html>";
    const answers = [
      () => new Response("", { status: 502 }),
      () => json(502, JSON.stringify({ error: "" })),
      () =>
        new Response(page, {
          status: 502,
          headers: { "content-type": "text/html; charset=UTF-8" },
        }),
    ];
    for (const answer of answers) {
      const api = new CloudApi({ token: "t", fetch: recorder(answer).send });
      const calls = [
        () => api.listProjects(),
        () => api.logs("s", { follow: true }).next(),
      ];
      for (const call of calls)
        await assert.rejects(call, { status: 502, code: "api_error" });
    }
  });

  test("a refusal in plain text keeps its text as the message, and only a bare key becomes the code", async () => {
    for (const [text, code] of [
      ["Bad gateway\n", "api_error"],
      ["cloud.errors.projects.slug_taken", "cloud.errors.projects.slug_taken"],
    ] as const) {
      const { send } = recorder(() => new Response(text, { status: 502 }));
      const api = new CloudApi({ token: "t", fetch: send });
      const calls = [
        () => api.listProjects(),
        () => api.logs("s", { follow: true }).next(),
      ];
      for (const call of calls)
        await assert.rejects(call, { status: 502, code, message: text });
    }
  });

  test("a sentence in a JSON refusal is the message of a typed call, not its code", async () => {
    const { send } = recorder(() =>
      json(400, JSON.stringify({ error: "The name is not free" })),
    );
    await assert.rejects(
      new CloudApi({ token: "t", fetch: send }).listProjects(),
      {
        status: 400,
        code: "api_error",
        message: "The name is not free",
      },
    );
  });

  test("a rate-limited login says how long to wait", async () => {
    const { send } = recorder(() =>
      json(429, JSON.stringify("too_many_requests"), { "retry-after": "17" }),
    );
    await assert.rejects(createDevice("CLI", { fetch: send }), (error) => {
      assert.ok(error instanceof CloudApiError);
      assert.equal(error.code, "too_many_requests");
      assert.equal(error.retryAfterS, 17);
      return true;
    });
  });

  test("a rate-limited typed call says how long to wait", async () => {
    const { send } = recorder(() =>
      json(429, JSON.stringify("too_many_requests"), { "retry-after": "12" }),
    );
    const api = new CloudApi({ token: "t", fetch: send });
    await assert.rejects(api.createProject({ slug: "shop" }), (error) => {
      assert.ok(error instanceof CloudApiError);
      assert.equal(error.code, "too_many_requests");
      assert.equal(error.retryAfterS, 12);
      return true;
    });
  });

  test("a refused log stream says how long to wait", async () => {
    const { send } = recorder(() =>
      json(429, JSON.stringify("too_many_streams"), { "retry-after": "30" }),
    );
    const api = new CloudApi({ token: "t", fetch: send });
    await assert.rejects(api.logs("s", { follow: true }).next(), (error) => {
      assert.ok(error instanceof CloudApiError);
      assert.equal(error.status, 429);
      assert.equal(error.code, "too_many_streams");
      assert.equal(error.retryAfterS, 30);
      return true;
    });
  });

  test("an upload accepted with something other than a receipt is refused", async () => {
    const { send } = recorder(() =>
      json(202, JSON.stringify({ deploymentId: "d-1" })),
    );
    const api = new CloudApi({ token: "t", fetch: send });
    await assert.rejects(
      api.deploy("s", new Uint8Array([1])),
      InvalidApiResponseError,
    );
  });
});

describe("an accepted answer that is not JSON", () => {
  test("is refused as unreadable by every call that reads one, whatever its length header", async () => {
    const page = "<html>Sign in to the network</html>";
    const headers = { "content-length": String(page.length) };
    const answers = [
      () => new Response(page),
      () => new Response(page, { headers }),
      () => new Response(""),
    ];
    for (const answer of answers) {
      const { send } = recorder(answer);
      const api = new CloudApi({ token: "t", fetch: send });
      const calls: (() => Promise<object>)[] = [
        () => api.listProjects(),
        () => api.projectDeployments.list("p"),
        () => api.deploy("s", new Uint8Array([1])),
        () => createDevice("CLI", { fetch: send }),
      ];
      for (const call of calls)
        await assert.rejects(call, InvalidApiResponseError);
    }
  });

  test("is accepted by a call that reads none", async () => {
    const { send } = recorder(() => new Response("OK"));
    const api = new CloudApi({ token: "t", fetch: send });
    await assert.doesNotReject(api.setServicePort("s", 8080));
    await assert.doesNotReject(revokeToken("t", { fetch: send }));
  });
});

describe("environment variables", () => {
  const environment = ["p/1", "env 2"] as const;
  const encodedEnvironment = "p%2F1/environments/env%202";
  const variableUrl = (key: string) =>
    `${DEFAULT_API_URL}/api/cloud/projects/${encodedEnvironment}/services/svc%2F3/variables/${key}`;
  const row = {
    serviceId: "svc/3",
    key: "API KEY",
    secret: true,
    value: null,
    origin: { type: "manual" },
  };

  test("a list reads the environment's variables at its encoded path", async () => {
    const list = { variables: [row] };
    const { sent, send } = recorder(() => json(200, JSON.stringify(list)));
    const api = new CloudApi({ token: "t-1", fetch: send });

    assert.deepEqual(await api.listVariables(...environment), list);
    assert.equal(sent[0]?.method, "GET");
    assert.equal(
      sent[0]?.url,
      `${DEFAULT_API_URL}/api/cloud/projects/${encodedEnvironment}/variables`,
    );
    assert.equal(sent[0]?.authorization, "Bearer t-1");
  });

  test("a set puts the body at the encoded variable path and answers the row, which a POST to the list would miss", async () => {
    const { sent, send } = recorder(() => json(200, JSON.stringify(row)));
    const api = new CloudApi({ token: "t", fetch: send });

    const written = await api.setVariable(...environment, "svc/3", "API KEY", {
      value: "s3cret",
      secret: true,
    });

    assert.deepEqual(written, row);
    assert.equal(sent[0]?.method, "PUT");
    assert.equal(sent[0]?.url, variableUrl("API%20KEY"));
    assert.deepEqual(JSON.parse(sent[0]?.body ?? ""), {
      value: "s3cret",
      secret: true,
    });
  });

  test("a delete accepts an answer with no body, which a client demanding JSON data would refuse", async () => {
    for (const status of [200, 204]) {
      const { sent, send } = recorder(() => new Response(null, { status }));
      const api = new CloudApi({ token: "t", fetch: send });

      assert.equal(
        await api.deleteVariable(...environment, "svc/3", "KEY"),
        undefined,
      );
      assert.equal(sent[0]?.method, "DELETE");
      assert.equal(sent[0]?.url, variableUrl("KEY"));
    }
  });

  test("a refused list, set or delete is a CloudApiError carrying the code", async () => {
    const { send } = recorder(() =>
      json(404, JSON.stringify("cloud.errors.settings.unknown_variable")),
    );
    const api = new CloudApi({ token: "t", fetch: send });
    const calls = [
      () => api.listVariables(...environment),
      () => api.setVariable(...environment, "svc/3", "KEY", { value: "v" }),
      () => api.deleteVariable(...environment, "svc/3", "KEY"),
    ];

    for (const call of calls) {
      await assert.rejects(call(), (error) => {
        assert.ok(error instanceof CloudApiError);
        assert.equal(error.status, 404);
        assert.equal(error.code, "cloud.errors.settings.unknown_variable");
        return true;
      });
    }
  });
});

describe("build-time variables", () => {
  const environment = ["p/1", "env 2"] as const;
  const marked = {
    serviceId: "svc/3",
    key: "NEXT_PUBLIC_SITE_URL",
    secret: false,
    value: "https://one.example",
    buildTime: true,
    origin: { type: "manual" },
  };

  test("a set sends the mark with the visible value, and answers the row marked", async () => {
    const { sent, send } = recorder(() => json(200, JSON.stringify(marked)));
    const api = new CloudApi({ token: "t", fetch: send });

    const written = await api.setVariable(
      ...environment,
      "svc/3",
      "NEXT_PUBLIC_SITE_URL",
      { value: "https://one.example", secret: false, buildTime: true },
    );

    assert.equal(written.buildTime, true);
    assert.deepEqual(JSON.parse(sent[0]?.body ?? ""), {
      value: "https://one.example",
      secret: false,
      buildTime: true,
    });
  });

  test("a set without the mark sends none, so a held variable keeps its own", async () => {
    const { sent, send } = recorder(() => json(200, JSON.stringify(marked)));
    const api = new CloudApi({ token: "t", fetch: send });

    await api.setVariable(...environment, "svc/3", "NEXT_PUBLIC_SITE_URL", {
      value: "https://two.example",
    });

    assert.deepEqual(JSON.parse(sent[0]?.body ?? ""), {
      value: "https://two.example",
    });
  });

  test("a list reads the mark on each row, and a row from an older API has none", async () => {
    const older = {
      serviceId: "svc/3",
      key: "API_KEY",
      secret: true,
      value: null,
      origin: { type: "manual" },
    };
    const list = { variables: [marked, older] };
    const { send } = recorder(() => json(200, JSON.stringify(list)));
    const api = new CloudApi({ token: "t", fetch: send });

    const read = await api.listVariables(...environment);

    assert.deepEqual(
      read.variables.map((variable) => variable.buildTime),
      [true, undefined],
    );
  });

  test("a refused mark is a CloudApiError carrying the code", async () => {
    const refusals: Array<[number, string]> = [
      [400, "cloud.errors.settings.entry.build_time_secret"],
      [400, "cloud.errors.settings.entry.build_time_name"],
      [400, "cloud.errors.settings.entry.build_time_value"],
      [409, "cloud.errors.settings.build_time_limit"],
    ];

    for (const [status, code] of refusals) {
      const { send } = recorder(() => json(status, JSON.stringify(code)));
      const api = new CloudApi({ token: "t", fetch: send });

      await assert.rejects(
        api.setVariable(...environment, "svc/3", "NODE_ENV", {
          value: "production",
          buildTime: true,
        }),
        (error) => {
          assert.ok(error instanceof CloudApiError);
          assert.equal(error.status, status);
          assert.equal(error.code, code);
          return true;
        },
      );
    }
  });
});
