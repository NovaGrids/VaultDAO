import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPgPoolOptions,
  createPgPool,
  createPgPoolFromEnv,
  DEFAULT_PG_APPLICATION_NAME,
  DEFAULT_PG_CONNECTION_TIMEOUT_MS,
  DEFAULT_PG_IDLE_TIMEOUT_MS,
  DEFAULT_PG_MAX_CONNECTIONS,
  DEFAULT_PG_STATEMENT_TIMEOUT_MS,
  pgPoolConfigFromEnv,
  redactConnectionString,
} from "./pg-pool.js";

const SECRET_URL = "postgres://vault_user:s3cr3t-pass@db.example.com:5432/vaultdao";

/** Minimal fake `pg` module that records the Pool options it receives. */
function fakePg() {
  const calls: { options: Record<string, unknown>; errorListeners: ((e: Error) => void)[] }[] = [];
  class FakePool {
    options: Record<string, unknown>;
    errorListeners: ((e: Error) => void)[] = [];
    totalCount = 0;
    idleCount = 0;
    waitingCount = 0;
    constructor(options: Record<string, unknown>) {
      this.options = options;
      calls.push({ options, errorListeners: this.errorListeners });
    }
    on(event: string, listener: (e: Error) => void) {
      if (event === "error") this.errorListeners.push(listener);
      return this;
    }
    async query() {
      return { rows: [], rowCount: 0 };
    }
    async connect() {
      return { query: async () => ({ rows: [], rowCount: 0 }), release: () => {} };
    }
    async end() {}
  }
  return {
    calls,
    pg: { Pool: FakePool },
    loadPg: async () => ({ Pool: FakePool }),
  };
}

/** Captures all console output for the duration of `fn`. */
async function captureConsole<T>(fn: () => Promise<T> | T): Promise<{ result: T; output: string }> {
  const original = {
    log: console.log,
    warn: console.warn,
    error: console.error,
  };
  const lines: string[] = [];
  const record = (...args: unknown[]) => lines.push(args.map(String).join(" "));
  console.log = record;
  console.warn = record;
  console.error = record;
  try {
    const result = await fn();
    return { result, output: lines.join("\n") };
  } finally {
    console.log = original.log;
    console.warn = original.warn;
    console.error = original.error;
  }
}

test("pgPoolConfigFromEnv", async (t) => {
  await t.test("uses safe defaults when optional env vars are absent", () => {
    const config = pgPoolConfigFromEnv({ DATABASE_URL: SECRET_URL });
    assert.equal(config.connectionString, SECRET_URL);
    assert.equal(config.maxConnections, DEFAULT_PG_MAX_CONNECTIONS);
    assert.equal(config.statementTimeoutMs, DEFAULT_PG_STATEMENT_TIMEOUT_MS);
    assert.equal(config.connectionTimeoutMs, DEFAULT_PG_CONNECTION_TIMEOUT_MS);
    assert.equal(config.idleTimeoutMs, DEFAULT_PG_IDLE_TIMEOUT_MS);
    assert.equal(config.applicationName, DEFAULT_PG_APPLICATION_NAME);
    assert.equal(config.ssl, false, "SSL is off by default outside production");
  });

  await t.test("reads pool size, timeouts, application name and SSL from env", () => {
    const config = pgPoolConfigFromEnv({
      DATABASE_URL: SECRET_URL,
      PG_POOL_MAX_CONNECTIONS: "25",
      PG_STATEMENT_TIMEOUT_MS: "9000",
      PG_CONNECTION_TIMEOUT_MS: "7000",
      PG_IDLE_TIMEOUT_MS: "45000",
      PG_APPLICATION_NAME: "vaultdao-worker",
      PG_SSL: "true",
    });
    assert.equal(config.maxConnections, 25);
    assert.equal(config.statementTimeoutMs, 9000);
    assert.equal(config.connectionTimeoutMs, 7000);
    assert.equal(config.idleTimeoutMs, 45000);
    assert.equal(config.applicationName, "vaultdao-worker");
    assert.equal(config.ssl, true);
  });

  await t.test("ignores invalid numeric values and falls back to defaults", () => {
    const config = pgPoolConfigFromEnv({
      DATABASE_URL: SECRET_URL,
      PG_POOL_MAX_CONNECTIONS: "0",
      PG_STATEMENT_TIMEOUT_MS: "-5",
      PG_CONNECTION_TIMEOUT_MS: "abc",
      PG_IDLE_TIMEOUT_MS: "1.5",
    });
    assert.equal(config.maxConnections, DEFAULT_PG_MAX_CONNECTIONS);
    assert.equal(config.statementTimeoutMs, DEFAULT_PG_STATEMENT_TIMEOUT_MS);
    assert.equal(config.connectionTimeoutMs, DEFAULT_PG_CONNECTION_TIMEOUT_MS);
    assert.equal(config.idleTimeoutMs, DEFAULT_PG_IDLE_TIMEOUT_MS);
  });

  await t.test("throws when DATABASE_URL is missing", () => {
    assert.throws(() => pgPoolConfigFromEnv({}), /DATABASE_URL is required/);
  });

  await t.test("production enables SSL by default", () => {
    const config = pgPoolConfigFromEnv({
      DATABASE_URL: SECRET_URL,
      NODE_ENV: "production",
    });
    assert.equal(config.ssl, true);
  });

  await t.test("production refuses to start with SSL disabled unless explicitly allowed", () => {
    assert.throws(
      () =>
        pgPoolConfigFromEnv({
          DATABASE_URL: SECRET_URL,
          NODE_ENV: "production",
          PG_SSL: "false",
        }),
      /Postgres SSL must be enabled in production/,
    );
  });

  await t.test("production starts without SSL only when PG_SSL_ALLOW_DISABLED=true", async () => {
    const { result: config, output } = await captureConsole(() =>
      pgPoolConfigFromEnv({
        DATABASE_URL: SECRET_URL,
        NODE_ENV: "production",
        PG_SSL: "false",
        PG_SSL_ALLOW_DISABLED: "true",
      }),
    );
    assert.equal(config.ssl, false);
    assert.match(output, /Postgres SSL is disabled in production/);
    assert.ok(!output.includes("s3cr3t-pass"), "warning must not leak the password");
  });
});

test("buildPgPoolOptions", async (t) => {
  await t.test("applies defaults and derived query timeout", () => {
    const options = buildPgPoolOptions({ connectionString: SECRET_URL });
    assert.equal(options.max, DEFAULT_PG_MAX_CONNECTIONS);
    assert.equal(options.connectionTimeoutMillis, DEFAULT_PG_CONNECTION_TIMEOUT_MS);
    assert.equal(options.idleTimeoutMillis, DEFAULT_PG_IDLE_TIMEOUT_MS);
    assert.equal(options.statement_timeout, DEFAULT_PG_STATEMENT_TIMEOUT_MS);
    assert.equal(options.query_timeout, DEFAULT_PG_STATEMENT_TIMEOUT_MS + 1_000);
    assert.equal(options.application_name, DEFAULT_PG_APPLICATION_NAME);
    assert.equal(options.ssl, undefined);
  });

  await t.test("enables strict SSL when requested", () => {
    const options = buildPgPoolOptions({
      connectionString: SECRET_URL,
      ssl: true,
      statementTimeoutMs: 2000,
      maxConnections: 4,
      applicationName: "app",
    });
    assert.deepEqual(options.ssl, { rejectUnauthorized: true });
    assert.equal(options.query_timeout, 3000);
    assert.equal(options.max, 4);
    assert.equal(options.application_name, "app");
  });
});

test("createPgPool", async (t) => {
  await t.test("passes env-derived settings to the pg Pool", async () => {
    const { calls, loadPg } = fakePg();
    const pool = await createPgPoolFromEnv(
      {
        DATABASE_URL: SECRET_URL,
        PG_POOL_MAX_CONNECTIONS: "12",
        PG_STATEMENT_TIMEOUT_MS: "4000",
        PG_CONNECTION_TIMEOUT_MS: "3000",
        PG_IDLE_TIMEOUT_MS: "20000",
        PG_SSL: "true",
      },
      { loadPg },
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.max, 12);
    assert.equal(calls[0].options.statement_timeout, 4000);
    assert.equal(calls[0].options.connectionTimeoutMillis, 3000);
    assert.equal(calls[0].options.idleTimeoutMillis, 20000);
    assert.deepEqual(calls[0].options.ssl, { rejectUnauthorized: true });
    assert.equal(typeof pool.query, "function");
  });

  await t.test("never logs the connection string password", async () => {
    const { loadPg } = fakePg();
    const { output } = await captureConsole(() =>
      createPgPool({ connectionString: SECRET_URL }, { loadPg }),
    );
    assert.ok(output.includes("postgres pool created"));
    assert.ok(!output.includes("s3cr3t-pass"), "raw password must never be logged");
    assert.ok(output.includes("vault_user:***@"), "password is masked");
  });

  await t.test("redacts password in idle client error path and logger calls", async () => {
    const { calls, loadPg } = fakePg();
    const { output } = await captureConsole(async () => {
      await createPgPool({ connectionString: SECRET_URL }, { loadPg });
      calls[0].errorListeners[0]?.(new Error("connection terminated"));
    });
    assert.match(output, /idle postgres client error/);
    assert.ok(!output.includes("s3cr3t-pass"));
  });

  await t.test("throws a helpful error when pg is missing", async () => {
    await assert.rejects(
      () =>
        createPgPool(
          { connectionString: SECRET_URL },
          {
            loadPg: async () => {
              throw new Error("Cannot find package 'pg'");
            },
          },
        ),
      /Postgres storage requires the "pg" package/,
    );
  });
});

test("redactConnectionString", async (t) => {
  await t.test("hides password while keeping host, user and database", () => {
    assert.equal(
      redactConnectionString(SECRET_URL),
      "postgres://vault_user:***@db.example.com:5432/vaultdao",
    );
  });

  await t.test("keeps URLs without a password unchanged", () => {
    const url = "postgres://vault_user@db.example.com:5432/vaultdao";
    assert.equal(redactConnectionString(url), url);
  });

  await t.test("preserves query parameters", () => {
    assert.equal(
      redactConnectionString(`${SECRET_URL}?sslmode=require`),
      "postgres://vault_user:***@db.example.com:5432/vaultdao?sslmode=require",
    );
  });

  await t.test("does not expose passwords with special characters", () => {
    const redacted = redactConnectionString(
      "postgresql://user:p%40ss@host:5432/db",
    );
    assert.ok(!redacted.includes("p%40ss"));
    assert.equal(redacted, "postgresql://user:***@host:5432/db");
  });
});
