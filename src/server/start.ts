/** Self-hosted production server: API plus the built UI from dist/. */
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { relative, resolve } from "node:path";
import { loadConfig, loadEnvFile, ROOT } from "./config.ts";
import { bootstrap } from "./bootstrap.ts";
import { createApp } from "./api/app.ts";

loadEnvFile();
const config = loadConfig();
const { db } = await bootstrap(config);
const dist = relative(process.cwd(), resolve(ROOT, "dist")) || ".";

const app = new Hono();
app.route("/", createApp(db, config));
app.use("*", serveStatic({ root: dist }));
app.get("*", serveStatic({ path: `${dist}/index.html` }));

const server = serve({ fetch: app.fetch, port: config.port, hostname: process.env.HOST || "127.0.0.1" }, (i) => console.log(`Listening on ${i.address}:${i.port}`));
for (const signal of ["SIGINT", "SIGTERM"] as const)
  process.on(signal, async () => {
    server.close();
    await db.close();
    process.exit(0);
  });
