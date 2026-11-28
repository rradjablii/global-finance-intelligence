import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Db } from "./client.ts";

const DIR = fileURLToPath(new URL("./migrations/", import.meta.url));

export async function migrate(db: Db): Promise<string[]> {
  await db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())",
  );
  const done = new Map((await db.query<{ name: string; checksum: string }>("SELECT name, checksum FROM schema_migrations")).map((r) => [r.name, r.checksum]));
  const applied: string[] = [];
  for (const name of readdirSync(DIR).filter((f) => f.endsWith(".sql")).sort()) {
    const sql = readFileSync(join(DIR, name), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const prior = done.get(name);
    if (prior) {
      if (prior !== checksum) throw new Error(`Migration ${name} was edited after being applied. Add a new migration instead.`);
      continue;
    }
    await db.tx(async (q) => {
      await q.exec(sql);
      await q.query("INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)", [name, checksum]);
    });
    applied.push(name);
  }
  return applied;
}
