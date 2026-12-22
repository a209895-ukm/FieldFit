import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { createHash } from "node:crypto";

/**
 * One database interface, two engines:
 * - PostgreSQL (Cloud SQL) when DB_SOCKET or DB_HOST is set — used on Cloud Run.
 * - SQLite file (.data/fieldfit.sqlite) otherwise — used for local development and tests.
 * Queries are written with `?` placeholders; they are converted to $1, $2… for PostgreSQL.
 */
type Value = string | number | bigint | null | Uint8Array;
type Result = { meta: { changes: number } };

/** A batched write that expected to change N rows changed a different number: someone saved first. */
export class ConflictError extends Error {}
const check = (s: { expected?: number }, changes: number) => {
  if (s.expected !== undefined && changes !== s.expected)
    throw new ConflictError("Record changed while saving.");
};

interface Engine {
  first(sql: string, values: Value[]): Promise<any>;
  all(sql: string, values: Value[]): Promise<any[]>;
  run(sql: string, values: Value[]): Promise<Result>;
  batch(
    statements: { sql: string; values: Value[]; expected?: number }[],
  ): Promise<Result[]>;
}

const migrationDir = resolve("db/migrations");
const migrations = readdirSync(migrationDir)
  .filter((n) => n.endsWith(".sql"))
  .sort()
  .map((name) => {
    const sql = readFileSync(resolve(migrationDir, name), "utf8");
    return {
      name,
      sql,
      checksum: createHash("sha256").update(sql).digest("hex"),
    };
  });

const usePostgres = Boolean(process.env.DB_SOCKET || process.env.DB_HOST);

async function postgresEngine(): Promise<Engine> {
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({
    host: process.env.DB_SOCKET || process.env.DB_HOST,
    port: Number(process.env.DB_PORT ?? 5432),
    user: process.env.DB_USER,
    password: process.env.DB_PASS,
    database: process.env.DB_NAME,
    // Keep well under the Micro instance's connection limit (~25) across instances.
    max: Number(process.env.DB_POOL_MAX ?? 5),
    idleTimeoutMillis: 30000,
  });
  pool.on("error", (error) => console.error("Database pool error", error));
  const numbered = (sql: string) => {
    let n = 0;
    return sql.replace(/\?/g, () => "$" + ++n);
  };
  const params = (values: Value[]) =>
    values.map((v) => (typeof v === "bigint" ? v.toString() : v));

  // Run migrations once, guarded by an advisory lock so two starting instances don't race.
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(4210421)");
    await client.query(
      "CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL)",
    );
    for (const m of migrations) {
      const applied = await client.query(
        "SELECT checksum FROM _migrations WHERE name=$1",
        [m.name],
      );
      if (applied.rows[0]) {
        if (applied.rows[0].checksum !== m.checksum)
          throw new Error(`Applied migration changed: ${m.name}`);
        continue;
      }
      // The migration files use SQLite backtick quoting; PostgreSQL uses double quotes.
      await client.query(m.sql.replace(/`/g, '"'));
      await client.query(
        "INSERT INTO _migrations(name,checksum) VALUES($1,$2)",
        [m.name, m.checksum],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }

  return {
    async first(sql, values) {
      const r = await pool.query(numbered(sql), params(values));
      return r.rows[0] ?? null;
    },
    async all(sql, values) {
      return (await pool.query(numbered(sql), params(values))).rows;
    },
    async run(sql, values) {
      const r = await pool.query(numbered(sql), params(values));
      return { meta: { changes: r.rowCount ?? 0 } };
    },
    async batch(statements) {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        const results: Result[] = [];
        for (const s of statements) {
          const r = await c.query(numbered(s.sql), params(s.values));
          check(s, r.rowCount ?? 0);
          results.push({ meta: { changes: r.rowCount ?? 0 } });
        }
        await c.query("COMMIT");
        return results;
      } catch (error) {
        await c.query("ROLLBACK");
        throw error;
      } finally {
        c.release();
      }
    },
  };
}

async function sqliteEngine(): Promise<Engine> {
  const { DatabaseSync } = await import("node:sqlite");
  const filename = resolve(
    process.env.FIELDFIT_DATABASE ?? ".data/fieldfit.sqlite",
  );
  mkdirSync(dirname(filename), { recursive: true });
  const sqlite = new DatabaseSync(filename);
  sqlite.exec(
    "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;",
  );
  sqlite.exec(
    "CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL)",
  );
  for (const m of migrations) {
    const applied: any = sqlite
      .prepare("SELECT checksum FROM _migrations WHERE name=?")
      .get(m.name);
    if (applied) {
      if (applied.checksum !== m.checksum)
        throw new Error(`Applied migration changed: ${m.name}`);
      continue;
    }
    sqlite.exec("BEGIN IMMEDIATE");
    try {
      sqlite.exec(m.sql);
      sqlite
        .prepare("INSERT INTO _migrations(name,checksum) VALUES(?,?)")
        .run(m.name, m.checksum);
      sqlite.exec("COMMIT");
    } catch (error) {
      sqlite.exec("ROLLBACK");
      throw error;
    }
  }
  const run = (sql: string, values: Value[]): Result => ({
    meta: { changes: Number(sqlite.prepare(sql).run(...values).changes) },
  });
  return {
    async first(sql, values) {
      return sqlite.prepare(sql).get(...values) ?? null;
    },
    async all(sql, values) {
      return sqlite.prepare(sql).all(...values);
    },
    async run(sql, values) {
      return run(sql, values);
    },
    async batch(statements) {
      sqlite.exec("BEGIN IMMEDIATE");
      try {
        const results = statements.map((s) => {
          const r = run(s.sql, s.values);
          check(s, r.meta.changes);
          return r;
        });
        sqlite.exec("COMMIT");
        return results;
      } catch (error) {
        sqlite.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

let ready: Promise<Engine> | null = null;
const engine = () =>
  (ready ??= (usePostgres ? postgresEngine() : sqliteEngine()).catch(
    (error) => {
      ready = null; // retry on the next request instead of failing forever
      throw error;
    },
  ));

class Statement {
  constructor(
    readonly sql: string,
    readonly values: Value[] = [],
    readonly expected?: number,
  ) {}
  bind(...values: Value[]) {
    return new Statement(this.sql, values, this.expected);
  }
  /** In a batch, roll everything back unless this statement changes exactly `rows` rows. */
  expect(rows: number) {
    return new Statement(this.sql, this.values, rows);
  }
  async first(): Promise<any> {
    return (await engine()).first(this.sql, this.values);
  }
  async all(): Promise<{ results: any[] }> {
    return { results: await (await engine()).all(this.sql, this.values) };
  }
  async run(): Promise<Result> {
    return (await engine()).run(this.sql, this.values);
  }
}

export const database = {
  engine: usePostgres ? "postgres" : "sqlite",
  prepare(sql: string) {
    return new Statement(sql);
  },
  async batch(statements: Statement[]) {
    return (await engine()).batch(statements);
  },
  /** Connects and runs migrations; call at startup so problems show in the logs early. */
  async ready() {
    await engine();
  },
};
