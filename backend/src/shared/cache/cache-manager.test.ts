import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { CacheManager, CacheTags, type CacheInvalidationPayload } from "./cache-manager.js";
import { LRUCacheManager } from "./lru-cache.manager.js";
import type { TaggedCacheAdapter } from "./cache.adapter.js";

function throwingAdapter(): TaggedCacheAdapter {
  const fail = () => {
    throw new Error("adapter down");
  };
  const base = new LRUCacheManager();
  return Object.assign(Object.create(base), {
    getOrSet: async () => fail(),
    invalidateByTag: fail,
    invalidatePattern: fail,
  }) as TaggedCacheAdapter;
}

describe("CacheTags", () => {
  test("produce stable keys", () => {
    assert.equal(CacheTags.contractSnapshots(), "contract-snapshots");
    assert.equal(CacheTags.contractSnapshots("C1"), "contract-snapshots:C1");
    assert.equal(CacheTags.contractSnapshotsTag, "contract-snapshots");
    assert.equal(CacheTags.proposal(7), "proposal-7");
    assert.equal(CacheTags.proposal("7"), CacheTags.proposal(7));
    assert.equal(CacheTags.role("GABC"), "role-GABC");
    assert.equal(CacheTags.contractProposals("C1"), "contract:C1:proposals");
    assert.equal(CacheTags.config("C1"), "config:C1");
    assert.equal(CacheTags.signers("C1"), "signers:C1");
  });
});

describe("CacheManager", () => {
  test("invalidateByTag removes every key with the tag and emits an event", () => {
    const manager = new CacheManager();
    const events: CacheInvalidationPayload[] = [];
    manager.on("cache_invalidated", (p) => events.push(p));

    const tag = CacheTags.proposal(1);
    manager.set("a", 1, undefined, [tag]);
    manager.set("b", 2, undefined, [tag, CacheTags.contractSnapshotsTag]);
    manager.set("c", 3, undefined, [CacheTags.proposal(2)]);

    assert.equal(manager.invalidateByTag(tag, "test"), 2);
    assert.equal(manager.get("a"), null);
    assert.equal(manager.get("b"), null);
    assert.equal(manager.get("c"), 3);
    assert.equal(events.length, 1);
    assert.equal(events[0]!.tag, tag);
    assert.equal(events[0]!.source, "test");
    assert.equal(events[0]!.deletedCount, 2);
    manager.destroy();
  });

  test("invalidateProposal clears the proposal and snapshot tags", () => {
    const manager = new CacheManager();
    manager.set("p", 1, undefined, [CacheTags.proposal(5)]);
    manager.set("s", 2, undefined, [CacheTags.contractSnapshotsTag]);
    manager.set("r", 3, undefined, [CacheTags.role("G1")]);
    assert.equal(manager.invalidateProposal(5), 2);
    assert.equal(manager.get("r"), 3);
    manager.destroy();
  });

  test("getOrSet falls back to the in-memory cache when the adapter throws", async () => {
    const manager = new CacheManager(throwingAdapter());
    let calls = 0;
    const fetch = async () => {
      calls++;
      return "value";
    };
    assert.equal(await manager.getOrSet("k", 1000, fetch), "value");
    assert.equal(await manager.getOrSet("k", 1000, fetch), "value");
    assert.equal(calls, 1);
    assert.equal(manager.stats().fallback.size, 1);
    manager.destroy();
  });

  test("invalidation does not throw when the adapter throws", () => {
    const manager = new CacheManager(throwingAdapter());
    const events: CacheInvalidationPayload[] = [];
    manager.on("cache_invalidated", (p) => events.push(p));
    assert.equal(manager.invalidateByTag("proposal-1"), 0);
    assert.equal(manager.invalidatePattern("proposal-*"), 0);
    assert.equal(events.length, 2);
    manager.destroy();
  });
});
