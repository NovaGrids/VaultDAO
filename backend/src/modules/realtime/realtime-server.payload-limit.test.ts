import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import { WebSocket } from "ws";
import { DEFAULT_MAX_PAYLOAD_BYTES, RealtimeServer } from "./realtime-server.js";
import type { RealtimeServerOptions } from "./types.js";

/** Opens an authorized connection and resolves once the hello envelope arrives. */
async function openConnection(
  t: TestContext,
  options: RealtimeServerOptions,
): Promise<{ ws: WebSocket; realtime: RealtimeServer }> {
  const http = createServer();
  const realtime = new RealtimeServer({ nodeEnv: "development", ...options });
  realtime.start(http);
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const { port } = http.address() as AddressInfo;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
  t.after(() => {
    ws.terminate();
    realtime.stop();
    http.close();
  });
  const [data] = await once(ws, "message");
  assert.equal(JSON.parse(String(data)).type, "hello");
  return { ws, realtime };
}

function waitForClose(ws: WebSocket): Promise<number> {
  return new Promise((resolve) => ws.once("close", (code) => resolve(code)));
}

test("oversized frame is rejected and the connection closed with 1009", async (t) => {
  const maxPayloadBytes = 1024;
  const { ws, realtime } = await openConnection(t, { maxPayloadBytes });
  assert.equal(realtime.getConnectionCount(), 1);

  const closed = waitForClose(ws);
  ws.send(
    JSON.stringify({ type: "subscribe", topic: "x".repeat(maxPayloadBytes * 2) }),
  );

  assert.equal(await closed, 1009);
  // Give the server a tick to process its side of the close.
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(realtime.getConnectionCount(), 0);
});

test("frame at the limit is accepted and the connection stays open", async (t) => {
  const maxPayloadBytes = 1024;
  const { ws } = await openConnection(t, { maxPayloadBytes });

  const msg = JSON.stringify({ type: "subscribe", topic: "proposal.1" });
  const padded = msg + " ".repeat(maxPayloadBytes - Buffer.byteLength(msg));
  assert.equal(Buffer.byteLength(padded), maxPayloadBytes);

  ws.send(padded);
  const [data] = await once(ws, "message");
  assert.equal(JSON.parse(String(data)).type, "subscribed");
  assert.equal(ws.readyState, WebSocket.OPEN);
});

test("default payload limit applies when none is configured", async (t) => {
  const { ws } = await openConnection(t, {});

  const closed = waitForClose(ws);
  ws.send("x".repeat(DEFAULT_MAX_PAYLOAD_BYTES + 1));

  assert.equal(await closed, 1009);
});
