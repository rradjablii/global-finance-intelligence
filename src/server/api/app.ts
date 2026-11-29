import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { randomUUID, timingSafeEqual, createHash } from "node:crypto";
import { z, ZodError } from "zod";
import type { Db } from "../db/client.ts";
import type { Config } from "../config.ts";
import * as S from "./schemas.ts";
import { countrySummaries, assessments, listCountryRows } from "../services/countries.ts";
import { bankSummaries, peerMedians } from "../services/banks.ts";
import { clearMarketCache, loadMarket } from "../services/market.ts";
import { listProducts } from "../repos/products.ts";
import { scanOpportunities } from "../services/opportunities.ts";
import { rateFinder } from "../services/finder.ts";
import { realReturnContext } from "../services/realreturn.ts";
import { ecbDaily } from "../services/spot.ts";
import { scanOpportunitiesGlobal } from "../services/scanner.ts";
import { riskMatrix, stressOpportunities } from "../services/risk.ts";
import { buildReport, toCsv, toPdf } from "../services/reports.ts";
import { ingest, INGESTERS, type IngesterId } from "../ingest/index.ts";
import { importRecords, importSchema } from "../ingest/manual.ts";
import { MODELS } from "../../core/scoring.ts";
import { RATIO_DEFINITIONS } from "../../core/ratios.ts";
import { SCENARIOS } from "../../core/stress.ts";
import { amortize, aprToApy, apyToApr, depositReturn, interestSpread } from "../../core/interest.ts";
import { carryTrade, coveredInterestParity, theoreticalForward } from "../../core/fx.ts";
import * as stats from "../../core/stats.ts";
import { simulateCarry } from "../../core/montecarlo.ts";
import { backtestCarry } from "../../core/backtest.ts";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const same = (a: string, b: string) => timingSafeEqual(createHash("sha256").update(a).digest(), createHash("sha256").update(b).digest());

/** Fixed-window limiter. Per process only; use a shared store in production. */
function rateLimit(max: number, windowMs: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (key: string) => {
    const now = Date.now();
    if (hits.size > 5000) hits.clear();
    let h = hits.get(key);
    if (!h || h.reset < now) hits.set(key, (h = { n: 0, reset: now + windowMs }));
    if (++h.n > max) throw new HTTPException(429, { message: "Too many requests; try again shortly" });
  };
}

async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T>> {
  let json: unknown;
  try {
    json = await c.req.json();
  } catch {
    throw new HTTPException(400, { message: "Request body must be JSON" });
  }
  return schema.parse(json);
}
const notFound = () => new HTTPException(404, { message: "Not found" });

export function createApp(db: Db, config: Config) {
  const app = new Hono().basePath("/api");
  const heavy = rateLimit(120, 60_000);
  const jobs = new Set<string>();
  const client = (c: Context) => c.req.header("x-forwarded-for")?.split(",")[0] ?? "local";
  const sim = (c: Context) => config.allowFixtures && c.req.query("simulated") !== "0";

  app.use(secureHeaders());
  app.use(bodyLimit({ maxSize: 1024 * 1024 }));

  // Access control. Without ADMIN_TOKEN the API serves this machine only.
  app.use(async (c, next) => {
    const method = c.req.method;
    const url = new URL(c.req.url);
    const origin = c.req.header("origin");
    if (origin && method !== "GET" && new URL(origin).host !== (c.req.header("host") ?? url.host))
      throw new HTTPException(403, { message: "Cross-origin request refused" });
    if (!config.production && !config.adminToken && !LOCAL_HOSTS.has(url.hostname))
      throw new HTTPException(403, { message: "Local development API: use localhost" });
    const privatePath = /^\/api\/(workspaces|reports|settings|import|ingest)/.test(url.pathname);
    const mutation = method !== "GET" && !/^\/api\/(calc|risk\/stress)/.test(url.pathname);
    if (config.adminToken || config.production) {
      if (privatePath || mutation) {
        const token = c.req.header("authorization")?.replace(/^Bearer /, "") ?? "";
        if (!config.adminToken || !same(token, config.adminToken)) throw new HTTPException(401, { message: "Admin token required" });
      }
    }
    await next();
  });

  app.onError((err, c) => {
    if (err instanceof ZodError)
      return c.json({ error: { code: "invalid_request", message: "Validation failed", issues: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })) } }, 400);
    if (err instanceof HTTPException) return c.json({ error: { code: "request_error", message: err.message } }, err.status);
    if (err instanceof RangeError) return c.json({ error: { code: "invalid_input", message: err.message } }, 400);
    const pgCode = (err as any).code;
    if (typeof pgCode === "string" && /^(23|P0)/.test(pgCode))
      return c.json({ error: { code: "constraint", message: "The record conflicts with a data integrity rule (unknown reference, duplicate or provenance violation)" } }, 409);
    console.error(`[api] ${c.req.method} ${c.req.path}:`, err.message);
    return c.json({ error: { code: "internal", message: "Internal server error" } }, 500);
  });
  app.notFound((c) => c.json({ error: { code: "not_found", message: "Unknown endpoint" } }, 404));

  app.get("/health", (c) => c.json({ ok: true, database: db.kind }));

  app.get("/meta", async (c) => {
    const counts = await db.query<{ data_class: string; n: number }>(
      `SELECT data_class, count(*)::int AS n FROM (
         SELECT data_class FROM economic_observations UNION ALL SELECT data_class FROM interest_rate_observations
         UNION ALL SELECT data_class FROM exchange_rates) x GROUP BY data_class`,
    );
    const currencies = await db.query("SELECT code, name FROM currencies ORDER BY code");
    const countries = (await listCountryRows(db)).map((x) => ({ iso3: x.iso3, name: x.name, currency: x.currency_code, region: x.region_code, regionName: x.region_name }));
    return c.json({
      database: db.kind, production: config.production, allowFixtures: config.allowFixtures, authRequired: !!config.adminToken || config.production,
      fredConfigured: !!config.fredApiKey, observationCounts: counts, currencies, countries,
      models: MODELS, ratioDefinitions: RATIO_DEFINITIONS, scenarios: SCENARIOS,
      indicators: await db.query("SELECT code, name, unit, category FROM economic_indicators ORDER BY category, code"),
    });
  });

  const weightsFrom = (c: Context) => {
    const raw = c.req.query("weights");
    if (!raw) return undefined;
    try {
      return S.weightsSchema.parse(JSON.parse(raw));
    } catch {
      throw new HTTPException(400, { message: "weights must be a JSON object of non-negative numbers" });
    }
  };

  app.get("/countries", async (c) => c.json({ items: await countrySummaries(db, sim(c), weightsFrom(c)) }));

  app.get("/countries/:iso3", async (c) => {
    const iso3 = c.req.param("iso3").toUpperCase();
    const summary = (await countrySummaries(db, sim(c), weightsFrom(c))).find((x) => x.iso3 === iso3);
    if (!summary) throw notFound();
    const market = await loadMarket(db, sim(c));
    const indicators = await db.query<{ code: string; name: string; unit: string; category: string }>("SELECT code, name, unit, category FROM economic_indicators ORDER BY category, code");
    const series = indicators.map((i) => ({ ...i, points: market.series(iso3, i.code) }));
    const rates = ["policy", "interbank_3m", "deposit_avg", "lending_avg"].map((type) => ({ type, points: market.rateSeries(summary.currency_code, type, iso3) }));
    const base = summary.currency_code === "USD" ? "EUR" : "USD";
    const insurance = (await db.query("SELECT * FROM deposit_insurance_systems WHERE country_iso3 = $1", [iso3]))[0] ?? null;
    const sovereign = await db.query("SELECT * FROM sovereign_securities WHERE country_iso3 = $1 AND ($2 OR data_class <> 'simulated') ORDER BY tenor_months", [iso3, sim(c)]);
    const banks = (await bankSummaries(db, sim(c))).filter((b) => b.country_iso3 === iso3).map(({ years: _y, ...b }) => b);
    return c.json({ summary, assessments: assessments(summary), series, rates, fxHistory: { base, quote: summary.currency_code, points: market.cross(base, summary.currency_code) }, insurance, sovereign, banks });
  });

  app.get("/banks", async (c) => c.json({ items: (await bankSummaries(db, sim(c), weightsFrom(c))).map(({ years: _y, ...b }) => b) }));

  app.get("/banks/:id", async (c) => {
    const all = await bankSummaries(db, sim(c), weightsFrom(c));
    const bank = all.find((b) => b.id === c.req.param("id"));
    if (!bank) throw notFound();
    const products = (await listProducts(db, { includeSimulated: sim(c), bankId: bank.id, limit: 200 })).items;
    return c.json({ bank, peers: peerMedians(all, bank), products });
  });

  app.get("/products", async (c) => {
    const f = S.productQuery.parse(c.req.query());
    return c.json({ ...(await listProducts(db, { ...f, includeSimulated: sim(c) })), limit: f.limit, offset: f.offset });
  });

  app.get("/indicators", async (c) => c.json({ items: await db.query("SELECT * FROM economic_indicators ORDER BY code") }));

  app.get("/observations", async (c) => {
    const f = S.observationQuery.parse(c.req.query());
    const where = `WHERE ($1::text IS NULL OR o.country_iso3 = $1) AND ($2::text IS NULL OR o.indicator_code = $2) AND ($3 OR o.data_class <> 'simulated')`;
    const params = [f.country ?? null, f.indicator ?? null, sim(c)];
    const total = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM economic_observations o ${where}`, params))[0].n;
    const items = await db.query(
      `SELECT o.*, s.name AS source_name FROM economic_observations o JOIN data_sources s ON s.id = o.source_id ${where}
       ORDER BY o.period_end DESC, o.id DESC LIMIT $4 OFFSET $5`,
      [...params, f.limit, f.offset],
    );
    return c.json({ items, total, limit: f.limit, offset: f.offset });
  });

  const assumptions = (input: unknown, includeSimulated: boolean) => ({ ...S.assumptionsSchema.parse(input), includeSimulated });

  app.get("/opportunities", async (c) => {
    heavy(client(c));
    return c.json(await scanOpportunities(db, assumptions(c.req.query(), sim(c))));
  });

  app.get("/scanner", async (c) => {
    heavy(client(c));
    const { ownLoanRate, ownLoanCountry, ...q } = S.scanQuery.parse(c.req.query());
    const daily = config.liveRates ? await ecbDaily().catch(() => null) : null;
    const ownLoan = ownLoanRate !== undefined && ownLoanCountry ? { rate: ownLoanRate, country: ownLoanCountry } : undefined;
    return c.json(await scanOpportunitiesGlobal(db, { ...q, ownLoan, daily, includeSimulated: sim(c) }));
  });

  app.get("/real-return/context", async (c) => {
    heavy(client(c));
    const q = S.contextQuery.parse(c.req.query());
    // Daily rates are an enhancement: stored month-end rates are used if this fails.
    const daily = config.liveRates ? await ecbDaily().catch(() => null) : null;
    return c.json(await realReturnContext(db, { base: q.base, residence: q.residence, destinations: q.destinations.split(","), includeSimulated: sim(c), daily }));
  });

  app.get("/rate-finder", async (c) => {
    heavy(client(c));
    return c.json(await rateFinder(db, { ...S.finderQuery.parse(c.req.query()), includeSimulated: sim(c) }));
  });

  app.get("/risk/matrix", async (c) => c.json(await riskMatrix(db, sim(c))));
  app.post("/risk/stress", async (c) => {
    heavy(client(c));
    const b = await body(c, S.stressSchema);
    return c.json(await stressOpportunities(db, assumptions(b.assumptions, sim(c)), b.scenarioIds, b.opportunityIds));
  });

  app.get("/fx/series", async (c) => {
    const q = z.object({ base: z.string().length(3), quote: z.string().length(3) }).parse(c.req.query());
    const market = await loadMarket(db, sim(c));
    return c.json({ ...q, convention: `${q.base} per 1 ${q.quote}`, points: market.cross(q.base, q.quote), stats: market.fxStats(q.base, q.quote) });
  });

  const calculators: Record<string, (input: any) => unknown> = {
    deposit: depositReturn,
    convertRate: (i) => ({ result: i.from === "apr" ? aprToApy(i.rate, i.compounding) : apyToApr(i.rate, i.compounding) }),
    loan: amortize,
    spread: interestSpread,
    carry: carryTrade,
    forward: (i) => ({ forward: theoreticalForward(i.spot, i.domesticRate, i.foreignRate, i.years), note: "Theoretical parity value, not a quote" }),
    cip: coveredInterestParity,
    statistics: (i) => {
      const r = stats.simpleReturns(i.prices);
      const b = i.benchmark && i.benchmark.length === i.prices.length ? stats.simpleReturns(i.benchmark) : null;
      return {
        observations: i.prices.length,
        meanReturn: stats.mean(r),
        volatility: stats.annualizedVolatility(r, i.periodsPerYear),
        sharpe: stats.sharpe(r, i.riskFree, i.periodsPerYear),
        sortino: stats.sortino(r, i.riskFree, i.periodsPerYear),
        maxDrawdown: stats.maxDrawdown(i.prices),
        valueAtRisk95: stats.valueAtRisk(r),
        expectedShortfall95: stats.expectedShortfall(r),
        correlation: b ? stats.correlation(b, r) : null,
        regression: b ? stats.linearRegression(b, r) : null,
      };
    },
    montecarlo: simulateCarry,
    sensitivity: (i) => ({
      fxMoves: i.fxMoves,
      rateShifts: i.rateShifts,
      grid: i.rateShifts.map((s: number) =>
        i.fxMoves.map((m: number) => carryTrade({ investmentRate: i.investmentRate + s, borrowingRate: i.borrowingRate, years: i.years, spot: 1, endSpot: 1 + m }).netReturn),
      ),
    }),
  };

  app.post("/calc/backtest", async (c) => {
    heavy(client(c));
    const i = await body(c, S.backtestSchema);
    if (i.base === i.foreign) throw new HTTPException(400, { message: "Choose two different currencies" });
    const market = await loadMarket(db, sim(c));
    // All vintages are loaded so each decision sees only what was published by then.
    const vintages = async (ccy: string) => {
      const rows = await db.query<any>(
        `SELECT period_end AS date, published_at AS "publishedAt", rate AS value, data_class FROM interest_rate_observations
         WHERE currency_code = $1 AND rate_type = 'policy' ORDER BY period_end, published_at`,
        [ccy],
      );
      const real = rows.filter((r) => r.data_class !== "simulated");
      return real.length || !sim(c) ? real : rows;
    };
    const spot = market.cross(i.base, i.foreign);
    const domesticRate = await vintages(i.base);
    const foreignRate = await vintages(i.foreign);
    if (spot.length < 13 || !domesticRate.length || !foreignRate.length) throw new HTTPException(422, { message: "Insufficient data for this currency pair" });
    const containsSimulated = [...spot.map((s) => s.dataClass), ...domesticRate.map((r) => r.data_class), ...foreignRate.map((r) => r.data_class)].includes("simulated");
    return c.json({ ...backtestCarry({ spot, domesticRate, foreignRate, threshold: i.threshold, switchCost: i.switchCost }), containsSimulated });
  });

  app.post("/calc/:name", async (c) => {
    heavy(client(c));
    const name = c.req.param("name");
    if (!Object.hasOwn(calculators, name)) throw notFound();
    const schema = S.calcSchemas[name as keyof typeof S.calcSchemas];
    return c.json(calculators[name](await body(c, schema)) as object);
  });

  app.get("/compare", async (c) => {
    const q = z.object({ type: z.enum(["country", "bank"]), ids: z.string().max(500) }).parse(c.req.query());
    const ids = q.ids.split(",").slice(0, 6);
    const all: any[] = q.type === "country" ? await countrySummaries(db, sim(c)) : (await bankSummaries(db, sim(c))).map(({ years: _y, ...b }) => b);
    const key = q.type === "country" ? "iso3" : "id";
    return c.json({ items: ids.map((id) => all.find((x) => x[key] === id)).filter(Boolean) });
  });

  // ---- Research workspace ----
  app.get("/workspaces", async (c) => {
    const items = await db.query<any>("SELECT * FROM workspaces ORDER BY created_at");
    const saved = await db.query<any>("SELECT * FROM saved_research ORDER BY created_at");
    return c.json({ items: items.map((w) => ({ ...w, items: saved.filter((s) => s.workspace_id === w.id) })) });
  });
  app.post("/workspaces", async (c) => {
    const w = await body(c, S.workspaceSchema);
    const id = randomUUID();
    await db.query("INSERT INTO workspaces (id, user_id, name, notes) VALUES ($1, 'local', $2, $3)", [id, w.name, w.notes]);
    return c.json({ id }, 201);
  });
  app.delete("/workspaces/:id", async (c) => {
    if (c.req.param("id") === "default") throw new HTTPException(400, { message: "The default workspace cannot be deleted" });
    await db.query("DELETE FROM workspaces WHERE id = $1", [c.req.param("id")]);
    return c.body(null, 204);
  });
  app.post("/workspaces/:id/items", async (c) => {
    const item = await body(c, S.itemSchema);
    const workspace = c.req.param("id");
    if (!(await db.query("SELECT 1 FROM workspaces WHERE id = $1", [workspace])).length) throw notFound();
    await db.tx(async (q) => {
      await q.query(
        `INSERT INTO saved_research (id, workspace_id, item_type, item_id, label, snapshot) VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (workspace_id, item_type, item_id) DO UPDATE SET label = EXCLUDED.label, snapshot = EXCLUDED.snapshot`,
        [randomUUID(), workspace, item.type, item.id, item.label, item.snapshot ? JSON.stringify(item.snapshot) : null],
      );
      if (item.type === "opportunity" && item.snapshot) {
        await q.query("INSERT INTO opportunities (id, kind, title) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING", [item.id, item.id.split(":")[0], item.label]);
        await q.query("INSERT INTO opportunity_calculations (opportunity_id, assumptions, result) VALUES ($1,$2,$3)", [
          item.id, JSON.stringify((item.snapshot as any).assumptions ?? {}), JSON.stringify(item.snapshot),
        ]);
      }
    });
    return c.json({ ok: true }, 201);
  });
  app.delete("/workspaces/:id/items/:itemId", async (c) => {
    await db.query("DELETE FROM saved_research WHERE id = $1 AND workspace_id = $2", [c.req.param("itemId"), c.req.param("id")]);
    return c.body(null, 204);
  });

  app.get("/reports", async (c) =>
    c.json({ items: await db.query("SELECT id, title, workspace_id, created_at, (content->>'containsSimulated')::boolean AS contains_simulated FROM reports ORDER BY created_at DESC") }),
  );
  app.post("/reports", async (c) => {
    const r = await body(c, S.reportSchema);
    const items = await db.query<any>(`SELECT item_type AS type, item_id AS id, label, snapshot FROM saved_research WHERE workspace_id = $1 ORDER BY created_at`, [r.workspaceId]);
    if (!items.length) throw new HTTPException(400, { message: "The workspace has no saved items" });
    const content = await buildReport(db, r.title, items, sim(c));
    const id = randomUUID();
    await db.query("INSERT INTO reports (id, workspace_id, title, content) VALUES ($1,$2,$3,$4)", [id, r.workspaceId, r.title, JSON.stringify(content)]);
    return c.json({ id }, 201);
  });
  const report = async (id: string) => {
    const row = (await db.query<any>("SELECT * FROM reports WHERE id = $1", [id]))[0];
    if (!row) throw notFound();
    return row;
  };
  app.get("/reports/:id", async (c) => c.json(await report(c.req.param("id"))));
  app.get("/reports/:id/export", async (c) => {
    const r = await report(c.req.param("id"));
    const format = z.enum(["csv", "pdf"]).parse(c.req.query("format"));
    const filename = `${r.title.replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 60) || "report"}.${format}`;
    c.header("content-disposition", `attachment; filename="${filename}"`);
    if (format === "csv") return c.body("﻿" + toCsv(r.content), 200, { "content-type": "text/csv; charset=utf-8" });
    return c.body((await toPdf(r.content)) as Uint8Array<ArrayBuffer>, 200, { "content-type": "application/pdf" });
  });
  app.delete("/reports/:id", async (c) => {
    await db.query("DELETE FROM reports WHERE id = $1", [c.req.param("id")]);
    return c.body(null, 204);
  });

  app.get("/settings", async (c) => {
    const row = (await db.query<any>("SELECT preferences FROM user_preferences WHERE user_id = 'local'"))[0];
    return c.json(row?.preferences ?? {});
  });
  app.put("/settings", async (c) => {
    const prefs = await body(c, S.settingsSchema);
    await db.query(
      `INSERT INTO user_preferences (user_id, preferences) VALUES ('local', $1)
       ON CONFLICT (user_id) DO UPDATE SET preferences = EXCLUDED.preferences, updated_at = now()`,
      [JSON.stringify(prefs)],
    );
    return c.json(prefs);
  });

  // ---- Data sources & ingestion ----
  app.get("/sources", async (c) =>
    c.json({
      providers: await db.query("SELECT * FROM data_providers ORDER BY id"),
      sources: await db.query("SELECT * FROM data_sources ORDER BY id"),
      jobs: await db.query("SELECT * FROM data_ingestion_jobs ORDER BY id DESC LIMIT 30"),
      running: [...jobs],
    }),
  );
  app.post("/ingest/:source", async (c) => {
    heavy(client(c));
    const requested = c.req.param("source") as IngesterId | "all";
    const wanted = requested === "all" ? [...INGESTERS] : [requested];
    if (!wanted.every((w) => INGESTERS.includes(w))) throw notFound();
    if (config.production) throw new HTTPException(400, { message: "Run ingestion with the CLI or a scheduled worker, not inside a web request" });
    if (wanted.every((w) => jobs.has(w))) throw new HTTPException(409, { message: "Already running" });
    const queue = wanted.filter((w) => !jobs.has(w));
    queue.forEach((w) => jobs.add(w));
    // Local long-lived process: run in the background, in order, and let the UI poll.
    void (async () => {
      for (const id of queue) {
        try {
          const r = await ingest(db, id, { fredApiKey: config.fredApiKey });
          console.log(`[ingest] ${id}: ${r.status} (+${r.inserted})${r.message ? ` ${r.message}` : ""}`);
        } catch (e) {
          console.error(`[ingest] ${id}: ${(e as Error).message}`);
        } finally {
          jobs.delete(id);
        }
      }
    })();
    return c.json({ started: queue }, 202);
  });
  app.post("/import", async (c) => {
    const result = await importRecords(db, await body(c, importSchema));
    clearMarketCache();
    return c.json(result, 201);
  });

  return app;
}

