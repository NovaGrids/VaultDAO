import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { migrations, runMigrations, type Migration } from "./migrations.js";

function appliedRows(db: DatabaseSync): Array<{ id: string; applied_at: number }> {
  return db
    .prepare("SELECT id, applied_at FROM schema_migrations ORDER BY rowid ASC")
    .all() as unknown as Array<{ id: string; applied_at: number }>;
}

function tableNames(db: DatabaseSync): string[] {
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name ASC")
    .all() as unknown as Array<{ name: string }>;
  return rows.map((row) => row.name);
}

function indexNames(db: DatabaseSync, table: string): string[] {
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = ? ORDER BY name ASC")
    .all(table) as unknown as Array<{ name: string }>;
  return rows.map((row) => row.name).filter((name) => !name.startsWith("sqlite_autoindex"));
}

/** Records the order in which `up` runs and creates one table per migration. */
function recordingMigration(id: string, order: string[], table = `t_${id}`): Migration {
  return {
    id,
    up: (db) => {
      order.push(id);
      db.exec(`CREATE TABLE ${table} (id INTEGER PRIMARY KEY)`);
    },
    down: (db) => {
      db.exec(`DROP TABLE IF EXISTS ${table}`);
    },
  };
}

test("SQLite migrations", async (t) => {
  await t.test("migration ids are unique", () => {
    const ids = migrations.map((m) => m.id);
    assert.equal(new Set(ids).size, ids.length);
  });

  await t.test("applies the real migrations in order on a fresh in-memory database", () => {
    const db = new DatabaseSync(":memory:");
    try {
      const result = runMigrations(db);

      const ids = migrations.map((m) => m.id);
      assert.deepEqual(result.applied, ids);
      assert.equal(result.currentVersion, ids.at(-1));
      assert.deepEqual(
        appliedRows(db).map((row) => row.id),
        ids,
      );
      assert.ok(tableNames(db).includes("events"));
      assert.deepEqual(indexNames(db, "events"), ["idx_events_created_at", "idx_events_type"]);
    } finally {
      db.close();
    }
  });

  await t.test("runs migrations in declaration order and records them in that order", () => {
    const db = new DatabaseSync(":memory:");
    const order: string[] = [];
    const list = [
      recordingMigration("001_first", order),
      recordingMigration("002_second", order),
      recordingMigration("003_third", order),
    ];
    try {
      const result = runMigrations(db, list);

      assert.deepEqual(order, ["001_first", "002_second", "003_third"]);
      assert.deepEqual(result.applied, ["001_first", "002_second", "003_third"]);
      assert.equal(result.currentVersion, "003_third");
      const rows = appliedRows(db);
      assert.deepEqual(
        rows.map((row) => row.id),
        ["001_first", "002_second", "003_third"],
      );
      for (const row of rows) {
        assert.equal(typeof row.applied_at, "number");
        assert.ok(row.applied_at > 0);
      }
    } finally {
      db.close();
    }
  });

  await t.test("a later migration can depend on schema created by an earlier one", () => {
    const db = new DatabaseSync(":memory:");
    const list: Migration[] = [
      ...migrations,
      {
        id: "999_events_source",
        up: (d) => d.exec("ALTER TABLE events ADD COLUMN source TEXT"),
        down: () => undefined,
      },
    ];
    try {
      const result = runMigrations(db, list);
      assert.equal(result.currentVersion, "999_events_source");
      const columns = (
        db.prepare("PRAGMA table_info(events)").all() as unknown as Array<{ name: string }>
      ).map((c) => c.name);
      assert.ok(columns.includes("source"));
    } finally {
      db.close();
    }
  });

  await t.test("running twice is a no-op", () => {
    const db = new DatabaseSync(":memory:");
    const order: string[] = [];
    const list = [recordingMigration("001_first", order), recordingMigration("002_second", order)];
    try {
      const first = runMigrations(db, list);
      const rowsAfterFirst = appliedRows(db);
      const tablesAfterFirst = tableNames(db);

      const second = runMigrations(db, list);

      assert.deepEqual(second.applied, []);
      assert.equal(second.currentVersion, first.currentVersion);
      // `up` would throw on a re-run (CREATE TABLE without IF NOT EXISTS).
      assert.deepEqual(order, ["001_first", "002_second"]);
      assert.deepEqual(appliedRows(db), rowsAfterFirst);
      assert.deepEqual(tableNames(db), tablesAfterFirst);
    } finally {
      db.close();
    }
  });

  await t.test("running the real migrations twice is a no-op", () => {
    const db = new DatabaseSync(":memory:");
    try {
      runMigrations(db);
      const rowsAfterFirst = appliedRows(db);

      const second = runMigrations(db);

      assert.deepEqual(second.applied, []);
      assert.equal(second.currentVersion, migrations.at(-1)?.id);
      assert.deepEqual(appliedRows(db), rowsAfterFirst);
    } finally {
      db.close();
    }
  });

  await t.test("only pending migrations run when new ones are appended", () => {
    const db = new DatabaseSync(":memory:");
    const order: string[] = [];
    const first = recordingMigration("001_first", order);
    const second = recordingMigration("002_second", order);
    try {
      runMigrations(db, [first]);
      const result = runMigrations(db, [first, second]);

      assert.deepEqual(order, ["001_first", "002_second"]);
      assert.deepEqual(result.applied, ["002_second"]);
      assert.equal(result.currentVersion, "002_second");
    } finally {
      db.close();
    }
  });

  await t.test("a failing migration leaves the recorded version unchanged", () => {
    const db = new DatabaseSync(":memory:");
    const order: string[] = [];
    const ok = recordingMigration("001_first", order);
    const failing: Migration = {
      id: "002_broken",
      up: (d) => {
        // Partially apply schema, then fail: the table must be rolled back too.
        d.exec("CREATE TABLE half_applied (id INTEGER PRIMARY KEY)");
        throw new Error("boom");
      },
      down: () => undefined,
    };
    const after = recordingMigration("003_after", order);
    try {
      const before = runMigrations(db, [ok]);
      assert.equal(before.currentVersion, "001_first");
      const rowsBefore = appliedRows(db);

      assert.throws(() => runMigrations(db, [ok, failing, after]), /boom/);

      assert.deepEqual(appliedRows(db), rowsBefore);
      assert.ok(!tableNames(db).includes("half_applied"), "partial schema must be rolled back");
      assert.ok(!tableNames(db).includes("t_003_after"), "later migrations must not run");
      assert.deepEqual(order, ["001_first"]);
      assert.equal(runMigrations(db, [ok]).currentVersion, "001_first");
    } finally {
      db.close();
    }
  });

  await t.test("a failing first migration on a fresh database records nothing", () => {
    const db = new DatabaseSync(":memory:");
    const failing: Migration = {
      id: "001_broken",
      up: (d) => d.exec("CREATE TABLE broken (id INTEGER PRIMARY KEY); INSERT INTO missing VALUES (1);"),
      down: () => undefined,
    };
    try {
      assert.throws(() => runMigrations(db, [failing]), /no such table: missing/);

      assert.deepEqual(appliedRows(db), []);
      assert.ok(!tableNames(db).includes("broken"));
      assert.equal(runMigrations(db, []).currentVersion, null);
    } finally {
      db.close();
    }
  });

  await t.test("the database is usable after a failed migration is fixed", () => {
    const db = new DatabaseSync(":memory:");
    const order: string[] = [];
    let shouldFail = true;
    const flaky: Migration = {
      id: "001_flaky",
      up: (d) => {
        if (shouldFail) throw new Error("transient");
        order.push("001_flaky");
        d.exec("CREATE TABLE flaky (id INTEGER PRIMARY KEY)");
      },
      down: () => undefined,
    };
    try {
      assert.throws(() => runMigrations(db, [flaky]), /transient/);
      shouldFail = false;

      const result = runMigrations(db, [flaky]);

      assert.deepEqual(result.applied, ["001_flaky"]);
      assert.equal(result.currentVersion, "001_flaky");
      assert.deepEqual(order, ["001_flaky"]);
    } finally {
      db.close();
    }
  });
});
