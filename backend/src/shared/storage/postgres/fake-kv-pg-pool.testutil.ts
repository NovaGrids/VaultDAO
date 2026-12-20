import type { PgPool, PgPoolClient, PgQueryResult } from "./pg-pool.js";

/**
 * Minimal in-memory fake of the `pg` pool that understands exactly the SQL
 * shapes emitted by PostgresStorageAdapter (key/value JSONB tables).
 * Test helper only; not a general SQL engine.
 */
export class FakeKvPgPool implements PgPool {
  readonly tables = new Map<string, Map<string, unknown>>();
  readonly queries: string[] = [];

  private tableOf(text: string): Map<string, unknown> {
    const m = /"([^"]+)"/.exec(text);
    if (!m) throw new Error(`fake pg: no table in ${text}`);
    let t = this.tables.get(m[1]!);
    if (!t) {
      t = new Map();
      this.tables.set(m[1]!, t);
    }
    return t;
  }

  async query<R = Record<string, unknown>>(
    text: string,
    params: readonly unknown[] = [],
  ): Promise<PgQueryResult<R>> {
    this.queries.push(text);
    const sql = text.replace(/\s+/g, " ").trim();
    const ok = (rows: unknown[], rowCount = rows.length) =>
      ({ rows, rowCount }) as unknown as PgQueryResult<R>;

    if (/^(BEGIN|COMMIT|ROLLBACK)$/.test(sql) || sql.startsWith("SELECT pg_advisory")) return ok([]);
    if (sql.startsWith("CREATE TABLE IF NOT EXISTS")) {
      this.tableOf(sql);
      return ok([]);
    }
    if (sql.startsWith("INSERT INTO")) {
      const t = this.tableOf(sql);
      for (let i = 0; i < params.length; i += 2) {
        const id = params[i] as string;
        t.set(id, JSON.parse(params[i + 1] as string));
      }
      return ok([], params.length / 2);
    }
    if (sql.startsWith("DELETE FROM")) {
      const t = this.tableOf(sql);
      if (sql.includes("WHERE id")) {
        const had = t.delete(params[0] as string);
        return ok([], had ? 1 : 0);
      }
      const n = t.size;
      t.clear();
      return ok([], n);
    }
    const t = this.tableOf(sql);
    const containment = sql.includes("@>")
      ? (JSON.parse(params[0] as string) as Record<string, unknown>)
      : null;
    const matches = (data: unknown) =>
      !containment ||
      Object.entries(containment).every(([k, v]) => (data as Record<string, unknown>)[k] === v);

    if (sql.startsWith("SELECT data") && sql.includes("WHERE id")) {
      const d = t.get(params[0] as string);
      return ok(d === undefined ? [] : [{ data: d }]);
    }
    if (sql.startsWith("SELECT data")) {
      return ok([...t.values()].filter(matches).map((data) => ({ data })));
    }
    if (sql.startsWith("SELECT 1")) {
      return ok(t.has(params[0] as string) ? [{ "?column?": 1 }] : []);
    }
    if (sql.startsWith("SELECT COUNT(*)")) {
      return ok([{ n: String([...t.values()].filter(matches).length) }]);
    }
    if (sql.startsWith("SELECT id")) {
      return ok([...t.keys()].map((id) => ({ id })));
    }
    throw new Error(`fake pg: unsupported SQL: ${sql}`);
  }

  async connect(): Promise<PgPoolClient> {
    return { query: (t, p) => this.query(t, p), release: () => undefined };
  }

  async end(): Promise<void> {}
}
