import assert from "node:assert/strict";
import test from "node:test";
import { getTransactionsController } from "./transactions.controller.js";
import type { TransactionsService } from "./transactions.service.js";
import type { CacheAdapter } from "../../shared/cache/cache.adapter.js";

function makeService() {
  const calls: any[] = [];
  const service = {
    async getTransactions(params: any) {
      calls.push(params);
      return { data: [], nextCursor: null, hasMore: false };
    },
  } as unknown as TransactionsService;
  return { service, calls };
}

function makeCache() {
  const store = new Map<string, unknown>();
  const keys: string[] = [];
  const cache = {
    get(key: string) {
      return store.has(key) ? store.get(key) : null;
    },
    set(key: string, value: unknown) {
      keys.push(key);
      store.set(key, value);
    },
    deleteByPrefix() {},
  } as unknown as CacheAdapter<unknown>;
  return { cache, keys };
}

function makeRes() {
  const state: { status: number; body: any; headers: Record<string, string> } = {
    status: 200,
    body: undefined,
    headers: {},
  };
  const res: any = {
    status(code: number) {
      state.status = code;
      return res;
    },
    json(body: unknown) {
      state.body = body;
      return res;
    },
    set(name: string, value: string) {
      state.headers[name] = value;
      return res;
    },
    setHeader(name: string, value: string) {
      state.headers[name] = value;
      return res;
    },
  };
  return { res, state };
}

async function call(query: Record<string, string>, cache?: CacheAdapter<unknown>) {
  const { service, calls } = makeService();
  const handler = getTransactionsController(service, "contract-1", cache);
  const { res, state } = makeRes();
  await handler({ query } as any, res, (() => {}) as any);
  return { state, calls };
}

test("amount filter without token → 400", async () => {
  for (const query of [{ minAmount: "10" }, { maxAmount: "10" }, { minAmount: "1", maxAmount: "2" }]) {
    const { state, calls } = await call(query);
    assert.equal(state.status, 400, JSON.stringify(query));
    assert.equal(state.body.success, false);
    assert.match(state.body.error.message, /token is required/);
    assert.equal(calls.length, 0);
  }
});

test("non-integer and negative amounts → 400", async () => {
  const bad = ["1.5", "-1", "-0", "abc", "1e3", " 10", "0x10", "+5"];
  for (const param of ["minAmount", "maxAmount"]) {
    for (const value of bad) {
      const { state, calls } = await call({ token: "CTOKEN", [param]: value });
      assert.equal(state.status, 400, `${param}=${value}`);
      assert.match(state.body.error.message, new RegExp(`Invalid ${param}`));
      assert.equal(calls.length, 0);
    }
  }
});

test("valid smallest-unit integer amounts are passed through to the service", async () => {
  const { state, calls } = await call({
    token: "CTOKEN",
    minAmount: "0",
    maxAmount: "100000000000000000000000",
  });
  assert.equal(state.status, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].token, "CTOKEN");
  assert.equal(calls[0].minAmount, "0");
  assert.equal(calls[0].maxAmount, "100000000000000000000000");
});

test("empty amount params are treated as absent", async () => {
  const { state, calls } = await call({ minAmount: "", maxAmount: "" });
  assert.equal(state.status, 200);
  assert.equal(calls[0].minAmount, undefined);
  assert.equal(calls[0].maxAmount, undefined);
});

test("minAmount greater than maxAmount → 400", async () => {
  const { state, calls } = await call({ token: "CTOKEN", minAmount: "100", maxAmount: "99" });
  assert.equal(state.status, 400);
  assert.match(state.body.error.message, /minAmount must be less than or equal to maxAmount/);
  assert.equal(calls.length, 0);
});

test("minAmount compared numerically, not lexicographically, and equal bounds allowed", async () => {
  // "9" > "10" lexicographically but not numerically
  let r = await call({ token: "CTOKEN", minAmount: "9", maxAmount: "10" });
  assert.equal(r.state.status, 200);
  r = await call({ token: "CTOKEN", minAmount: "42", maxAmount: "42" });
  assert.equal(r.state.status, 200);
  assert.equal(r.calls.length, 1);
});

test("cache key changes when amount/token filters change", async () => {
  const { cache, keys } = makeCache();
  const variants: Record<string, string>[] = [
    {},
    { token: "CTOKEN" },
    { token: "CTOKEN2" },
    { token: "CTOKEN", minAmount: "1" },
    { token: "CTOKEN", minAmount: "2" },
    { token: "CTOKEN", maxAmount: "1" },
    { token: "CTOKEN", minAmount: "1", maxAmount: "5" },
  ];
  for (const query of variants) {
    const { state } = await call(query, cache);
    assert.equal(state.status, 200);
    assert.equal(state.headers["X-Cache"], "MISS", JSON.stringify(query));
  }
  assert.equal(keys.length, variants.length);
  assert.equal(new Set(keys).size, variants.length);

  // Same filters again → cache hit, no new key
  const { state, calls } = await call({ token: "CTOKEN", minAmount: "1", maxAmount: "5" }, cache);
  assert.equal(state.headers["X-Cache"], "HIT");
  assert.equal(calls.length, 0);
  assert.equal(keys.length, variants.length);
});
