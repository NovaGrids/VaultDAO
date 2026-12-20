import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import { WebSocket } from "ws";
import { loadEnv } from "../../config/env.js";
import { RealtimeServer } from "./realtime-server.js";
import type { RealtimeServerOptions } from "./types.js";

/** Resolves to the close code, or "hello" if the connection was accepted. */
async function connect(
  t: TestContext,
  options: RealtimeServerOptions,
  token?: string,
): Promise<number | string> {
  const http = createServer();
  const realtime = new RealtimeServer(options);
  realtime.start(http);
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const { port } = http.address() as AddressInfo;
  const query = token === undefined ? "" : `?token=${encodeURIComponent(token)}`;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/${query}`);
  t.after(() => {
    ws.terminate();
    realtime.stop();
    http.close();
  });
  return new Promise((resolve, reject) => {
    ws.on("message", (data) => resolve(JSON.parse(data.toString()).type));
    ws.on("close", (code) => resolve(code));
    ws.on("error", reject);
  });
}

function setEnv(t: TestContext, key: string, value: string | undefined): void {
  const original = process.env[key];
  const apply = (v: string | undefined) => {
    if (v === undefined) delete process.env[key];
    else process.env[key] = v;
  };
  apply(value);
  t.after(() => apply(original));
}

test("only VAULT_API_KEY set: wrong or missing token is rejected", async (t) => {
  setEnv(t, "API_KEY", undefined);
  setEnv(t, "VAULT_API_KEY", "vault-secret");
  const { apiKey, nodeEnv } = loadEnv();
  assert.equal(apiKey, "vault-secret");

  assert.equal(await connect(t, { apiKey, nodeEnv }, "wrong"), 4401);
  assert.equal(await connect(t, { apiKey, nodeEnv }), 4401);
  assert.equal(await connect(t, { apiKey, nodeEnv }, "vault-secret"), "hello");
});

test("production with no key: connections are rejected", async (t) => {
  assert.equal(await connect(t, { nodeEnv: "production" }), 4401);
  assert.equal(await connect(t, { nodeEnv: "production" }, "anything"), 4401);
});

test("development with no key: connections are allowed", async (t) => {
  assert.equal(await connect(t, { nodeEnv: "development" }), "hello");
});
