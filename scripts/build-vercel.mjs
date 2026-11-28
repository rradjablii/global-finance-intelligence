/** Writes Vercel's Build Output API layout: static UI plus one bundled function. */
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { build } from "esbuild";

const out = ".vercel/output";
const fn = `${out}/functions/api.func`;
rmSync(out, { recursive: true, force: true });
mkdirSync(fn, { recursive: true });
cpSync("dist", `${out}/static`, { recursive: true });

await build({
  entryPoints: ["src/server/vercel.ts"],
  outfile: `${fn}/index.mjs`,
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  // Local-only database engine and an optional native driver are never used here.
  external: ["@electric-sql/pglite", "pg-native"],
  // Some CommonJS dependencies still call require().
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  logLevel: "warning",
});

const json = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
json(`${fn}/.vc-config.json`, { runtime: "nodejs22.x", handler: "index.mjs", launcherType: "Nodejs", shouldAddHelpers: false, maxDuration: 30 });
json(`${fn}/package.json`, { type: "module" });
json(`${out}/config.json`, {
  version: 3,
  routes: [
    { src: "^/api/(.*)$", dest: "/api?__path=$1" },
    { handle: "filesystem" },
    { src: "/(.*)", dest: "/index.html" },
  ],
});
console.log("Vercel output written to .vercel/output");
