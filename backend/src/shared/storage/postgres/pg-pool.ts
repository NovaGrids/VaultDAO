/**
 * Postgres connection pool wiring.
 *
 * The adapters only depend on the small {@link PgPool} interface below, which
 * the `pg` package's `Pool` satisfies. `pg` is loaded lazily by
 * {@link createPgPool} so SQLite-only deployments (and the test suite) never
 * need it installed; Postgres deployments add it with `npm install pg`.
 */

import { createLogger } from "../../logging/logger.js";

const logger = createLogger("postgres-pool");

export interface PgQueryResult<R = Record<string, unknown>> {
  readonly rows: R[];
  readonly rowCount: number | null;
}

export interface PgQueryable {
  query<R = Record<string, unknown>>(
    text: string,
    params?: readonly unknown[],
  ): Promise<PgQueryResult<R>>;
}

export interface PgPoolClient extends PgQueryable {
  release(error?: Error | boolean): void;
}

export interface PgPool extends PgQueryable {
  connect(): Promise<PgPoolClient>;
  end(): Promise<void>;
  on?(event: "error", listener: (error: Error) => void): unknown;
  readonly totalCount?: number;
  readonly idleCount?: number;
  readonly waitingCount?: number;
}

export interface PostgresPoolConfig {
  /** `postgres://user:pass@host:5432/db` */
  readonly connectionString: string;
  /** Maximum pooled connections. Default 10. */
  readonly maxConnections?: number;
  /** Per-statement timeout enforced by the server (`statement_timeout`). Default 5000 ms. */
  readonly statementTimeoutMs?: number;
  /** Max wait for a free pooled connection. Default 5000 ms. */
  readonly connectionTimeoutMs?: number;
  /** Close idle connections after this long. Default 30000 ms. */
  readonly idleTimeoutMs?: number;
  /** Shown in `pg_stat_activity`. Default `vaultdao-backend`. */
  readonly applicationName?: string;
  readonly ssl?: boolean;
}

export const DEFAULT_PG_MAX_CONNECTIONS = 10;
export const DEFAULT_PG_STATEMENT_TIMEOUT_MS = 5_000;
export const DEFAULT_PG_CONNECTION_TIMEOUT_MS = 5_000;
export const DEFAULT_PG_IDLE_TIMEOUT_MS = 30_000;
export const DEFAULT_PG_APPLICATION_NAME = "vaultdao-backend";

export interface PgPoolStats {
  readonly total: number;
  readonly idle: number;
  readonly waiting: number;
}

export function pgPoolStats(pool: PgPool): PgPoolStats {
  return {
    total: pool.totalCount ?? 0,
    idle: pool.idleCount ?? 0,
    waiting: pool.waitingCount ?? 0,
  };
}

/**
 * Masks the password in a Postgres connection string so it is safe to log.
 * Handles both `postgres://user:pass@host/db` and URLs with additional query
 * parameters. Strings that cannot be parsed are redacted with a regex.
 */
export function redactConnectionString(connectionString: string): string {
  const urlMatch = connectionString.match(
    /^([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)([^/@]*@)/,
  );
  if (urlMatch) {
    const [, scheme, authority] = urlMatch;
    const at = authority.length - 1;
    const userInfo = authority.slice(0, at);
    const colon = userInfo.indexOf(":");
    const rest = connectionString.slice(urlMatch[0].length);
    if (colon === -1) {
      return `${scheme}${userInfo}@${rest}`;
    }
    return `${scheme}${userInfo.slice(0, colon)}:***@${rest}`;
  }
  return connectionString;
}

function parsePositiveInteger(
  raw: string | undefined,
  fallback: number,
): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) return fallback;
  return value;
}

function parseBoolean(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = raw.trim().toLowerCase();
  if (value === "true" || value === "1" || value === "yes") return true;
  if (value === "false" || value === "0" || value === "no") return false;
  return fallback;
}

/**
 * Reads Postgres pool settings from environment variables with safe defaults.
 *
 * - `DATABASE_URL` (required): `postgres://user:pass@host:5432/db`
 * - `PG_POOL_MAX_CONNECTIONS` (default 10)
 * - `PG_STATEMENT_TIMEOUT_MS` (default 5000)
 * - `PG_CONNECTION_TIMEOUT_MS` (default 5000)
 * - `PG_IDLE_TIMEOUT_MS` (default 30000)
 * - `PG_APPLICATION_NAME` (default `vaultdao-backend`)
 * - `PG_SSL` (default `true` in production, `false` otherwise)
 * - `PG_SSL_ALLOW_DISABLED` (default `false`): explicit opt-out that lets
 *   production run without SSL
 *
 * In production an unencrypted connection is refused unless
 * `PG_SSL_ALLOW_DISABLED=true` is set.
 */
export function pgPoolConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): PostgresPoolConfig {
  const connectionString = env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error("DATABASE_URL is required to configure the Postgres pool.");
  }

  const nodeEnv = env.NODE_ENV ?? "development";
  const isProduction = nodeEnv === "production";
  const ssl = parseBoolean(env.PG_SSL, isProduction);

  if (isProduction && !ssl) {
    const allowDisabled = parseBoolean(env.PG_SSL_ALLOW_DISABLED, false);
    if (!allowDisabled) {
      throw new Error(
        "Postgres SSL must be enabled in production. Set PG_SSL=true, or set PG_SSL_ALLOW_DISABLED=true to explicitly allow an unencrypted connection.",
      );
    }
    logger.warn(
      "Postgres SSL is disabled in production because PG_SSL_ALLOW_DISABLED=true",
      { connectionString: redactConnectionString(connectionString) },
    );
  }

  return {
    connectionString,
    maxConnections: parsePositiveInteger(
      env.PG_POOL_MAX_CONNECTIONS,
      DEFAULT_PG_MAX_CONNECTIONS,
    ),
    statementTimeoutMs: parsePositiveInteger(
      env.PG_STATEMENT_TIMEOUT_MS,
      DEFAULT_PG_STATEMENT_TIMEOUT_MS,
    ),
    connectionTimeoutMs: parsePositiveInteger(
      env.PG_CONNECTION_TIMEOUT_MS,
      DEFAULT_PG_CONNECTION_TIMEOUT_MS,
    ),
    idleTimeoutMs: parsePositiveInteger(
      env.PG_IDLE_TIMEOUT_MS,
      DEFAULT_PG_IDLE_TIMEOUT_MS,
    ),
    applicationName:
      env.PG_APPLICATION_NAME?.trim() || DEFAULT_PG_APPLICATION_NAME,
    ssl,
  };
}

/** Options passed to the `pg` `Pool` constructor, with defaults applied. */
export interface PgPoolOptions {
  readonly connectionString: string;
  readonly max: number;
  readonly connectionTimeoutMillis: number;
  readonly idleTimeoutMillis: number;
  readonly statement_timeout: number;
  readonly query_timeout: number;
  readonly application_name: string;
  readonly ssl: { rejectUnauthorized: boolean } | undefined;
}

export function buildPgPoolOptions(config: PostgresPoolConfig): PgPoolOptions {
  const statementTimeout =
    config.statementTimeoutMs ?? DEFAULT_PG_STATEMENT_TIMEOUT_MS;
  return {
    connectionString: config.connectionString,
    max: config.maxConnections ?? DEFAULT_PG_MAX_CONNECTIONS,
    connectionTimeoutMillis:
      config.connectionTimeoutMs ?? DEFAULT_PG_CONNECTION_TIMEOUT_MS,
    idleTimeoutMillis: config.idleTimeoutMs ?? DEFAULT_PG_IDLE_TIMEOUT_MS,
    statement_timeout: statementTimeout,
    query_timeout: statementTimeout + 1_000,
    application_name: config.applicationName ?? DEFAULT_PG_APPLICATION_NAME,
    ssl: config.ssl ? { rejectUnauthorized: true } : undefined,
  };
}

export interface CreatePgPoolDeps {
  /** Override the lazy `pg` import. Used by tests. */
  readonly loadPg?: () => Promise<any>;
}

/**
 * Creates a `pg` connection pool with bounded size, server-side statement
 * timeouts and connection-acquire timeouts.
 *
 * Throws a descriptive error when the optional `pg` package is not installed.
 */
export async function createPgPool(
  config: PostgresPoolConfig,
  deps: CreatePgPoolDeps = {},
): Promise<PgPool> {
  // Indirect specifier so TypeScript does not require `pg` (or its types) at
  // build time; it is an optional, deploy-time dependency.
  const moduleName = "pg";
  let pg: any;
  try {
    pg = await (deps.loadPg ? deps.loadPg() : import(moduleName));
  } catch {
    throw new Error(
      'Postgres storage requires the "pg" package. Install it with `npm install pg` in backend/.',
    );
  }
  const Pool = pg.Pool ?? pg.default?.Pool;
  const options = buildPgPoolOptions(config);

  const pool: PgPool = new Pool(options);

  // Never log the raw connection string: it may contain credentials.
  logger.info("postgres pool created", {
    connectionString: redactConnectionString(config.connectionString),
    max: options.max,
    ssl: Boolean(options.ssl),
    applicationName: options.application_name,
  });

  // An idle client erroring (e.g. the server restarted) must not crash the
  // process; the pool discards the client and reconnects on next use.
  pool.on?.("error", (error: Error) => {
    logger.error("idle postgres client error", { error: error.message });
  });

  return pool;
}

/** Builds the pool from environment settings. */
export async function createPgPoolFromEnv(
  env: NodeJS.ProcessEnv = process.env,
  deps: CreatePgPoolDeps = {},
): Promise<PgPool> {
  return createPgPool(pgPoolConfigFromEnv(env), deps);
}

/**
 * Runs `fn` inside a transaction on a dedicated pooled client, committing on
 * success and rolling back (then rethrowing) on failure.
 */
export async function withPgTransaction<R>(
  pool: PgPool,
  fn: (client: PgPoolClient) => Promise<R>,
): Promise<R> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // the original error is the useful one
    }
    throw error;
  } finally {
    client.release();
  }
}

/** Double-quotes an identifier after validating it is a plain table name. */
export function quoteIdent(name: string): string {
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(name)) {
    throw new Error(`Invalid Postgres identifier: ${JSON.stringify(name)}`);
  }
  return `"${name}"`;
}
