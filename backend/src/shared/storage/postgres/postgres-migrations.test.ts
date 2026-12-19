import assert from "node:assert/strict";
import test from "node:test";
import type { PgPool, PgPoolClient, PgQueryResult } from "./pg-pool.js";
import {
  PG_MIGRATION_LOCK_KEY,
  PG_MIGRATION_LOCK_TIMEOUT_MS,
  postgresMigrations,
  rollbackLastPostgresMigration,
  runPostgresMigrations,
  type PostgresMigration,
} from "./postgres-migrations.js";

/** Fake pg server: shared schema_migrations table and a real FIFO advisory lock. */
class FakeServer {
  applied: { id: string; applied_at: number }[] = [];
  log: string[] = [];
  released: Array<Error | boolean | undefined> = [];
  lockFailure: Error | null = null;
  failOn: string | null = null;
  private held = false;
  private waiters: Array<() => void> = [];

  private async acquire(): Promise<void> {
    if (this.lockFailure) throw this.lockFailure;
    if (!this.held) {
      this.held = true;
      return;
    }
    await new Promise<void>((r) => this.waiters.push(r));
  }
  private release(): void {
    const next = this.waiters.shift();
    if (next) next();
    else this.held = false;
  }

  pool(name: string): PgPool {
    const server = this;
    const client: PgPoolClient = {
      async query<R>(text: string, params: readonly unknown[] = []): Promise<PgQueryResult<R>> {
        const sql = text.replace(/\s+/g, " ").trim();
        const rows = (r: unknown[]) => ({ rows: r, rowCount: r.length }) as unknown as PgQueryResult<R>;
        if (sql.startsWith("SELECT pg_advisory_lock")) {
          assert.equal(params[0], PG_MIGRATION_LOCK_KEY);
          await server.acquire();
          server.log.push(`${name}:lock`);
          return rows([]);
        }
        if (sql.startsWith("SELECT pg_advisory_unlock")) {
          server.log.push(`${name}:unlock`);
          server.release();
          return rows([]);
        }
        if (sql.startsWith("SELECT id FROM schema_migrations")) {
          const sorted = [...server.applied].sort(
            (a, b) => b.applied_at - a.applied_at || (a.id < b.id ? 1 : -1),
          );
          return rows(sql.includes("LIMIT 1") ? sorted.slice(0, 1) : server.applied.map((a) => ({ id: a.id })));
        }
        if (sql.startsWith("INSERT INTO schema_migrations")) {
          server.applied.push({ id: params[0] as string, applied_at: params[1] as number });
          server.log.push(`${name}:insert:${params[0]}`);
          return rows([]);
        }
        if (sql.startsWith("DELETE FROM schema_migrations")) {
          server.applied = server.applied.filter((a) => a.id !== params[0]);
          server.log.push(`${name}:delete:${params[0]}`);
          return rows([]);
        }
        if (server.failOn && sql.includes(server.failOn)) throw new Error("boom");
        server.log.push(`${name}:${sql.split(" ").slice(0, 2).join(" ")}`);
        return rows([]);
      },
      release(err) {
        server.released.push(err);
      },
    };
    return { query: client.query, connect: async () => client, end: async () => undefined };
  }
}

const migs: PostgresMigration[] = [
  { id: "m1", up: "UP_ONE", down: "DOWN_ONE" },
  { id: "m2", up: "UP_TWO", down: "DOWN_TWO" },
];

test("runPostgresMigrations", async (t) => {
  await t.test("exports a sane lock key and timeout", () => {
    assert.equal(typeof PG_MIGRATION_LOCK_KEY, "number");
    assert.ok(PG_MIGRATION_LOCK_TIMEOUT_MS > 0);
  });

  await t.test("applies pending migrations in order, then skips them on rerun", async () => {
    const s = new FakeServer();
    const first = await runPostgresMigrations(s.pool("A"), migs);
    assert.deepEqual(first.applied, ["m1", "m2"]);
    assert.equal(first.currentVersion, "m2");
    const second = await runPostgresMigrations(s.pool("A"), migs);
    assert.deepEqual(second.applied, []);
    assert.equal(second.currentVersion, "m2");
    assert.equal(s.applied.length, 2);
  });

  await t.test("sets session timeouts, then unlocks and resets them before releasing", async () => {
    const s = new FakeServer();
    const queries: string[] = [];
    const pool = s.pool("A");
    const client = await pool.connect();
    const orig = client.query.bind(client);
    client.query = ((text: string, p?: readonly unknown[]) => {
      queries.push(text);
      return orig(text, p);
    }) as typeof client.query;
    await runPostgresMigrations({ ...pool, connect: async () => client }, migs);
    assert.equal(queries[0], "SET statement_timeout = 0");
    assert.equal(queries[1], `SET lock_timeout = ${PG_MIGRATION_LOCK_TIMEOUT_MS}`);
    assert.equal(queries.at(-3), "SELECT pg_advisory_unlock($1)");
    assert.equal(queries.at(-2), "RESET statement_timeout");
    assert.equal(queries.at(-1), "RESET lock_timeout");
    assert.equal(s.released.length, 1);
    assert.equal(s.released[0], undefined);
  });

  await t.test("two concurrent runners serialize on the lock; the second finds nothing to do", async () => {
    const s = new FakeServer();
    const [a, b] = await Promise.all([
      runPostgresMigrations(s.pool("A"), migs),
      runPostgresMigrations(s.pool("B"), migs),
    ]);
    assert.deepEqual(a.applied, ["m1", "m2"]);
    assert.deepEqual(b.applied, []);
    assert.equal(b.currentVersion, "m2");
    const iUnlockA = s.log.indexOf("A:unlock");
    const iLockB = s.log.indexOf("B:lock");
    assert.ok(iUnlockA >= 0 && iLockB > iUnlockA, "B acquires only after A unlocks");
    assert.equal(s.applied.length, 2);
  });

  await t.test("a failing migration rolls back, unlocks, and throws naming the migration", async () => {
    const s = new FakeServer();
    s.failOn = "UP_TWO";
    await assert.rejects(
      () => runPostgresMigrations(s.pool("A"), migs),
      /Postgres migration m2 failed: boom/,
    );
    assert.deepEqual(s.applied.map((a) => a.id), ["m1"]);
    assert.ok(s.log.includes("A:unlock"));
    assert.equal(s.released.length, 1);
  });

  await t.test("a lock timeout error propagates unwrapped, nothing is applied, connection is released", async () => {
    const s = new FakeServer();
    s.lockFailure = new Error("canceling statement due to lock timeout");
    await assert.rejects(() => runPostgresMigrations(s.pool("A"), migs), /lock timeout/);
    assert.equal(s.applied.length, 0);
    assert.ok(!s.log.includes("A:unlock"), "never acquired, so never unlocked");
    assert.equal(s.released.length, 1);
  });
});

test("rollbackLastPostgresMigration", async (t) => {
  await t.test("returns null when nothing is applied", async () => {
    assert.equal(await rollbackLastPostgresMigration(new FakeServer().pool("A"), migs), null);
  });

  await t.test("runs only the last migration's down and removes only its row", async () => {
    const s = new FakeServer();
    s.applied = [
      { id: "m1", applied_at: 1 },
      { id: "m2", applied_at: 2 },
    ];
    assert.equal(await rollbackLastPostgresMigration(s.pool("A"), migs), "m2");
    assert.deepEqual(s.applied.map((a) => a.id), ["m1"]);
    assert.ok(s.log.some((l) => l.endsWith("DOWN_TWO")));
    assert.ok(!s.log.some((l) => l.endsWith("DOWN_ONE")));
    assert.ok(s.log.includes("A:unlock"));
  });

  await t.test("throws for an applied migration with no definition, leaving state intact", async () => {
    const s = new FakeServer();
    s.applied = [{ id: "ghost", applied_at: 1 }];
    await assert.rejects(
      () => rollbackLastPostgresMigration(s.pool("A"), migs),
      /Cannot roll back unknown Postgres migration "ghost"/,
    );
    assert.equal(s.applied.length, 1);
    assert.ok(s.log.includes("A:unlock"));
  });

  await t.test("a failing down keeps the row, rethrows, and unlocks", async () => {
    const s = new FakeServer();
    s.applied = [{ id: "m1", applied_at: 1 }];
    s.failOn = "DOWN_ONE";
    await assert.rejects(() => rollbackLastPostgresMigration(s.pool("A"), migs), /boom/);
    assert.equal(s.applied.length, 1);
    assert.ok(s.log.includes("A:unlock"));
  });

  await t.test("built-in migrations have unique ids and non-empty up/down", () => {
    assert.equal(new Set(postgresMigrations.map((m) => m.id)).size, postgresMigrations.length);
    for (const m of postgresMigrations) {
      assert.ok(m.up.trim() && m.down.trim());
    }
  });
});
