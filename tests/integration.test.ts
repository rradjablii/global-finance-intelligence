import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb, type Db } from "../src/server/db/client.ts";
import { migrate } from "../src/server/db/migrate.ts";
import { seedReference } from "../src/server/db/seed.ts";
import { seedFixtures } from "./fixtures.ts";
import { createApp } from "../src/server/api/app.ts";
import { loadConfig } from "../src/server/config.ts";
import { requiresResidency, scanOpportunitiesGlobal } from "../src/server/services/scanner.ts";
import { rateFinder } from "../src/server/services/finder.ts";
import { listProducts } from "../src/server/repos/products.ts";
import { ingest, parseCsv } from "../src/server/ingest/index.ts";
import { clearMarketCache, loadMarket, setMarketCache } from "../src/server/services/market.ts";
import { DEFAULT_ASSUMPTIONS, scanOpportunities } from "../src/server/services/opportunities.ts";
import { csvCell } from "../src/server/services/reports.ts";

let db: Db;
const count = async (table: string, d: Db = db) => (await d.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`))[0].n;

beforeAll(async () => {
  db = await createDb();
  await migrate(db);
  await seedReference(db);
  await seedFixtures(db);
});
afterAll(() => db.close());

describe("database", () => {
  it("persists across restarts, migrates once, seeds once and locks", async () => {
    const root = mkdtempSync(join(tmpdir(), "gfi-"));
    const dataDir = join(root, "db");
    try {
      let d = await createDb({ dataDir });
      expect((await migrate(d)).length).toBeGreaterThanOrEqual(4);
      await seedReference(d);
      expect(await seedFixtures(d)).toBe(true);
      await d.query("INSERT INTO workspaces (id, user_id, name) VALUES ('w1','local','Kept')");
      const products = await count("financial_products", d);
      await d.close();

      d = await createDb({ dataDir });
      expect(await migrate(d)).toEqual([]);
      await seedReference(d);
      expect(await seedFixtures(d)).toBe(false);
      expect(await count("financial_products", d)).toBe(products);
      expect((await d.query("SELECT name FROM workspaces WHERE id = 'w1'"))[0].name).toBe("Kept");
      await d.close();

      // A live process holding the lock blocks a second opener; a stale one does not.
      writeFileSync(`${dataDir}.lock`, String(process.ppid));
      await expect(createDb({ dataDir })).rejects.toThrow(/in use/);
      writeFileSync(`${dataDir}.lock`, "999999999");
      await (await createDb({ dataDir })).close();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it("detects an edited migration", async () => {
    const d = await createDb();
    await migrate(d);
    await d.query("UPDATE schema_migrations SET checksum = 'x' WHERE name = '001_core.sql'");
    await expect(migrate(d)).rejects.toThrow(/edited/);
    await d.close();
  });
  it("rolls back a failed transaction", async () => {
    const before = await count("workspaces");
    await expect(db.tx(async (q) => {
      await q.query("INSERT INTO workspaces (id, user_id, name) VALUES ('tx','local','x')");
      throw new Error("boom");
    })).rejects.toThrow("boom");
    expect(await count("workspaces")).toBe(before);
  });
  it("keeps observations append-only", async () => {
    await expect(db.query("UPDATE economic_observations SET value = 0")).rejects.toThrow(/append-only/);
    await expect(db.query("DELETE FROM exchange_rates")).rejects.toThrow(/append-only/);
  });
  it("cannot label fixtures as verified, or real sources as simulated", async () => {
    const insert = (source: string, cls: string) =>
      db.query(
        `INSERT INTO economic_observations (indicator_code, country_iso3, value, unit, period_end, published_at, source_id, data_class, verification_status)
         VALUES ('inflation','USA',1,'%','2001-12-31','2002-01-01',$1,$2,'verified')`,
        [source, cls],
      );
    await expect(insert("fixtures", "verified_official")).rejects.toThrow(/simulated/);
    await expect(insert("manual", "simulated")).rejects.toThrow(/fixture/);
    expect(await count("banks WHERE data_class <> 'simulated'")).toBe(0);
    expect(await count("banks WHERE name NOT LIKE 'SIM %'")).toBe(0);
  });
  it("filters and paginates products with parameters, not string concatenation", async () => {
    const page = await listProducts(db, { includeSimulated: true, category: "term_deposit", limit: 5 });
    expect(page.items).toHaveLength(5);
    expect(page.total).toBeGreaterThan(5);
    expect((await listProducts(db, { includeSimulated: true, search: "'; DROP TABLE banks; --" })).total).toBe(0);
    expect((await listProducts(db, { includeSimulated: true, search: "%" })).total).toBe(0);
    expect((await listProducts(db, { includeSimulated: false })).total).toBe(0);
    expect(await count("banks")).toBeGreaterThan(0);
  });
});

describe("opportunity scanner", () => {
  const scan = (over = {}) => scanOpportunities(db, { ...DEFAULT_ASSUMPTIONS, ...over });
  it("produces explained, flagged, ordered rankings", async () => {
    const r = await scan();
    const top = r.rankings.riskAdjusted;
    expect(top.length).toBeGreaterThan(5);
    expect(top.every((o) => o.why.length && o.containsSimulated && o.confidence <= 0.3)).toBe(true);
    expect(top.map((o) => o.riskAdjusted)).toEqual(top.map((o) => o.riskAdjusted).sort((a, b) => b - a));
    expect(r.rankings.deposits.every((o) => o.depositInsured === "yes" && !o.promotional)).toBe(true);
    expect(r.rankings.spreads.every((o) => o.warnings[0].includes("not guaranteed"))).toBe(true);
    expect(r.cipChecked.every((o) => o.warnings[0].includes("NOT an executable"))).toBe(true);
    expect(r.excluded.every((e) => e.reason)).toBe(true);
  });
  it("respects eligibility, tax and amount limits", async () => {
    const strict = await scan({ eligibleOnly: true });
    expect(strict.rankings.highestReturn.every((o) => o.eligibility === "eligible")).toBe(true);
    const gross = (await scan()).rankings.highestReturn[0];
    const taxed = (await scan({ taxRate: 0.5 })).rankings.highestReturn.find((o) => o.id === gross.id);
    if (taxed) expect(taxed.netReturn).toBeLessThan(gross.netReturn);
    expect((await scan({ amount: 1 })).excluded.some((e) => e.reason.includes("below minimum"))).toBe(true);
  });
  it("produces nothing without data", async () => {
    const r = await scan({ includeSimulated: false });
    expect(Object.values(r.rankings).every((list) => list.length === 0)).toBe(true);
  });
});

describe("real-return context", () => {
  const get = async (query: string) => {
    const app = createApp(db, { ...loadConfig({}), allowFixtures: true, liveRates: false });
    const r = await app.request(`http://localhost/api/real-return/context?${query}`);
    return { status: r.status, body: (await r.json()) as any };
  };
  it("reports sources and gaps, and never offers a policy rate as a deposit rate", async () => {
    const { status, body } = await get("base=USD&residence=USA&destinations=DEU,AZE");
    expect(status).toBe(200);
    const [de, az] = body.destinations;
    expect(de.depositRates.every((d: any) => ["National average", "Bank offer", "Government security"].includes(d.kind))).toBe(true);
    expect(de.spot).toMatchObject({ status: "Historical", frequency: "Month-end" });
    expect(az.spot).toBeNull(); // no exchange history in the fixtures
    const rating = de.indicators.find((i: any) => i.label === "Sovereign credit rating");
    expect(rating).toMatchObject({ value: null, status: "Unavailable" });
    expect(body.base.cpi.latest).toBeNull();
  });
  it("validates the request", async () => {
    expect((await get("base=USD&residence=USA&destinations=" + Array(11).fill("DEU").join(","))).status).toBe(400);
    expect((await get("base=USD&residence=XXX&destinations=DEU")).status).toBe(400);
  });
  it("appends price index and forecast vintages without overwriting", async () => {
    let index = 100;
    const stub = (async (url: any) =>
      String(url).includes("WS_LONG_CPI")
        ? new Response(`REF_AREA,TIME_PERIOD,OBS_VALUE\nUS,2024-01,${index}\nUS,2025-01,104\nXM,2025-01,120\n`)
        : Response.json({ values: { PCPIPCH: { USA: { 2020: 1, [new Date().getUTCFullYear() + 1]: 2.5 } } } })) as typeof fetch;
    expect(await ingest(db, "cpi", { fetch: stub })).toMatchObject({ inserted: 3 });
    expect(await ingest(db, "cpi", { fetch: stub })).toMatchObject({ inserted: 0, skipped: 3 });
    index = 101;
    expect(await ingest(db, "cpi", { fetch: stub })).toMatchObject({ inserted: 1 });
    expect(await count("price_indices")).toBe(4);
    await expect(db.query("DELETE FROM price_indices")).rejects.toThrow(/append-only/);
    // Past years are not forecasts and are not stored.
    expect(await ingest(db, "imf", { fetch: stub })).toMatchObject({ inserted: 1 });
    const { body } = await get("base=USD&residence=USA&destinations=USA");
    expect(body.base.cpi.latest.value).toBeCloseTo(104 / 101 - 1, 10);
    expect(body.base.cpi.forecasts).toHaveLength(1);
  });
});

describe("code deployed ahead of its migration", () => {
  it("serves the context with inflation unavailable instead of failing", async () => {
    const old = await createDb();
    await migrate(old);
    await seedReference(old);
    await old.exec("DROP TABLE price_indices; DROP TABLE inflation_forecasts");
    const r = await createApp(old, { ...loadConfig({}), liveRates: false }).request(
      "http://localhost/api/real-return/context?base=USD&residence=USA&destinations=DEU",
    );
    expect(r.status).toBe(200);
    const body = (await r.json()) as any;
    expect([body.base.cpi.latest, body.base.cpi.forecasts]).toEqual([null, []]);
    await old.close();
  });
});

describe("opportunity discovery", () => {
  const scan = (over = {}) =>
    scanOpportunitiesGlobal(db, {
      base: "USD", residence: "USA", capital: 20000, months: 12, customer: "individual", risk: "very_high", loanAmount: 20000, maxLoanRate: 0.3,
      repayment: "amortizing", spread: 0.005, taxRate: 0, accessibleOnly: false, includeSimulated: true, daily: null, ...over,
    });
  it("matches loans with deposits and never uses policy or mortgage rates as loans", async () => {
    const r = await scan();
    const all = [...r.own.offers, ...r.own.leads, ...r.borrowed.offers, ...r.borrowed.leads, ...r.misses];
    expect(all.length).toBeGreaterThan(5);
    const loanLegs = all.flatMap((o) => (o.loan ? [o.loan] : []));
    expect(loanLegs.every((l) => l.kind !== "Published average" || /consumer|lending/i.test(l.product))).toBe(true);
    expect(loanLegs.every((l) => !/home|mortgage/i.test(l.product))).toBe(true);
    expect(all.every((o) => o.why && o.wrong.length && o.verdict && o.risk.level && o.deposit.date)).toBe(true);
    const profits = r.borrowed.offers.map((o) => o.realProfit!);
    expect(profits.every((p) => p > 0)).toBe(true);
    expect(profits).toEqual([...profits].sort((a, b) => b - a));
  });
  it("respects risk tolerance, loan ceiling, access and the user's own offer", async () => {
    const cautious = await scan({ risk: "low" });
    expect([...cautious.own.offers, ...cautious.borrowed.offers].every((o) => o.risk.level === "Low")).toBe(true);
    expect((await scan({ maxLoanRate: 0 })).coverage.loanSources).toBe(0);
    const local = await scan({ accessibleOnly: true });
    expect([...local.own.offers, ...local.borrowed.offers].every((o) => o.deposit.country === "USA")).toBe(true);
    const mine = await scan({ ownLoan: { rate: 0.001, country: "USA" } });
    expect(mine.borrowed.offers.some((o) => o.loan!.kind === "Your offer")).toBe(true);
  });
  it("excludes products whose published conditions require residency elsewhere", async () => {
    expect(requiresResidency("RESIDENCY_STATUS: Account owners must be residents of Australia")).toBe(true);
    expect(requiresResidency("MIN_AGE: 18")).toBe(false);
    expect(requiresResidency(null)).toBe(false);
    const before = (await scan()).coverage;
    await db.query("UPDATE financial_products SET conditions = 'RESIDENCY_STATUS: residents only' WHERE country_iso3 = 'GBR'");
    const abroad = (await scan()).coverage;
    expect(abroad.residencyExcluded).toBeGreaterThan(0);
    expect(abroad.depositOffers).toBeLessThan(before.depositOffers);
    expect((await scan({ residence: "GBR", base: "GBP" })).coverage.residencyExcluded).toBe(0);
    await db.query("UPDATE financial_products SET conditions = NULL WHERE country_iso3 = 'GBR'");
  });
  it("finds nothing without data", async () => {
    const r = await scan({ includeSimulated: false });
    expect([r.own.offers.length, r.borrowed.offers.length]).toEqual([0, 0]);
  });
});

describe("scanner deployed ahead of its migration", () => {
  it("hides foreign bank offers when residency conditions cannot be known", async () => {
    const old = await createDb();
    await migrate(old);
    await seedReference(old);
    await seedFixtures(old);
    await old.exec("ALTER TABLE financial_products DROP COLUMN conditions; ALTER TABLE financial_products DROP COLUMN comparison_rate");
    const r = await scanOpportunitiesGlobal(old, {
      base: "USD", residence: "USA", capital: 20000, months: 12, customer: "individual", risk: "very_high", loanAmount: 20000,
      maxLoanRate: 0.3, repayment: "amortizing", spread: 0.005, taxRate: 0, accessibleOnly: false, includeSimulated: true, daily: null,
    });
    const banks = [...r.own.offers, ...r.borrowed.offers, ...r.misses].flatMap((o) => [o.deposit, o.loan]).filter((l) => l?.kind === "Bank offer");
    expect(banks.every((l) => l!.country === "USA")).toBe(true);
    expect(r.coverage.residencyExcluded).toBeGreaterThan(0);
    await old.close();
  });
});

describe("market cache", () => {
  it("shares one read until cleared, and is off by default", async () => {
    let reads = 0;
    const counting = { query: (sql: string, p?: unknown[]) => (reads++, db.query(sql, p)) } as typeof db;
    await loadMarket(counting, true);
    await loadMarket(counting, true);
    expect(reads).toBe(6);
    setMarketCache(60_000);
    try {
      reads = 0;
      await Promise.all([loadMarket(counting, true), loadMarket(counting, true)]);
      expect(reads).toBe(3);
      clearMarketCache();
      await loadMarket(counting, true);
      expect(reads).toBe(6);
    } finally {
      setMarketCache(0);
    }
  });
});

describe("carry finder", () => {
  it("ranks pairs after currency trend and answers a chosen trade", async () => {
    const run = (over = {}) => rateFinder(db, { base: "USD", basis: "policy", margin: 0.01, amount: 1000, includeSimulated: true, ...over });
    const r = await run({ borrow: "JPN", deposit: "AUS" });
    expect(r.pairs.length).toBeGreaterThan(3);
    expect(r.pairs.every((p) => p.spread > 0)).toBe(true);
    expect(r.pairs.map((p) => p.trendAdjusted)).toEqual(r.pairs.map((p) => p.trendAdjusted).sort((a, b) => b - a));
    const s = r.selected!;
    expect(s.spread).toBeCloseTo(s.deposit.rate - s.borrow.rate, 8);
    expect(s.yearlyProfit.flat).toBeCloseTo(1000 * s.spread, 8);
    expect(s.trendAdjusted).toBeLessThanOrEqual(s.spread + 1e-9);
    const usd = r.rows.find((x) => x.iso3 === "USA")!;
    expect(usd.depositInBase!.last12m).toBeCloseTo(usd.deposit!.value, 8);
    expect((await run({ includeSimulated: false })).rows.every((x) => !x.deposit || x.deposit.dataClass !== "simulated")).toBe(true);
  });
});

describe("API", () => {
  const app = () => createApp(db, { ...loadConfig({}), allowFixtures: true, liveRates: false });
  const send = (path: string, method = "GET", body?: unknown, headers: Record<string, string> = {}, base = "http://localhost") =>
    app().request(`${base}/api${path}`, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });

  it.each(["/health", "/meta", "/countries", "/countries/DEU", "/banks", "/banks/sim-de-1", "/products", "/indicators", "/observations?limit=5", "/opportunities", "/risk/matrix", "/sources", "/workspaces", "/reports", "/settings", "/compare?type=country&ids=USA,DEU", "/fx/series?base=USD&quote=EUR"])(
    "GET %s",
    async (path) => expect((await send(path)).status).toBe(200),
  );

  it("never gives a precise score to a market without data", async () => {
    const { items } = (await (await send("/countries")).json()) as any;
    const empty = items.find((c: any) => c.iso3 === "AZE");
    expect([empty.score.score, empty.tier]).toEqual([null, "D"]);
    // Fixtures alone never raise a coverage tier.
    expect(items.every((c: any) => c.tier === "D")).toBe(true);
  });
  it("validates input with consistent errors", async () => {
    for (const [path, method, body] of [["/products?limit=100000", "GET"], ["/calc/loan", "POST", { principal: -5 }], ["/opportunities?taxRate=2", "GET"], ["/countries?weights=nope", "GET"]] as const) {
      const r = await send(path, method, body);
      expect(r.status).toBe(400);
      expect(((await r.json()) as any).error.message).toBeTruthy();
    }
    expect((await send("/countries/XXX")).status).toBe(404);
    expect((await send("/calc/constructor", "POST", {})).status).toBe(404);
  });
  it("calculates and backtests", async () => {
    const r = (await (await send("/calc/loan", "POST", { principal: 100000, annualRate: 0.06, months: 60 })).json()) as any;
    expect(r.monthlyPayment).toBe(1933.28);
    const b = (await (await send("/calc/backtest", "POST", { base: "USD", foreign: "AUD" })).json()) as any;
    expect(b.containsSimulated).toBe(true);
    expect(b.months).toBeGreaterThan(100);
    const stress = (await (await send("/risk/stress", "POST", { scenarioIds: ["fx_down_10", "recession"] })).json()) as any;
    expect(stress.results[0].byScenario).toHaveLength(2);
  });
  it("saves research and exports a complete report", async () => {
    expect((await send("/workspaces/default/items", "POST", { type: "country", id: "USA", label: "United States" })).status).toBe(201);
    expect((await send("/workspaces/default/items", "POST", { type: "bank", id: "sim-us-1", label: "Bank" })).status).toBe(201);
    const { id } = (await (await send("/reports", "POST", { title: "Türkiye → test", workspaceId: "default" })).json()) as any;
    const report = (await (await send(`/reports/${id}`)).json()) as any;
    const headings = report.content.sections.map((s: any) => s.heading);
    for (const h of ["Executive summary", "Methodology", "Risks", "Limitations", "Sources", "Data timestamps"]) expect(headings).toContain(h);
    expect(report.content.containsSimulated).toBe(true);
    expect(await count("model_results")).toBe(2);
    const csv = await (await send(`/reports/${id}/export?format=csv`)).text();
    expect(csv).toContain("SIMULATED");
    const pdf = new Uint8Array(await (await send(`/reports/${id}/export?format=pdf`)).arrayBuffer());
    expect(new TextDecoder().decode(pdf.slice(0, 5))).toBe("%PDF-");
  });
  it("neutralises spreadsheet formulas but keeps negative numbers", () => {
    expect(csvCell("=HYPERLINK(1)")).toBe('"\'=HYPERLINK(1)"');
    expect(csvCell(-5)).toBe('"-5"');
    expect(csvCell('a"b')).toBe('"a""b"');
  });
  it("is local-only without a token and refuses cross-origin writes", async () => {
    expect((await send("/health", "GET", undefined, {}, "http://evil.example")).status).toBe(403);
    expect((await send("/workspaces", "POST", { name: "x" }, { origin: "http://evil.example", host: "localhost" })).status).toBe(403);
  });
  it("never enables simulated data outside tests", async () => {
    expect(loadConfig({}).allowFixtures).toBe(false);
    expect(loadConfig({ NODE_ENV: "production", ALLOW_FIXTURES: "true" }).allowFixtures).toBe(false);
    const clean = await createDb();
    await migrate(clean);
    await seedReference(clean);
    for (const table of ["banks", "financial_products", "economic_observations", "exchange_rates", "forward_rates"])
      expect(await count(table, clean)).toBe(0);
    await clean.close();
  });
  it("requires the admin token in production and hides fixtures", async () => {
    const prod = createApp(db, loadConfig({ NODE_ENV: "production", ADMIN_TOKEN: "s3cret" }));
    const get = (path: string, token?: string) => prod.request(`https://gfi.example/api${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
    expect((await get("/workspaces")).status).toBe(401);
    expect((await get("/workspaces", "wrong")).status).toBe(401);
    expect((await get("/workspaces", "s3cret")).status).toBe(200);
    expect(((await (await get("/banks?simulated=1")).json()) as any).items).toEqual([]);
    expect((await prod.request("https://gfi.example/api/ingest/ecb", { method: "POST", headers: { authorization: "Bearer s3cret" } })).status).toBe(400);
    const untokened = createApp(db, loadConfig({ NODE_ENV: "production" }));
    expect((await untokened.request("https://gfi.example/api/workspaces", { method: "POST" })).status).toBe(401);
  });
  it("imports manual records only with provenance", async () => {
    const record = { indicator: "inflation", country: "AZE", value: 4.2, periodEnd: "2025-12-31", publishedAt: "2026-02-01", dataClass: "verified_official", sourceUrl: "https://example.org/doc" };
    expect((await send("/import", "POST", { observations: [{ ...record, sourceUrl: undefined }] })).status).toBe(400);
    expect((await send("/import", "POST", { observations: [{ ...record, sourceUrl: "javascript:alert(1)" }] })).status).toBe(400);
    expect((await send("/import", "POST", { observations: [{ ...record, dataClass: "simulated" }] })).status).toBe(400);
    expect(((await (await send("/import", "POST", { observations: [record] })).json()) as any).observations).toBe(1);
    const market = await loadMarket(db, true);
    expect(market.latest("AZE", "inflation")).toMatchObject({ value: 4.2, dataClass: "verified_official" });
  });
});

describe("ingestion (stubbed providers)", () => {
  let value = 3.5;
  const stub = (async (url: any) => {
    const u = String(url);
    if (u.includes("bis.org")) return new Response(`REF_AREA,TIME_PERIOD,OBS_VALUE,TITLE\nUS,2025-01,${value},"Rates, US"\nUS,2025-02,4,x\n`);
    return new Response("down", { status: 503 });
  }) as typeof fetch;

  it("is idempotent and preserves revisions", async () => {
    expect(await ingest(db, "bis", { fetch: stub })).toMatchObject({ status: "succeeded", inserted: 2 });
    expect(await ingest(db, "bis", { fetch: stub })).toMatchObject({ inserted: 0, skipped: 2 });
    value = 3.25;
    expect(await ingest(db, "bis", { fetch: stub })).toMatchObject({ inserted: 1 });
    const rows = await db.query("SELECT rate FROM interest_rate_observations WHERE source_id = 'bis_policy' AND period_end = '2025-01-31' ORDER BY id");
    expect(rows.map((r) => r.rate)).toEqual([0.035, 0.0325]);
  });
  it("replaces the simulated series entirely once real data exists", async () => {
    const series = (await loadMarket(db, true)).rateSeries("USD", "policy");
    expect(series.map((p) => p.dataClass)).toEqual(["verified_official", "verified_official"]);
    expect(series[0].value).toBe(0.0325);
  });
  it("fails and skips gracefully", async () => {
    expect(await ingest(db, "ecb", { fetch: stub })).toMatchObject({ status: "failed" });
    expect(await ingest(db, "fred", {})).toMatchObject({ status: "skipped" });
    expect((await db.query("SELECT status FROM data_ingestion_jobs ORDER BY id DESC LIMIT 1"))[0].status).toBe("failed");
  });
  it("parses quoted CSV", () => {
    expect(parseCsv('a,b\n"x,""y""",2\n')).toEqual([{ a: 'x,"y"', b: "2" }]);
  });
});
