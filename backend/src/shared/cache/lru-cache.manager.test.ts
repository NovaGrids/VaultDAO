import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { LRUCacheManager } from "./lru-cache.manager.js";

describe("LRUCacheManager", () => {
  test("evicts the least recently written key when full", () => {
    const cache = new LRUCacheManager<number>({ maxSize: 2 });
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("c", 3);
    assert.equal(cache.get("a"), null);
    assert.equal(cache.get("b"), 2);
    assert.equal(cache.get("c"), 3);
  });

  test("a read refreshes recency so the other key is evicted", () => {
    const cache = new LRUCacheManager<number>({ maxSize: 2 });
    cache.set("a", 1);
    cache.set("b", 2);
    assert.equal(cache.get("a"), 1);
    cache.set("c", 3);
    assert.equal(cache.get("b"), null);
    assert.equal(cache.get("a"), 1);
    assert.equal(cache.get("c"), 3);
  });

  test("rewriting a key refreshes recency", () => {
    const cache = new LRUCacheManager<number>({ maxSize: 2 });
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("a", 10);
    cache.set("c", 3);
    assert.equal(cache.get("b"), null);
    assert.equal(cache.get("a"), 10);
    assert.equal(cache.stats().size, 2);
  });

  test("invalidateByTag removes only tagged keys", () => {
    const cache = new LRUCacheManager<string>();
    cache.set("p1", "x", undefined, ["proposal-1"]);
    cache.set("p2", "y", undefined, ["proposal-1", "shared"]);
    cache.set("p3", "z", undefined, ["proposal-2"]);
    cache.set("untagged", "u");

    assert.equal(cache.invalidateByTag("proposal-1"), 2);
    assert.equal(cache.get("p1"), null);
    assert.equal(cache.get("p2"), null);
    assert.equal(cache.get("p3"), "z");
    assert.equal(cache.get("untagged"), "u");
    assert.equal(cache.invalidateByTag("shared"), 0);
    assert.equal(cache.invalidateByTag("missing"), 0);
  });

  test("values over 1MB throw and are not stored", () => {
    const cache = new LRUCacheManager<string>();
    const big = "x".repeat(1024 * 1024);
    assert.throws(() => cache.set("big", big), /exceeds 1MB/);
    assert.equal(cache.get("big"), null);
    cache.set("ok", "x".repeat(1024 * 1024 - 2));
    assert.ok(cache.get("ok"));
  });

  test("entries expire after their TTL", (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: 1_000 });
    const cache = new LRUCacheManager<number>({ defaultTtlMs: 100 });
    cache.set("default", 1);
    cache.set("custom", 2, 500);
    cache.set("forever", 3, 0);

    t.mock.timers.tick(101);
    assert.equal(cache.get("default"), null);
    assert.equal(cache.get("custom"), 2);

    t.mock.timers.tick(500);
    assert.equal(cache.get("custom"), null);
    assert.equal(cache.get("forever"), 3);
  });
});
