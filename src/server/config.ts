import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));

export interface Config {
  production: boolean;
  databaseUrl?: string;
  dataDir: string;
  allowFixtures: boolean;
  autoFetch: boolean;
  liveRates: boolean;
  adminToken?: string;
  fredApiKey?: string;
  port: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === "production";
  return {
    production,
    databaseUrl: env.DATABASE_URL || undefined,
    dataDir: resolve(ROOT, env.GFI_DATA_DIR || ".data/pglite"),
    // The application ships no simulated data; only the test suite turns this on.
    allowFixtures: false,
    autoFetch: !production && env.AUTO_FETCH !== "false",
    liveRates: env.LIVE_RATES !== "false",
    adminToken: env.ADMIN_TOKEN || undefined,
    fredApiKey: env.FRED_API_KEY || undefined,
    port: Number(env.PORT || 5173),
  };
}

export function loadEnvFile(): void {
  try {
    process.loadEnvFile(resolve(ROOT, ".env"));
  } catch {
    // .env is optional
  }
}
