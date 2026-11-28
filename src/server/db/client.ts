/** The only module that knows which database driver is in use. */
import { mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";

export interface Queryable {
  query<T = Record<string, any>>(sql: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Queryable {
  /** Multiple statements, no parameters. For migrations. */
  exec(sql: string): Promise<void>;
  tx<T>(fn: (q: Queryable & { exec(sql: string): Promise<void> }) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  kind: "pglite" | "postgres";
}

// numeric -> number, date -> 'yyyy-mm-dd', timestamptz -> ISO string
const NUMERIC = 1700;
const DATE = 1082;
const TIMESTAMPTZ = 1184;
const toIso = (v: string) => new Date(v).toISOString();

/** PGlite is single-process: a second writer on the same directory corrupts it. */
function acquireLock(dir: string): () => void {
  const lock = `${dir}.lock`;
  try {
    writeFileSync(lock, String(process.pid), { flag: "wx" });
  } catch {
    const pid = Number(readFileSync(lock, "utf8"));
    let alive = false;
    try {
      if (pid && pid !== process.pid) {
        process.kill(pid, 0);
        alive = true;
      }
    } catch {
      alive = false;
    }
    if (alive) throw new Error(`Local database is in use by process ${pid}. Stop the dev server first.`);
    writeFileSync(lock, String(process.pid));
  }
  return () => rmSync(lock, { force: true });
}

async function createPglite(dataDir?: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  let release = () => {};
  if (dataDir) {
    mkdirSync(resolve(dataDir, ".."), { recursive: true });
    release = acquireLock(dataDir);
  }
  const db = new PGlite(dataDir);
  // Constructor-level parsers are not applied to built-in types, so pass them per query.
  const options = { parsers: { [NUMERIC]: Number, [DATE]: (v: string) => v, [TIMESTAMPTZ]: toIso } };
  await db.waitReady;
  return {
    kind: "pglite",
    query: async <T,>(sql: string, params?: unknown[]) => (await db.query<T>(sql, params as any[], options)).rows,
    exec: async (sql) => void (await db.exec(sql)),
    tx: (fn) =>
      db.transaction(async (t) =>
        fn({
          query: async <T,>(sql: string, params?: unknown[]) => (await t.query<T>(sql, params as any[], options)).rows,
          exec: async (sql) => void (await t.exec(sql)),
        }),
      ) as Promise<any>,
    close: async () => {
      await db.close();
      release();
    },
  };
}

async function createPostgres(url: string): Promise<Db> {
  const pg = (await import("pg")).default;
  pg.types.setTypeParser(NUMERIC, Number);
  pg.types.setTypeParser(DATE, (v) => v);
  pg.types.setTypeParser(TIMESTAMPTZ, toIso);
  const pool = new pg.Pool({ connectionString: url, max: 5 });
  return {
    kind: "postgres",
    query: async <T,>(sql: string, params?: unknown[]) => (await pool.query(sql, params as any[])).rows as T[],
    exec: async (sql) => void (await pool.query(sql)),
    tx: async (fn) => {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        const out = await fn({
          query: async <T,>(sql: string, params?: unknown[]) => (await c.query(sql, params as any[])).rows as T[],
          exec: async (sql) => void (await c.query(sql)),
        });
        await c.query("COMMIT");
        return out;
      } catch (e) {
        await c.query("ROLLBACK");
        throw e;
      } finally {
        c.release();
      }
    },
    close: () => pool.end(),
  };
}

export interface DbOptions {
  url?: string;
  /** Omit for an in-memory PGlite (tests). */
  dataDir?: string;
}

export const createDb = (o: DbOptions = {}): Promise<Db> => (o.url ? createPostgres(o.url) : createPglite(o.dataDir));
