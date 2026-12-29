import assert from "node:assert/strict";
import { createServer, type RequestListener } from "node:http";
import { after, describe, test } from "node:test";
import { revokeSavedToken } from "../src/api.js";
import { serverPort } from "./server.js";

const WAIT_MS = 200;
const ANSWER_DELAY_MS = 50;
const LATE_ANSWER_MS = 2000;
const servers: ReturnType<typeof createServer>[] = [];

after(() => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
});

async function apiAnswering(listener: RequestListener): Promise<string> {
  const server = createServer(listener);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${serverPort(server)}`;
}

function session(apiUrl: string) {
  return {
    apiUrl,
    consoleUrl: "https://console.example.test",
    token: "fake-token-for-tests",
    workspace: "workspace-1",
  };
}

describe("logout: revoking the saved token", () => {
  test(
    "gives up on an API that answers only after the wait",
    {
      timeout: 5000,
    },
    async () => {
      const apiUrl = await apiAnswering((_request, response) => {
        setTimeout(() => response.writeHead(200).end(), LATE_ANSWER_MS).unref();
      });
      assert.equal(await revokeSavedToken(session(apiUrl), WAIT_MS), false);
    },
  );

  test("still confirms a revocation the API answers within the wait", async () => {
    const apiUrl = await apiAnswering((_request, response) => {
      setTimeout(() => response.writeHead(200).end(), ANSWER_DELAY_MS);
    });
    assert.equal(await revokeSavedToken(session(apiUrl), WAIT_MS), true);
  });
});
