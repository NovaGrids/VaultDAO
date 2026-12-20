import assert from "node:assert/strict";
import { test, describe } from "node:test";

import { RedisCacheAdapter, type RedisClient } from "./redis-adapter.js";

interface MockRedis extends RedisClient {
  store: Map<string, string>;
  sets: Map<string, Set<string>>;
  setCalls: unknown[][];
  failing: boolean;
}

function makeRedis(opts: { pingFails?: boolean } = {}): MockRedis {
  const store = new Map<string, string>();
  const sets = new Map<string, Set<string>>();
  const m: MockRedis = {
    store,
    sets,
    setCalls: [],
    failing: false,
    async get(key) {
      if (m.failing) throw new Error("ECONNREFUSED");
      return store.get(key) ?? null;
    },
    async set(...args: unknown[]) {
      if (m.failing) throw new Error("ECONNREFUSED");
      m.setCalls.push(args);
      store.set(args[0] as string, args[1] as string);
      return "OK";
    },
    async del(...keys: string[]) {
      if (m.failing) throw new Error("ECONNREFUSED");
      let n = 0;
      for (const k of keys) {
        if (store.delete(k)) n++;
        if (sets.delete(k)) n++;
      }
      return n;
    },
    async keys(pattern: string) {
      if (m.failing) throw new Error("ECONNREFUSED");
      const prefix = pattern.replace(/\*$/, "");
      return [...store.keys()].filter((k) => k.startsWith(prefix));
    },
    async sadd(key: string, ...members: string[]) {
      if (m.failing) throw new Error("ECONNREFUSED");
      const s = sets.get(key) ?? new Set<string>();
      members.forEach((x) => s.add(x));
      sets.set(key, s);
      return members.length;
    },
    async smembers(key: string) {
      if (m.failing) throw new Error("ECONNREFUSED");
      return [...(sets.get(key) ?? [])];
    },
    async srem() {
      return 0;
    },
    async ping() {
      if (opts.pingFails || m.failing) throw new Error("ECONNREFUSED");
      return "PONG";
    },
  } as MockRedis;
  return m;
}

async function ready<T>(redis: MockRedis): Promise<RedisCacheAdapter<T>> {
  const adapter = new RedisCacheAdapter<T>(redis);
  await adapter.isAvailable(); // settles the constructor's async connection check
  return adapter;
}

describe("RedisCacheAdapter", () => {
  test("setAsync with TTL uses PX and getAsync returns the value", async () => {
    const redis = makeRedis();
    const cache = await ready<{ a: number }>(redis);
    await cache.setAsync("k", { a: 1 }, 5000);
    assert.equal(redis.setCalls.length, 1);
    assert.deepEqual([redis.setCalls[0]![0], redis.setCalls[0]![2], redis.setCalls[0]![3]], ["k", "PX", 5000]);
    assert.deepEqual(await cache.getAsync("k"), { a: 1 });
  });

  test("setAsync without TTL stores with no expiry mode", async () => {
    const redis = makeRedis();
    const cache = await ready<string>(redis);
    await cache.setAsync("k", "v");
    assert.equal(redis.setCalls[0]!.length, 2);
    assert.equal(JSON.parse(redis.store.get("k")!).expiresAt, null);
    assert.equal(await cache.getAsync("k"), "v");
  });

  test("an entry past expiresAt is deleted and treated as a miss", async () => {
    const redis = makeRedis();
    const cache = await ready<string>(redis);
    redis.store.set("old", JSON.stringify({ value: "x", tags: [], expiresAt: Date.now() - 1000 }));
    assert.equal(await cache.getAsync("old"), null);
    assert.equal(redis.store.has("old"), false);
    assert.equal(cache.stats().misses, 1);
  });

  test("complex values round-trip through JSON", async () => {
    const redis = makeRedis();
    const cache = await ready<unknown>(redis);
    const value = { list: [1, "two", { three: 3 }], nested: { ok: true, none: null }, s: "ünï" };
    await cache.setAsync("complex", value, 1000);
    assert.deepEqual(await cache.getAsync("complex"), value);
  });

  test("missing key is a miss; hits and misses are counted", async () => {
    const redis = makeRedis();
    const cache = await ready<string>(redis);
    assert.equal(await cache.getAsync("nope"), null);
    await cache.setAsync("k", "v");
    await cache.getAsync("k");
    const s = cache.stats();
    assert.equal(s.hits, 1);
    assert.equal(s.misses, 1);
    assert.equal(s.hitRatio, 0.5);
  });

  test("getOrSet calls fetchFn once and then serves from cache", async () => {
    const redis = makeRedis();
    const cache = await ready<string>(redis);
    let calls = 0;
    const fetchFn = async () => {
      calls++;
      return "fresh";
    };
    assert.equal(await cache.getOrSet("k", 1000, fetchFn), "fresh");
    assert.equal(await cache.getOrSet("k", 1000, fetchFn), "fresh");
    assert.equal(calls, 1);
  });

  test("tags register keys and invalidateByTag removes them", async () => {
    const redis = makeRedis();
    const cache = await ready<string>(redis);
    await cache.setAsync("a", "1", 1000, ["t"]);
    await cache.setAsync("b", "2", 1000, ["t"]);
    assert.deepEqual([...redis.sets.get("tag:t")!].sort(), ["a", "b"]);
    cache.invalidateByTag("t");
    await new Promise((r) => setImmediate(r));
    assert.equal(redis.store.has("a"), false);
    assert.equal(redis.store.has("b"), false);
  });

  test("sync accessors are inert", () => {
    const cache = new RedisCacheAdapter<string>(makeRedis());
    assert.equal(cache.get("k"), null);
    assert.equal(cache.has("k"), false);
    assert.equal(cache.countByPrefix("p"), 0);
  });
});

describe("RedisCacheAdapter connection failure", () => {
  test("ping failure marks the adapter unavailable; reads miss and writes are no-ops", async () => {
    const redis = makeRedis({ pingFails: true });
    const cache = new RedisCacheAdapter<string>(redis);
    assert.equal(await cache.isAvailable(), false);
    assert.equal(await cache.getAsync("k"), null);
    await assert.doesNotReject(cache.setAsync("k", "v", 1000));
    assert.equal(redis.setCalls.length, 0);
    assert.equal(cache.stats().misses, 1);
  });

  test("a failing get degrades to a miss instead of throwing", async () => {
    const redis = makeRedis();
    const cache = await ready<string>(redis);
    redis.failing = true;
    assert.equal(await cache.getAsync("k"), null);
    assert.equal(cache.stats().misses, 1);
  });

  test("a failing set does not throw", async () => {
    const redis = makeRedis();
    const cache = await ready<string>(redis);
    redis.failing = true;
    await assert.doesNotReject(cache.setAsync("k", "v", 1000, ["t"]));
  });

  test("corrupt JSON is a miss", async () => {
    const redis = makeRedis();
    const cache = await ready<string>(redis);
    redis.store.set("bad", "{not json");
    assert.equal(await cache.getAsync("bad"), null);
  });

  test("getOrSet falls back to fetchFn when Redis is down", async () => {
    const redis = makeRedis({ pingFails: true });
    const cache = new RedisCacheAdapter<string>(redis);
    await cache.isAvailable();
    assert.equal(await cache.getOrSet("k", 1000, async () => "live"), "live");
  });

  test("adapter recovers once Redis is reachable again", async () => {
    const redis = makeRedis({ pingFails: true });
    const cache = new RedisCacheAdapter<string>(redis);
    assert.equal(await cache.isAvailable(), false);
    redis.failing = false;
    (redis as { ping: () => Promise<string> }).ping = async () => "PONG";
    assert.equal(await cache.isAvailable(), true);
    await cache.setAsync("k", "v");
    assert.equal(await cache.getAsync("k"), "v");
  });

  test("invalidation errors are swallowed", async () => {
    const redis = makeRedis();
    const cache = await ready<string>(redis);
    redis.failing = true;
    assert.doesNotThrow(() => cache.invalidateByTag("t"));
    assert.doesNotThrow(() => cache.invalidatePattern("x*"));
    await new Promise((r) => setImmediate(r));
  });
});
