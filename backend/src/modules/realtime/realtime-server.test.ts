import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import { WebSocket } from "ws";
import { RealtimeServer } from "./realtime-server.js";
import type { RealtimeServerOptions } from "./types.js";

interface Client {
  ws: WebSocket;
  realtime: RealtimeServer;
  next: () => Promise<any>;
}

async function setup(t: TestContext, options: RealtimeServerOptions = {}): Promise<Client> {
  const http = createServer();
  const realtime = new RealtimeServer({ nodeEnv: "test", ...options });
  realtime.start(http);
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const { port } = http.address() as AddressInfo;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
  const queue: any[] = [];
  const waiters: ((m: any) => void)[] = [];
  ws.on("message", (data) => {
    const msg = JSON.parse(data.toString());
    const w = waiters.shift();
    if (w) w(msg);
    else queue.push(msg);
  });
  t.after(() => {
    ws.terminate();
    realtime.stop();
    http.close();
  });
  const next = () =>
    queue.length ? Promise.resolve(queue.shift()) : new Promise((r) => waiters.push(r));
  const hello = await next();
  assert.equal(hello.type, "hello");
  return { ws, realtime, next };
}

test("malformed JSON gets an error frame and the connection survives", async (t) => {
  const { ws, realtime, next } = await setup(t);
  ws.send("{not json");
  const err = await next();
  assert.equal(err.type, "error");
  assert.equal(err.payload.code, "INVALID_JSON");
  assert.equal(realtime.getConnectionCount(), 1);

  ws.send(JSON.stringify({ type: "subscribe", topic: "proposal:1" }));
  const sub = await next();
  assert.equal(sub.type, "subscribed");
});

test("subscription limit is enforced per client", async (t) => {
  const { ws, next } = await setup(t, { maxSubscriptionsPerClient: 2 });
  for (const id of [1, 2]) {
    ws.send(JSON.stringify({ type: "subscribe", topic: `proposal:${id}` }));
    assert.equal((await next()).type, "subscribed");
  }
  ws.send(JSON.stringify({ type: "subscribe", topic: "proposal:3" }));
  const err = await next();
  assert.equal(err.type, "error");
  assert.equal(err.payload.code, "SUBSCRIPTION_LIMIT_REACHED");
  assert.equal(err.payload.limit, 2);
});

test("stale connections are terminated after missed pongs", async (t) => {
  const { ws, realtime } = await setup(t);
  assert.equal(realtime.getConnectionCount(), 1);

  const internals = realtime as unknown as {
    connections: Map<string, { lastPong: number }>;
    runHeartbeat: () => void;
  };

  // A fresh connection gets pinged, not terminated.
  internals.runHeartbeat();
  assert.equal(realtime.getConnectionCount(), 1);

  // Simulate missed pongs past the deadline.
  for (const conn of internals.connections.values()) conn.lastPong = 0;
  const closed = once(ws, "close");
  internals.runHeartbeat();
  assert.equal(realtime.getConnectionCount(), 0);
  await closed;
});
