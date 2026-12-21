import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { StorageAdapter } from "./storage.adapter.js";
import { SqliteStorageAdapter } from "./sqlite.storage.adapter.js";
import { PostgresStorageAdapter, pgTableName } from "./postgres/postgres.adapter.js";
import { FakeKvPgPool } from "./postgres/fake-kv-pg-pool.testutil.js";

interface Rec {
  id: string;
  name: string;
  n?: number;
}

interface Harness {
  adapter: StorageAdapter<Rec>;
  cleanup: () => void;
}

/** One shared contract, run against every adapter factory below. */
async function runContract(t: test.TestContext, make: () => Promise<Harness>) {
  await t.test("get returns null for a missing key; exists is false", async () => {
    const h = await make();
    try {
      assert.equal(await h.adapter.getById("nope"), null);
      assert.equal(await h.adapter.exists("nope"), false);
    } finally {
      h.cleanup();
    }
  });

  await t.test("set then get round-trips a record", async () => {
    const h = await make();
    try {
      await h.adapter.save({ id: "a", name: "Alice", n: 1 });
      assert.deepEqual(await h.adapter.getById("a"), { id: "a", name: "Alice", n: 1 });
      assert.equal(await h.adapter.exists("a"), true);
    } finally {
      h.cleanup();
    }
  });

  await t.test("overwrite replaces the record and keeps one row", async () => {
    const h = await make();
    try {
      await h.adapter.save({ id: "a", name: "Alice" });
      await h.adapter.save({ id: "a", name: "Alicia" });
      assert.equal((await h.adapter.getById("a"))?.name, "Alicia");
      assert.equal(await h.adapter.count(), 1);
    } finally {
      h.cleanup();
    }
  });

  await t.test("delete removes a record and is a no-op for a missing id", async () => {
    const h = await make();
    try {
      await h.adapter.save({ id: "a", name: "Alice" });
      await h.adapter.delete("a");
      await h.adapter.delete("never-existed");
      assert.equal(await h.adapter.getById("a"), null);
      assert.equal(await h.adapter.count(), 0);
    } finally {
      h.cleanup();
    }
  });

  await t.test("list returns all records in insertion order", async () => {
    const h = await make();
    try {
      await h.adapter.saveMany([
        { id: "b", name: "Bob" },
        { id: "a", name: "Alice" },
        { id: "c", name: "Cy" },
      ]);
      assert.deepEqual((await h.adapter.getAll()).map((r) => r.id), ["b", "a", "c"]);
    } finally {
      h.cleanup();
    }
  });

  await t.test("list and count honour primitive equality filters", async () => {
    const h = await make();
    try {
      await h.adapter.saveMany([
        { id: "1", name: "Alice" },
        { id: "2", name: "Bob" },
        { id: "3", name: "Alice" },
      ]);
      assert.deepEqual((await h.adapter.getAll({ name: "Alice" })).map((r) => r.id), ["1", "3"]);
      assert.equal(await h.adapter.count({ name: "Alice" }), 2);
      assert.equal(await h.adapter.count({ name: "Zed" }), 0);
    } finally {
      h.cleanup();
    }
  });

  await t.test("saveMany with duplicate ids keeps the last; empty batch is a no-op", async () => {
    const h = await make();
    try {
      await h.adapter.saveMany([]);
      await h.adapter.saveMany([
        { id: "a", name: "first" },
        { id: "a", name: "last" },
      ]);
      assert.equal((await h.adapter.getById("a"))?.name, "last");
      assert.equal(await h.adapter.count(), 1);
    } finally {
      h.cleanup();
    }
  });

  await t.test("clear removes everything", async () => {
    const h = await make();
    try {
      await h.adapter.saveMany([
        { id: "a", name: "A" },
        { id: "b", name: "B" },
      ]);
      await h.adapter.clear();
      assert.deepEqual(await h.adapter.getAll(), []);
      assert.equal(await h.adapter.count(), 0);
    } finally {
      h.cleanup();
    }
  });
}

test("StorageAdapter contract parity", async (t) => {
  let seq = 0;

  await t.test("SqliteStorageAdapter (temp file db)", async (st) => {
    await runContract(st, async () => {
      const dir = mkdtempSync(join(tmpdir(), "vaultdao-parity-"));
      const adapter = new SqliteStorageAdapter<Rec>(join(dir, "t.sqlite"), `kv_${seq++}`, {
        poolSize: 1,
      });
      return {
        adapter,
        cleanup: () => {
          adapter.close();
          rmSync(dir, { recursive: true, force: true });
        },
      };
    });
  });

  await t.test("PostgresStorageAdapter (fake pg pool)", async (st) => {
    await runContract(st, async () => {
      const adapter = new PostgresStorageAdapter<Rec>(new FakeKvPgPool(), "kv");
      await adapter.whenReady();
      return { adapter, cleanup: () => undefined };
    });
  });

  const dbUrl = process.env.DATABASE_URL;
  await t.test(
    "PostgresStorageAdapter (live Postgres)",
    { skip: dbUrl ? false : "DATABASE_URL not set; live Postgres half skipped" },
    async (st) => {
      const { createPgPool } = await import("./postgres/pg-pool.js");
      const pool = await createPgPool({ connectionString: dbUrl! });
      try {
        await runContract(st, async () => {
          const adapter = new PostgresStorageAdapter<Rec>(pool, `parity_${Date.now()}_${seq++}`);
          await adapter.whenReady();
          return { adapter, cleanup: () => undefined };
        });
      } finally {
        await pool.end();
      }
    },
  );

  await t.test("pgTableName keeps short names and hashes long ones to <= 63 chars", () => {
    assert.equal(pgTableName("snapshots"), "snapshots");
    const long = `event_cursors_${"C".repeat(56)}`;
    const mapped = pgTableName(long);
    assert.ok(mapped.length <= 63);
    assert.equal(mapped, pgTableName(long));
    assert.notEqual(mapped, pgTableName(`${long}x`));
  });
});
