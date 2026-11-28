/** One process: API (Hono + PGlite) and the Vite dev server for the UI. */
import { createServer } from "node:http";
import { getRequestListener } from "@hono/node-server";
import { createServer as createVite } from "vite";
import { loadConfig, loadEnvFile, ROOT } from "./config.ts";
import { bootstrap } from "./bootstrap.ts";
import { createApp } from "./api/app.ts";

loadEnvFile();
const config = loadConfig();

try {
  const { db, applied, seeded } = await bootstrap(config);
  if (applied.length) console.log(`[db] applied ${applied.length} migration(s)`);
  if (seeded) console.log("[db] seeded SIMULATED development fixtures");

  const api = getRequestListener(createApp(db, config).fetch);
  const server = createServer();
  const vite = await createVite({ root: ROOT, server: { middlewareMode: true, hmr: { server } }, appType: "spa" });
  server.on("request", (req, res) => (req.url?.startsWith("/api/") ? api(req, res) : vite.middlewares(req, res)));
  server.on("error", async (e) => {
    console.error(`[dev] ${e.message}`);
    await db.close();
    process.exit(1);
  });
  server.listen(config.port, "127.0.0.1", () => console.log(`\n  Global Financial Intelligence → http://localhost:${config.port}\n`));

  let closing = false;
  const stop = async () => {
    if (closing) return;
    closing = true;
    server.close();
    await vite.close();
    await db.close();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
} catch (e) {
  console.error(`[dev] failed to start: ${(e as Error).message}`);
  process.exit(1);
}
