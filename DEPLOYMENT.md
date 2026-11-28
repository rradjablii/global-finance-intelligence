# Deploying to Vercel with Neon

Not needed for local development.

**What has been verified (2026-11-29):** the production build was run locally against a real
PostgreSQL server: migrations, all nine ingesters, the bundled API function behind a stand-in
for Vercel's routing, token protection, reports and exports, and the UI. **Not verified:** an
actual Vercel deployment and Neon itself.

## How it is built
`npm run build:vercel` writes [Build Output API](https://vercel.com/docs/build-output-api/v3)
files to `.vercel/output`: the static UI and one bundled function (`src/server/vercel.ts`).
`vercel.json` points Vercel at that command. Nothing else needs configuring.

## Steps
1. **Import** the GitHub repository in Vercel. Leave the framework preset and build settings as
   detected from `vercel.json`.
2. **Database:** add Neon from the project's Storage tab. Pick a region and set the function
   region (Project Settings → Functions) to the same one.
3. **Environment variables:**
   - `DATABASE_URL` — the **pooled** string (host contains `-pooler`).
   - `ADMIN_TOKEN` — long random value, for example `openssl rand -hex 32`. Without it every
     write and all saved research are refused.
   - `FRED_API_KEY` is **not** needed on Vercel; it is only used where `data:fetch` runs.
4. **Create tables and load data** from your Mac with the **direct** (not pooled) string. A
   leading space keeps the command out of shell history if `HIST_IGNORE_SPACE` is set.
   ```sh
   DATABASE_URL='postgres://…' npm run db:seed
   DATABASE_URL='postgres://…' npm run data:fetch
   ```
   `data:fetch` reads `FRED_API_KEY` from your local `.env`. Both commands are safe to repeat.
5. **Redeploy** so the function picks up the variables.

## Verify
- `/api/health` → `{"ok":true,"database":"postgres"}`.
- `/banks` and `/carry` show data.
- `/reports` asks for a token; after entering it under Settings, saving and PDF export work.

## Running it
- **Refresh data** by repeating `data:fetch`. There is no scheduled job.
- **New migrations:** run `db:seed` against the database before deploying code that needs them.
- The function caches observations for 5 minutes, so new data can take that long to appear.
- A full uncached read is about 3 MB of database transfer; watch Neon's transfer allowance.
- Pages and public API reads are open to anyone with the URL. The token protects writes, saved
  research, settings and import only. Rate limiting is per function instance.

## Troubleshooting
| Symptom | Cause |
|---|---|
| 503 `not_configured` | `DATABASE_URL` missing or unreachable; see function logs |
| 500 on every data page | Tables not created: run `db:seed` |
| Pages load but are empty | Run `data:fetch` |
| 401 when saving | Token missing or different from `ADMIN_TOKEN` |

Roll back with "Promote to Production" on an earlier deployment. Migrations are forward-only;
take a Neon branch before applying new ones.

## Self-hosting instead
`npm run build && npm start`. Set `HOST=0.0.0.0` only behind TLS and access control.

## Before publishing it widely
Check each data source's licence, including the banks' product-data terms; replace the shared
token if more than one person will write; and get the methodology and any legal obligations
around presenting financial rankings reviewed.
