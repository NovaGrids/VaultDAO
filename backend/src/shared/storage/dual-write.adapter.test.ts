import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryStorageAdapter } from "./storage.adapter.js";
import {
  DualWriteStorageAdapter,
  backfillStorage,
  canonicalJson,
  rowHash,
  sampleIds,
} from "./dual-write.adapter.js";

interface Rec {
  id: string;
  v: unknown;
}

class FailingAdapter extends InMemoryStorageAdapter<Rec> {
  failSaves = true;
  async save(r: Rec): Promise<void> {
    if (this.failSaves) throw new Error("secondary down");
    return super.save(r);
  }
  async saveMany(r: Rec[]): Promise<void> {
    if (this.failSaves) throw new Error("secondary down");
    return super.saveMany(r);
  }
}

test("canonicalJson / rowHash", async (t) => {
  await t.test("key order does not change the output or hash, at any depth", () => {
    const a = { id: "1", z: 1, a: { y: [1, { q: 1, b: 2 }], x: null } };
    const b = { a: { x: null, y: [1, { b: 2, q: 1 }] }, z: 1, id: "1" };
    assert.equal(canonicalJson(a), canonicalJson(b));
    assert.equal(rowHash(a), rowHash(b));
  });
  await t.test("undefined object keys are dropped; undefined array items become null", () => {
    assert.equal(canonicalJson({ a: 1, b: undefined }), '{"a":1}');
    assert.equal(canonicalJson([undefined, 1]), "[null,1]");
  });
  await t.test("different content gives a different hash; null/undefined give null", () => {
    assert.notEqual(rowHash({ id: "1", v: 1 }), rowHash({ id: "1", v: 2 }));
    assert.equal(rowHash(null), null);
    assert.equal(rowHash(undefined), null);
    assert.match(rowHash({ id: "1" })!, /^[0-9a-f]{64}$/);
  });
});

test("sampleIds", () => {
  const ids = ["a", "b", "c", "d"];
  const s = sampleIds(ids, 3);
  assert.equal(s.length, 3);
  assert.equal(new Set(s).size, 3);
  assert.ok(s.every((x) => ids.includes(x)));
  assert.equal(sampleIds(ids, 99).length, 4);
  assert.deepEqual(sampleIds(ids, 0), []);
  assert.deepEqual(sampleIds(ids, -5), []);
  assert.deepEqual(ids, ["a", "b", "c", "d"], "input not mutated");
});

test("DualWriteStorageAdapter", async (t) => {
  await t.test("writes reach both stores; delete and clear mirror too", async () => {
    const p = new InMemoryStorageAdapter<Rec>();
    const s = new InMemoryStorageAdapter<Rec>();
    const d = new DualWriteStorageAdapter(p, s, { table: "t" });
    await d.save({ id: "1", v: 1 });
    await d.saveMany([{ id: "2", v: 2 }, { id: "3", v: 3 }]);
    await d.flush();
    assert.equal(await p.count(), 3);
    assert.equal(await s.count(), 3);
    await d.delete("1");
    await d.flush();
    assert.equal(await s.exists("1"), false);
    await d.clear();
    await d.flush();
    assert.equal(await p.count(), 0);
    assert.equal(await s.count(), 0);
    assert.equal(d.getStats().secondaryWrites, 4);
  });

  await t.test("reads come from primary by default and from secondary after setReadSource", async () => {
    const p = new InMemoryStorageAdapter<Rec>();
    const s = new InMemoryStorageAdapter<Rec>();
    await p.save({ id: "p", v: 1 });
    await s.save({ id: "s", v: 1 });
    const d = new DualWriteStorageAdapter(p, s, { table: "t" });
    assert.equal(d.getReadSource(), "primary");
    assert.equal(await d.exists("p"), true);
    d.setReadSource("secondary");
    assert.equal(await d.exists("s"), true);
    assert.equal(await d.exists("p"), false);
  });

  await t.test("isEnabled=false skips the secondary", async () => {
    const p = new InMemoryStorageAdapter<Rec>();
    const s = new InMemoryStorageAdapter<Rec>();
    const d = new DualWriteStorageAdapter(p, s, { table: "t", isEnabled: () => false });
    await d.save({ id: "1", v: 1 });
    await d.flush();
    assert.equal(await p.count(), 1);
    assert.equal(await s.count(), 0);
  });

  await t.test("non-strict: a secondary failure is counted and NOT thrown (primary stays authoritative)", async () => {
    const p = new InMemoryStorageAdapter<Rec>();
    const s = new FailingAdapter();
    const d = new DualWriteStorageAdapter(p, s, { table: "t" });
    await d.save({ id: "1", v: 1 });
    await d.flush();
    assert.equal(await p.exists("1"), true);
    assert.equal(d.getStats().secondaryFailures, 1);
    assert.equal(d.getStats().secondaryWrites, 0);
  });

  await t.test("strict: a secondary failure rejects the call, and later writes still work", async () => {
    const p = new InMemoryStorageAdapter<Rec>();
    const s = new FailingAdapter();
    const d = new DualWriteStorageAdapter(p, s, { table: "t", strict: true });
    await assert.rejects(() => d.save({ id: "1", v: 1 }), /secondary down/);
    assert.equal(await p.exists("1"), true);
    s.failSaves = false;
    await d.save({ id: "2", v: 2 });
    assert.equal(await s.exists("2"), true);
    assert.equal(d.getStats().secondaryFailures, 1);
  });

  await t.test("a primary failure rejects and never reaches the secondary", async () => {
    const p = new FailingAdapter();
    const s = new InMemoryStorageAdapter<Rec>();
    const d = new DualWriteStorageAdapter<Rec>(p, s, { table: "t" });
    await assert.rejects(() => d.save({ id: "1", v: 1 }), /secondary down/);
    assert.equal(await s.count(), 0);
  });

  await t.test("verifyOnWriteRate=1 detects a diverging secondary and calls onMismatch", async () => {
    const p = new InMemoryStorageAdapter<Rec>();
    const s = new InMemoryStorageAdapter<Rec>();
    // secondary mangles every saved value
    s.save = async (r: Rec) => InMemoryStorageAdapter.prototype.save.call(s, { ...r, v: "other" });
    const seen: string[] = [];
    const d = new DualWriteStorageAdapter(p, s, {
      table: "t",
      verifyOnWriteRate: 1,
      onMismatch: (_tbl, m) => seen.push(m.id),
    });
    await d.save({ id: "1", v: 1 });
    await d.flush();
    assert.deepEqual(seen, ["1"]);
    assert.equal(d.getStats().mismatchesOnWrite, 1);
    assert.equal(d.getStats().verifiedOnWrite, 1);
  });

  await t.test("verifySample reports mismatches and missing rows", async () => {
    const p = new InMemoryStorageAdapter<Rec>();
    const s = new InMemoryStorageAdapter<Rec>();
    await p.saveMany([{ id: "1", v: 1 }, { id: "2", v: 2 }]);
    await s.save({ id: "1", v: 1 });
    const d = new DualWriteStorageAdapter(p, s, { table: "tbl" });
    const r = await d.verifySample(10);
    assert.equal(r.table, "tbl");
    assert.equal(r.checked, 2);
    assert.equal(r.matched, 1);
    assert.equal(r.mismatches[0]?.id, "2");
    assert.equal(r.mismatches[0]?.secondaryHash, null);
  });
});

test("backfillStorage", async (t) => {
  await t.test("copies all rows in batches and verifies clean", async () => {
    const src = new InMemoryStorageAdapter<Rec>();
    const dst = new InMemoryStorageAdapter<Rec>();
    await src.saveMany(Array.from({ length: 5 }, (_, i) => ({ id: `r${i}`, v: { b: i, a: i } })));
    const r = await backfillStorage("t", src, dst, { batchSize: 2 });
    assert.equal(r.copied, 5);
    assert.equal(await dst.count(), 5);
    assert.equal(r.verification.checked, 5);
    assert.deepEqual(r.verification.mismatches, []);
  });

  await t.test("is idempotent: a second run leaves the same rows", async () => {
    const src = new InMemoryStorageAdapter<Rec>();
    const dst = new InMemoryStorageAdapter<Rec>();
    await src.saveMany([{ id: "a", v: 1 }, { id: "b", v: 2 }]);
    await backfillStorage("t", src, dst);
    const again = await backfillStorage("t", src, dst);
    assert.equal(await dst.count(), 2);
    assert.equal(again.verification.mismatches.length, 0);
  });

  await t.test("is resumable: a partial copy is completed and stale rows are repaired", async () => {
    const src = new InMemoryStorageAdapter<Rec>();
    const dst = new InMemoryStorageAdapter<Rec>();
    await src.saveMany([{ id: "a", v: 1 }, { id: "b", v: 2 }, { id: "c", v: 3 }]);
    await dst.save({ id: "a", v: 1 });
    await dst.save({ id: "b", v: "stale" });
    const r = await backfillStorage("t", src, dst, { batchSize: 1 });
    assert.equal(await dst.count(), 3);
    assert.deepEqual(await dst.getById("b"), { id: "b", v: 2 });
    assert.equal(r.verification.mismatches.length, 0);
  });

  await t.test("an empty source copies nothing", async () => {
    const r = await backfillStorage("t", new InMemoryStorageAdapter<Rec>(), new InMemoryStorageAdapter<Rec>());
    assert.equal(r.copied, 0);
    assert.equal(r.verification.checked, 0);
  });

  await t.test("a target failure mid-copy rejects (no silent swallow)", async () => {
    const src = new InMemoryStorageAdapter<Rec>();
    await src.save({ id: "a", v: 1 });
    await assert.rejects(() => backfillStorage("t", src, new FailingAdapter()), /secondary down/);
  });
});
