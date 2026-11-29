# Architecture

A modular monolith in one TypeScript package.

```
React UI ──HTTP/JSON──► Hono API ──► services ──► repos / SQL ──► Db adapter ──► PGlite | PostgreSQL
                           │             │
                           └──► core calculations (pure, no I/O) ◄──┘
Ingestion (CLI or local background job) ──► append-only observations
```

## Layers
| Layer | Location | Rule |
|---|---|---|
| Calculations | `src/core` | No database, network or UI; the real-return engine also runs in the browser |
| Database | `src/server/db` | Only `client.ts` knows the driver |
| Repositories | `src/server/repos` | Parameterised SQL |
| Services | `src/server/services` | Combine data and calculations |
| API | `src/server/api` | Validation (Zod), access control, errors |
| UI | `src/web` | Talks only to the API |

## Database
PGlite was chosen: real PostgreSQL semantics, file persistence, no server to manage, and the
same SQL on Neon. Its constraint is a single process, handled by a lock file.

Migrations: `001` core and observations, `002` banks and products, `003` models and research,
`004` integrity triggers, `006` price indices and forecasts, `007` consumer-loan rates and product conditions, `005` country-level rates, published liquidity ratios and product rate
history. The triggers make observations append-only and ensure fixtures are
always `simulated` and nothing else is (fixtures are used by tests only). Bank statements are versioned by publication date;
`bank_ratios` is a derived audit copy. Report generation records model runs and results.
Saved reports are immutable snapshots.

## Data flow
Provider → ingestion job → validation → new or revised rows → series selection
(latest revision) → calculations → API → UI, carrying data class throughout.

## API
`GET` health, meta, countries, countries/:iso3, banks, banks/:id, products, indicators,
observations, opportunities, risk/matrix, fx/series, compare, sources, settings, workspaces,
reports, reports/:id, reports/:id/export
`POST` calc/:name, calc/backtest, risk/stress, workspaces, workspaces/:id/items, reports,
ingest/:source, import · `PUT` settings · `DELETE` workspaces, items, reports

Errors: `{ "error": { "code", "message", "issues"? } }`. Products and observations are paginated.

## Security
Local mode: binds to loopback, rejects non-localhost host names (DNS rebinding) and
cross-origin writes. With `ADMIN_TOKEN` or in production: writes and private data need the
token. Request body limit 1 MB, security headers, per-process rate limit, no secrets in the
browser, CSV formula neutralisation, generic 500 messages.

## Future production
Vercel (static UI plus one bundled function, see DEPLOYMENT.md) with Neon through the pooled connection; ingestion and
any heavy simulation in a scheduled worker; a shared rate-limit store and real user accounts
before multi-user use. A Python quant service could sit behind the `core` interfaces later.
