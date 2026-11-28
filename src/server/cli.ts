import { rmSync } from "node:fs";
import { loadConfig, loadEnvFile } from "./config.ts";
import { bootstrap } from "./bootstrap.ts";
import { createDb } from "./db/client.ts";
import { migrate } from "./db/migrate.ts";
import { ingest, INGESTERS, type IngesterId } from "./ingest/index.ts";

loadEnvFile();
const config = loadConfig();
const [command, ...args] = process.argv.slice(2);

async function main() {
  if (command === "migrate") {
    const db = await createDb({ url: config.databaseUrl, dataDir: config.dataDir });
    const applied = await migrate(db);
    console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date");
    return db.close();
  }
  if (command === "reset") {
    if (config.databaseUrl) throw new Error("Reset is only allowed for the local PGlite database (unset DATABASE_URL)");
    // Opening first takes the lock, so a running server's data is never removed.
    await (await createDb({ dataDir: config.dataDir })).close();
    rmSync(config.dataDir, { recursive: true, force: true });
    console.log("Local database deleted");
  }
  if (command === "seed" || command === "reset") {
    const { db, seeded } = await bootstrap(config);
    console.log(seeded ? "Seeded reference data and SIMULATED fixtures" : "Reference data ensured; fixtures unchanged");
    return db.close();
  }
  if (command === "ingest") {
    const wanted = args.length ? args : [...INGESTERS];
    if (wanted.some((w) => !INGESTERS.includes(w as IngesterId))) throw new Error(`Unknown source. Choose from: ${INGESTERS.join(", ")}`);
    const { db } = await bootstrap(config);
    let failed = false;
    for (const id of wanted as IngesterId[]) {
      const r = await ingest(db, id, { fredApiKey: config.fredApiKey });
      failed ||= r.status === "failed";
      console.log(`${id}: ${r.status}, inserted ${r.inserted}, unchanged ${r.skipped}${r.message ? ` — ${r.message}` : ""}`);
    }
    await db.close();
    if (failed) process.exitCode = 1;
    return;
  }
  throw new Error("Usage: cli.ts migrate | seed | reset | ingest [source...]");
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
