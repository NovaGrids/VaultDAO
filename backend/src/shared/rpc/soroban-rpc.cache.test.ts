import assert from "node:assert/strict";
import test from "node:test";
import type { TaggedCacheAdapter } from "../cache/cache.adapter.js";
import { InMemoryCacheAdapter } from "../cache/cache.adapter.js";
import { SorobanRpcCache } from "./soroban-rpc.cache.js";
import type { SorobanRpcClient } from "./soroban-rpc.client.js";

const LEDGER_TTL_MS = 5_000;
const EVENTS_TTL_MS = 30_000;

function setup() {
  const calls = { ledger: 0, events: [] as unknown[] };
  const state = { fail: false };
  const client = {
    getLatestLedger: async () => {
      calls.ledger++;
      if (state.fail) throw new Error("rpc down");
      return 100 + calls.ledger;
    },
    getEventsPage: async (params: unknown) => {
      calls.events.push(params);
      if (state.fail) throw new Error("rpc down");
      return { params, call: calls.events.length };
    },
  } as unknown as SorobanRpcClient;
  const store = new InMemoryCacheAdapter<unknown>();
  const cache = new SorobanRpcCache(
    client,
    store as unknown as TaggedCacheAdapter<unknown>,
  );
  return { cache, calls, state, store };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test("latest ledger is cached until its TTL expires", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const { cache, calls } = setup();

  assert.equal(await cache.getLatestLedger(), 101);
  t.mock.timers.tick(LEDGER_TTL_MS - 1);
  assert.equal(await cache.getLatestLedger(), 101);
  assert.equal(calls.ledger, 1);

  t.mock.timers.tick(2);
  assert.equal(await cache.getLatestLedger(), 102);
  assert.equal(calls.ledger, 2);
});

test("events page is cached until its TTL expires", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const { cache, calls } = setup();
  const params = { startLedger: 1 };

  const first = await cache.getEventsPage(params);
  t.mock.timers.tick(EVENTS_TTL_MS - 1);
  assert.deepEqual(await cache.getEventsPage(params), first);
  assert.equal(calls.events.length, 1);

  t.mock.timers.tick(2);
  assert.notDeepEqual(await cache.getEventsPage(params), first);
  assert.equal(calls.events.length, 2);
});

test("different params do not share entries", async () => {
  const { cache, calls } = setup();
  const variants = [
    { startLedger: 1 },
    { startLedger: "1" },
    { startLedger: 2 },
    { startLedger: 1, cursor: "a" },
  ];

  // Second pass must be served from cache, each with its own response.
  for (let pass = 0; pass < 2; pass++) {
    for (const params of variants) {
      const res = (await cache.getEventsPage(params)) as { params: unknown };
      assert.deepEqual(res.params, params);
    }
  }
  assert.equal(calls.events.length, variants.length);
});

test("errors are not cached", async () => {
  const { cache, calls, state, store } = setup();
  state.fail = true;
  await assert.rejects(cache.getLatestLedger(), /rpc down/);
  await assert.rejects(cache.getEventsPage({ startLedger: 1 }), /rpc down/);
  assert.equal(store.stats().size, 0);

  state.fail = false;
  assert.equal(await cache.getLatestLedger(), 102);
  await cache.getEventsPage({ startLedger: 1 });
  assert.equal(calls.events.length, 2);
});

test("failed background revalidation keeps the stale value and is retried", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const { cache, calls, state } = setup();
  assert.equal(await cache.getLatestLedger(), 101);

  // At exactly the TTL the adapter still holds the entry but it is stale.
  t.mock.timers.tick(LEDGER_TTL_MS);
  state.fail = true;
  assert.equal(await cache.getLatestLedger(), 101);
  await flush(); // an unhandled rejection here would fail the test
  assert.equal(calls.ledger, 2);

  state.fail = false;
  assert.equal(await cache.getLatestLedger(), 101);
  await flush();
  assert.equal(await cache.getLatestLedger(), 103);
});
