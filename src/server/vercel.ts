/**
 * Vercel serverless entry. Bundled by scripts/build-vercel.mjs. Production mode:
 * no migrations, seeding or ingestion happen inside a request.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { getRequestListener } from "@hono/node-server";
import { createDb } from "./db/client.ts";
import { loadConfig } from "./config.ts";
import { createApp } from "./api/app.ts";
import { setMarketCache } from "./services/market.ts";

let app: Promise<(req: Request) => Response | Promise<Response>> | undefined;

async function start() {
  const config = loadConfig({ ...process.env, NODE_ENV: "production" });
  if (!config.databaseUrl) throw new Error("DATABASE_URL is not set");
  const db = await createDb({ url: config.databaseUrl });
  // Data loaded from outside the app appears within five minutes.
  setMarketCache(5 * 60_000);
  return createApp(db, config).fetch;
}

const problem = (status: number, code: string, message: string) => Response.json({ error: { code, message } }, { status });

const listener = getRequestListener(async (request) => {
  // The router passes the original path as __path; restore it before dispatch.
  const url = new URL(request.url);
  const path = url.searchParams.get("__path");
  url.searchParams.delete("__path");
  if (path !== null && /^\/api\/?(index)?$/.test(url.pathname)) url.pathname = `/api/${path}`;
  try {
    app ??= start();
    return await (await app)(new Request(url, request));
  } catch (e) {
    app = undefined;
    console.error("[api] startup failed:", (e as Error).message);
    return problem(503, "not_configured", "The database is not configured or unreachable. Set DATABASE_URL and redeploy.");
  }
});

export default function handler(req: IncomingMessage, res: ServerResponse) {
  return listener(req, res);
}
