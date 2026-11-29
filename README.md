# Global Financial Intelligence

*Where Capital Finds Its Opportunity.*

A local-first financial research platform: country, bank and product intelligence, an
opportunity scanner, risk and stress analysis, a quantitative lab, a real-return and carry engine, automatic deposit and borrow-and-deposit
discovery, and exportable reports.

> All values come from public official or bank-published sources; the app contains no
> simulated data. Coverage is partial and uneven (see DATA_SOURCES.md). Nothing
> here is investment advice, a credit rating or an offer.

## Quick start

Requires Node.js 22 or newer.

```sh
npm install
npm run dev          # http://localhost:5173
```

The first start fetches public data in the background (a few minutes, longer on a slow
connection because the EU bank files are large). Reload when it finishes. No accounts or
database server are needed; a free `FRED_API_KEY` in `.env` adds yields, 3-month rates and
US Treasuries. Data persists in `.data/`.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | API and UI in one process |
| `npm test` | Unit and integration tests |
| `npm run typecheck` | TypeScript check |
| `npm run build` | Type check and build the UI to `dist/` |
| `npm start` | Self-hosted production server (build first) |
| `npm run db:migrate` / `db:seed` / `db:reset` | Database maintenance |
| `npm run data:fetch [worldbank ecb bis bisfx cpi imf ecbrates fred fdic eba apra cdr]` | Refresh public data |

## Structure

```
src/core/     pure calculations (no I/O): interest, FX, statistics, ratios, scoring, stress, backtest
src/server/   db (adapter, migrations, seed), repos, services, ingest, api
src/web/      React UI (pages, components)
src/shared/   reference data
tests/        calculation and integration tests
scripts/      Vercel build
```

Stack: TypeScript, React 19, Vite, Tailwind 4, ECharts, MapLibre (offline map), Hono, Zod,
decimal.js, PGlite (PostgreSQL in WebAssembly), pdf-lib, Vitest. UI components are
hand-written; shadcn/ui was not needed.

## Documentation

[Local development](LOCAL_DEVELOPMENT.md) · [Architecture](ARCHITECTURE.md) ·
[Financial methodology](FINANCIAL_METHODOLOGY.md) · [Data sources](DATA_SOURCES.md) ·
[Deployment (later)](DEPLOYMENT.md)
