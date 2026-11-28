# Global Financial Intelligence

*Where Capital Finds Its Opportunity.*

A local-first financial research platform: country, bank and product intelligence, an
opportunity scanner, risk and stress analysis, a quantitative lab and exportable reports.

> **Out of the box every bank, product and market value is SIMULATED.** Bank names are
> fictional and start with `SIM`. Optional ingestion adds real macro, FX and policy-rate
> data. Nothing here is investment advice, a credit rating or an offer.

## Quick start

Requires Node.js 22 or newer.

```sh
npm install
npm run dev          # http://localhost:5173
npm run data:fetch   # optional real data; stop the dev server first (or use the Data sources page)
```

No accounts, API keys or database server are needed. Data persists in `.data/`.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | API and UI in one process |
| `npm test` | Unit and integration tests |
| `npm run typecheck` | TypeScript check |
| `npm run build` | Type check and build the UI to `dist/` |
| `npm start` | Self-hosted production server (build first) |
| `npm run db:migrate` / `db:seed` / `db:reset` | Database maintenance |
| `npm run data:fetch [worldbank ecb bis fred]` | Ingest public data |

## Structure

```
src/core/     pure calculations (no I/O): interest, FX, statistics, ratios, scoring, stress, backtest
src/server/   db (adapter, migrations, seed), repos, services, ingest, api
src/web/      React UI (pages, components)
src/shared/   reference data
tests/        calculation and integration tests
api/          Vercel entry point (untested)
```

Stack: TypeScript, React 19, Vite, Tailwind 4, ECharts, MapLibre (offline map), Hono, Zod,
decimal.js, PGlite (PostgreSQL in WebAssembly), pdf-lib, Vitest. UI components are
hand-written; shadcn/ui was not needed.

## Documentation

[Local development](LOCAL_DEVELOPMENT.md) · [Architecture](ARCHITECTURE.md) ·
[Financial methodology](FINANCIAL_METHODOLOGY.md) · [Data sources](DATA_SOURCES.md) ·
[Deployment (later)](DEPLOYMENT.md) · [Implementation status](IMPLEMENTATION_STATUS.md)
