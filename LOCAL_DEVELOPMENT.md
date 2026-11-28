# Local development

## Prerequisites
Node.js 22+ and npm. Built and tested with Node 24 on macOS.

## Install and run
```sh
npm install
npm run dev
```
The first start creates `.data/pglite`, applies migrations, loads reference data and then
fetches public data in the background (set `AUTO_FETCH=false` to prevent that). The server
listens on 127.0.0.1:5173 only. Refresh later from Data sources or with `npm run data:fetch`
(server stopped). Nothing refreshes on a schedule.

UI changes hot-reload. **Server changes (`src/server`, `src/core`) need a restart.**

## Configuration
Everything is optional. Copy `.env.example` to `.env` to set:

| Variable | Meaning |
|---|---|
| `PORT` | Default 5173 |
| `GFI_DATA_DIR` | Database directory, default `.data/pglite` |
| `FRED_API_KEY` | Enables FRED ingestion |
| `ADMIN_TOKEN` | Require a bearer token for writes and private data |
| `AUTO_FETCH` | `false` disables the first-run fetch |
| `DATABASE_URL` | Use external PostgreSQL instead of PGlite (not needed locally) |

## Database
- **Migrations:** numbered SQL files in `src/server/db/migrations`. They run at start-up or
  via `npm run db:migrate`. Never edit an applied file (a checksum check rejects it); add a new one.
- **Seeding:** `npm run db:seed` loads reference data only (idempotent).
- **Reset:** `npm run db:reset` deletes local data, including saved research and ingested data.
- **One process at a time:** PGlite is single-process, so a lock file stops a second one.
  Stop `npm run dev` before running `db:*` or `data:fetch`, or ingest from the Data sources page.
- **Backup:** stop the server and copy `.data/`.

## Adding verified records manually
```sh
curl -X POST http://localhost:5173/api/import -H 'content-type: application/json' -d '{
  "observations": [{ "indicator": "inflation", "country": "AZE", "value": 5.1,
    "periodEnd": "2025-12-31", "publishedAt": "2026-01-15",
    "dataClass": "verified_official", "sourceUrl": "https://example.org/the-document" }]
}'
```
Use this for bank products that have no public feed. The body may also contain `banks`, `statements` and `products`; see
`src/server/ingest/manual.ts` for fields. A source URL is mandatory and `simulated` is refused.

Test fixtures (random values, fictional banks) live in `tests/fixtures.ts` and are never loaded by
the application.

## Tests
`npm test`. Database tests use in-memory PGlite plus one temporary on-disk database; they do
not touch `.data/` and make no network calls.

## Troubleshooting
| Symptom | Fix |
|---|---|
| "Local database is in use by process N" | Stop that process. A stale lock from a dead process is cleared automatically. |
| Port in use | `PORT=5180 npm run dev` |
| "Migration … was edited" | Restore the file, or `npm run db:reset` if the data is disposable |
| Database will not open after a crash | `npm run db:reset`; if that also fails, delete `.data/` |
| Map is blank | The browser needs WebGL; all values are also in the tables |
| Ingestion fails | Check connectivity; the message is on the Data sources page. Existing data is unaffected. |
