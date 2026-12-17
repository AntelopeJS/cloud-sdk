import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { CloudApi, CloudApiError } from "../src/index.js";

interface Sent {
  url: string;
  method: string;
  authorization: string | null;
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
      body: await request.text(),
    });
    return answer();
  };
  return { sent, send };
}

const SERVICE = "https://api.antelopejs.cloud/api/cloud/services/svc%2F3";

describe("service network settings", () => {
  test("a port is put at the encoded service path, null clears it, and an answer with no body is accepted", async () => {
    for (const status of [200, 204]) {
      const { sent, send } = recorder(() => new Response(null, { status }));
      const api = new CloudApi({ token: "t-1", fetch: send });

      assert.equal(await api.setServicePort("svc/3", 5010), undefined);
      await api.setServicePort("svc/3", null);

      assert.deepEqual(
        sent.map(
          (request) => `${request.method} ${request.url} ${request.body}`,
        ),
        [
          `PUT ${SERVICE}/port {"port":5010}`,
          `PUT ${SERVICE}/port {"port":null}`,
        ],
      );
      assert.equal(sent[0]?.authorization, "Bearer t-1");
    }
  });

  test("an exposure is put at the service's network path, open or closed", async () => {
    const { sent, send } = recorder(() => new Response(null, { status: 200 }));
    const api = new CloudApi({ token: "t", fetch: send });

    assert.equal(await api.setServiceExposure("svc/3", true), undefined);
    await api.setServiceExposure("svc/3", false);

    assert.deepEqual(
      sent.map((request) => `${request.method} ${request.url} ${request.body}`),
      [
        `PUT ${SERVICE}/network {"isPublic":true}`,
        `PUT ${SERVICE}/network {"isPublic":false}`,
      ],
    );
  });

  test("a refused port or exposure is a CloudApiError carrying the code", async () => {
    const { send } = recorder(
      () =>
        new Response(
          JSON.stringify("cloud.errors.settings.public_needs_port"),
          {
            status: 409,
            headers: { "content-type": "application/json" },
          },
        ),
    );
    const api = new CloudApi({ token: "t", fetch: send });
    const calls = [
      () => api.setServicePort("svc/3", null),
      () => api.setServiceExposure("svc/3", true),
    ];

    for (const call of calls) {
      await assert.rejects(call(), (error) => {
        assert.ok(error instanceof CloudApiError);
        assert.equal(error.status, 409);
        assert.equal(error.code, "cloud.errors.settings.public_needs_port");
        return true;
      });
    }
  });
});

describe("a service built from a repository", () => {
  const SERVICES =
    "https://api.antelopejs.cloud/api/cloud/projects/prj%2F1/environments/env%2F2/services";

  test("is created with its repository and the Dockerfile that builds it, and answers its id", async () => {
    const created = {
      serviceId: "svc-9",
      name: "dashboard",
      appName: "shop-dashboard",
    };
    const { sent, send } = recorder(
      () =>
        new Response(JSON.stringify(created), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const api = new CloudApi({ token: "t-1", fetch: send });

    const answer = await api.createService("prj/1", "env/2", {
      name: "dashboard",
      appName: "shop-dashboard",
      source: {
        type: "repository",
        repository: "acme/shop",
        dockerfilePath: "frontend.Dockerfile",
      },
      port: 3000,
      isPublic: true,
    });

    assert.deepEqual(answer, created);
    assert.equal(sent[0]?.method, "POST");
    assert.equal(sent[0]?.url, SERVICES);
    assert.equal(sent[0]?.authorization, "Bearer t-1");
    assert.deepEqual(JSON.parse(sent[0]?.body ?? ""), {
      name: "dashboard",
      appName: "shop-dashboard",
      source: {
        type: "repository",
        repository: "acme/shop",
        dockerfilePath: "frontend.Dockerfile",
      },
      port: 3000,
      isPublic: true,
    });
  });

  test("an upload service without an application name leaves it to the server and answers the one it got", async () => {
    const created = {
      serviceId: "svc-1",
      name: "web",
      appName: "shop-3f9a1c2e",
    };
    const { sent, send } = recorder(
      () =>
        new Response(JSON.stringify(created), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    );
    const api = new CloudApi({ token: "t", fetch: send });

    const answer = await api.createService("prj/1", "env/2", {
      name: "web",
      source: { type: "upload" },
    });

    assert.deepEqual(answer, created);
    assert.deepEqual(JSON.parse(sent[0]?.body ?? ""), {
      name: "web",
      source: { type: "upload" },
    });
  });

  test("its Dockerfile is put at the encoded service path, null goes back to the default, and an answer with no body is accepted", async () => {
    for (const status of [200, 204]) {
      const { sent, send } = recorder(() => new Response(null, { status }));
      const api = new CloudApi({ token: "t", fetch: send });

      assert.equal(
        await api.setServiceDockerfile("svc/3", "apps/web/Dockerfile"),
        undefined,
      );
      await api.setServiceDockerfile("svc/3", null);

      assert.deepEqual(
        sent.map(
          (request) => `${request.method} ${request.url} ${request.body}`,
        ),
        [
          `PUT ${SERVICE}/source-dockerfile {"path":"apps/web/Dockerfile"}`,
          `PUT ${SERVICE}/source-dockerfile {"path":null}`,
        ],
      );
    }
  });

  test("a refused Dockerfile is a CloudApiError carrying the code", async () => {
    const refusals: Array<[number, string]> = [
      [400, "cloud.errors.settings.invalid_dockerfile_path"],
      [409, "cloud.errors.settings.not_a_repository_source"],
    ];

    for (const [status, code] of refusals) {
      const { send } = recorder(
        () =>
          new Response(JSON.stringify(code), {
            status,
            headers: { "content-type": "application/json" },
          }),
      );
      const api = new CloudApi({ token: "t", fetch: send });

      await assert.rejects(
        api.setServiceDockerfile("svc/3", "../Dockerfile"),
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

describe("a service built from a folder of its repository", () => {
  const SERVICES =
    "https://api.antelopejs.cloud/api/cloud/projects/prj%2F1/environments/env%2F2/services";
  const source = {
    type: "repository" as const,
    repository: "acme/shop",
    dockerfilePath: "docker/web.Dockerfile",
    rootPath: "apps/web",
    sharedPaths: ["packages/ui", "pnpm-lock.yaml"],
  };

  test("is created with its root folder and shared paths next to its Dockerfile", async () => {
    const { sent, send } = recorder(
      () =>
        new Response(
          JSON.stringify({ serviceId: "svc-9", name: "web", appName: "web" }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
    );
    const api = new CloudApi({ token: "t", fetch: send });

    await api.createService("prj/1", "env/2", {
      name: "web",
      appName: "web",
      source,
      port: 3000,
    });

    assert.equal(sent[0]?.url, SERVICES);
    assert.deepEqual(JSON.parse(sent[0]?.body ?? ""), {
      name: "web",
      appName: "web",
      source,
      port: 3000,
    });
  });

  test("its root folder is put at the encoded service path, null goes back to the repository root, and an answer with no body is accepted", async () => {
    for (const status of [200, 204]) {
      const { sent, send } = recorder(() => new Response(null, { status }));
      const api = new CloudApi({ token: "t", fetch: send });

      assert.equal(
        await api.setServiceRootPath("svc/3", "apps/web"),
        undefined,
      );
      await api.setServiceRootPath("svc/3", null);

      assert.deepEqual(
        sent.map(
          (request) => `${request.method} ${request.url} ${request.body}`,
        ),
        [
          `PUT ${SERVICE}/source-root-path {"path":"apps/web"}`,
          `PUT ${SERVICE}/source-root-path {"path":null}`,
        ],
      );
    }
  });

  test("its shared paths are put as the list given, and an empty list clears them", async () => {
    const { sent, send } = recorder(() => new Response(null, { status: 200 }));
    const api = new CloudApi({ token: "t", fetch: send });

    assert.equal(
      await api.setServiceSharedPaths("svc/3", source.sharedPaths),
      undefined,
    );
    await api.setServiceSharedPaths("svc/3", []);

    assert.deepEqual(
      sent.map((request) => `${request.method} ${request.url} ${request.body}`),
      [
        `PUT ${SERVICE}/source-shared-paths {"paths":["packages/ui","pnpm-lock.yaml"]}`,
        `PUT ${SERVICE}/source-shared-paths {"paths":[]}`,
      ],
    );
  });
});

describe("the whole source of a service", () => {
  const source = {
    type: "repository" as const,
    repository: "acme/shop",
    dockerfilePath: "docker/web.Dockerfile",
    rootPath: "apps/web",
    sharedPaths: ["packages/ui", "pnpm-lock.yaml"],
  };

  test("is put in one write, a repository with its layout or an upload", async () => {
    const { sent, send } = recorder(() => new Response(null, { status: 200 }));
    const api = new CloudApi({ token: "t", fetch: send });

    assert.equal(
      await api.setServiceSource("svc/3", { ...source, branch: "main" }),
      undefined,
    );
    await api.setServiceSource("svc/3", { type: "upload" });

    assert.deepEqual(
      sent.map((request) => `${request.method} ${request.url}`),
      [`PUT ${SERVICE}/source`, `PUT ${SERVICE}/source`],
    );
    assert.deepEqual(JSON.parse(sent[0]?.body ?? ""), {
      ...source,
      branch: "main",
    });
    assert.deepEqual(JSON.parse(sent[1]?.body ?? ""), { type: "upload" });
  });

  test("a refused root folder, shared path or source is a CloudApiError carrying the code", async () => {
    const refusals: Array<[number, string, (api: CloudApi) => Promise<void>]> =
      [
        [
          400,
          "cloud.errors.settings.invalid_root_path",
          (api) => api.setServiceRootPath("svc/3", "../web"),
        ],
        [
          400,
          "cloud.errors.settings.invalid_shared_paths",
          (api) => api.setServiceSharedPaths("svc/3", ["/packages"]),
        ],
        [
          409,
          "cloud.errors.settings.not_a_repository_source",
          (api) => api.setServiceSharedPaths("svc/3", ["packages/ui"]),
        ],
        [
          400,
          "cloud.errors.settings.invalid_source",
          (api) =>
            api.setServiceSource("svc/3", {
              type: "repository",
              repository: "not a repository",
            }),
        ],
      ];

    for (const [status, code, call] of refusals) {
      const { send } = recorder(
        () =>
          new Response(JSON.stringify(code), {
            status,
            headers: { "content-type": "application/json" },
          }),
      );

      await assert.rejects(
        call(new CloudApi({ token: "t", fetch: send })),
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

describe("a variable that follows a published value", () => {
  const database = { serviceId: "svc-db", publishedKey: "MONGO_URL" };

  test("names the variable, the publisher and its key in one POST, and accepts an answer with no body", async () => {
    const { sent, send } = recorder(() => new Response(null, { status: 200 }));
    const api = new CloudApi({ token: "t", fetch: send });

    assert.equal(
      await api.followPublishedValue("svc/3", "MONGODB_URL", database),
      undefined,
    );

    assert.equal(sent[0]?.method, "POST");
    assert.equal(sent[0]?.url, `${SERVICE}/variables/references`);
    assert.deepEqual(JSON.parse(sent[0]?.body ?? ""), {
      key: "MONGODB_URL",
      serviceId: "svc-db",
      publishedKey: "MONGO_URL",
    });
  });

  test("a name the service already holds is a CloudApiError carrying the code", async () => {
    const { send } = recorder(
      () =>
        new Response(JSON.stringify("cloud.errors.settings.duplicate_key"), {
          status: 409,
          headers: { "content-type": "application/json" },
        }),
    );
    const api = new CloudApi({ token: "t", fetch: send });

    await assert.rejects(
      api.followPublishedValue("svc/3", "MONGODB_URL", database),
      (error) => {
        assert.ok(error instanceof CloudApiError);
        assert.equal(error.code, "cloud.errors.settings.duplicate_key");
        return true;
      },
    );
  });
});

describe("a service volume", () => {
  const VOLUME = { name: "data", mountPath: "/data", sizeGb: 5 };

  test("is posted to the encoded service's volumes path with its name, mount path and size", async () => {
    const { sent, send } = recorder(() => new Response(null, { status: 200 }));
    const api = new CloudApi({ token: "t-1", fetch: send });

    assert.equal(await api.attachServiceVolume("svc/3", VOLUME), undefined);

    assert.deepEqual(
      sent.map((request) => `${request.method} ${request.url} ${request.body}`),
      [
        `POST ${SERVICE}/volumes {"name":"data","mountPath":"/data","sizeGb":5}`,
      ],
    );
    assert.equal(sent[0]?.authorization, "Bearer t-1");
  });

  test("a refusal is a CloudApiError carrying its status and code", async () => {
    for (const [status, code] of [
      [400, "cloud.errors.settings.invalid_volume"],
      [409, "cloud.errors.settings.volume_already_attached"],
      [409, "cloud.errors.limits.volumes_per_workspace"],
    ] as const) {
      const { send } = recorder(
        () =>
          new Response(JSON.stringify(code), {
            status,
            headers: { "content-type": "application/json" },
          }),
      );
      const api = new CloudApi({ token: "t", fetch: send });

      await assert.rejects(
        api.attachServiceVolume("svc/3", VOLUME),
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
