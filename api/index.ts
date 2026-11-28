/**
 * Vercel entry point (not yet exercised on Vercel). All /api/* requests are
 * rewritten here. Migrations run at deploy time, never inside a request.
 */
import { handle } from "hono/vercel";
import { createDb } from "../src/server/db/client.ts";
import { loadConfig } from "../src/server/config.ts";
import { createApp } from "../src/server/api/app.ts";

const config = loadConfig({ ...process.env, NODE_ENV: "production" });
if (!config.databaseUrl) throw new Error("DATABASE_URL is required in production");
const handler = handle(createApp(await createDb({ url: config.databaseUrl }), config));

export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const DELETE = handler;
