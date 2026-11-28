# Deployment (future — not needed for local development)

**Status: prepared but never executed.** The Vercel entry point and the `pg` adapter have not
been run against real Vercel or Neon. Expect to debug the first deployment.

## Before going public
1. Read the "Before production" list in IMPLEMENTATION_STATUS.md.
2. Decide who may access it. Authentication is a single shared admin token; reads of public
   research data are open.

## Steps
1. **GitHub:** create a private repository and push. `.gitignore` already excludes `.env*` and `.data/`.
2. **Vercel:** import the repository. `vercel.json` sets the build, output directory and rewrites.
3. **Neon:** add it from the Vercel Marketplace (Storage → Neon).
4. **Environment variables** (Vercel project settings):
   - `DATABASE_URL` — the **pooled** connection string (host contains `-pooler`).
   - `ADMIN_TOKEN` — long random value. Without it all writes are refused.
   - `FRED_API_KEY` — optional.
   - Leave `ALLOW_FIXTURES` unset so simulated data is never served.
5. **Migrations and reference data**, from your machine with the **direct** (unpooled) string:
   ```sh
   DATABASE_URL='postgres://…' npm run db:seed
   ```
   This migrates and loads reference data only; fixtures need an explicit `ALLOW_FIXTURES=true`.
6. **Data:** `DATABASE_URL='postgres://…' npm run data:fetch`. Ingestion is refused inside web
   requests in production; schedule this command in CI or a worker (it is idempotent). A Vercel
   Cron route has not been written.
7. **Deploy.**

## Verify
- `/api/health` returns `{"ok":true,"database":"postgres"}`.
- `/api/banks` is empty until real records are imported.
- `/api/workspaces` returns 401 without the token. Enter the token under Settings.
- CSV and PDF export, and a page refresh on a deep link, work.

## Rollback and troubleshooting
- Roll back the app with Vercel's "Promote" on an earlier deployment.
- Migrations are forward-only. Take a Neon branch before migrating and restore from it if needed.
- Module resolution errors for `.ts` imports in the function are the likeliest first failure;
  bundling `api/index.ts` ahead of time is the fallback.
- Connection exhaustion: confirm the pooled string is in use.

## Self-hosting instead
`npm run build && npm start` serves UI and API. Production mode hides fixtures and requires
`ADMIN_TOKEN` for writes. Set `HOST=0.0.0.0` only behind TLS and access control.
