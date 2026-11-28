import type { Config } from "./config.ts";
import { createDb } from "./db/client.ts";
import { migrate } from "./db/migrate.ts";
import { seedFixtures, seedReference } from "./db/seed.ts";

/** Open the database, apply migrations and seed. Safe to run repeatedly. */
export async function bootstrap(config: Config) {
  const db = await createDb({ url: config.databaseUrl, dataDir: config.dataDir });
  try {
    const applied = await migrate(db);
    await seedReference(db);
    const seeded = config.allowFixtures ? await seedFixtures(db) : false;
    return { db, applied, seeded };
  } catch (e) {
    await db.close();
    throw e;
  }
}
