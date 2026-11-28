/**
 * Optional ingestion from public providers. Idempotent: an observation is only
 * appended when new, or when its value differs from the latest stored vintage
 * (a revision). Existing rows are never modified.
 */
import type { Db, Queryable } from "../db/client.ts";
import { insertMany } from "../db/insert.ts";
import { COUNTRIES, CURRENCIES, INDICATORS } from "../../shared/reference.ts";

export type Fetch = typeof fetch;
export const INGESTERS = ["worldbank", "ecb", "bis", "fred"] as const;
export type IngesterId = (typeof INGESTERS)[number];
const SOURCE: Record<IngesterId, string> = { worldbank: "worldbank_wdi", ecb: "ecb_fx", bis: "bis_policy", fred: "fred_series" };
const today = () => new Date().toISOString().slice(0, 10);
const endOfMonth = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

async function get(f: Fetch, url: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await f(url, { signal: AbortSignal.timeout(45_000), headers: { "user-agent": "gfi-research-client" } });
      if (res.ok) return res;
      throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      // Report host only: query strings may carry API keys.
      if (attempt >= 3) throw new Error(`Request to ${new URL(url).host} failed: ${(e as Error).message}`);
    }
  }
}

export function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell.replace(/\r$/, "")); rows.push(row); row = []; cell = ""; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return body.filter((r) => r.length === head.length).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])));
}

/** Keep rows that are new or revised relative to the latest stored vintage. */
async function changed(q: Queryable, sql: string, source: string, rows: any[], key: (r: any) => string, value: (r: any) => number) {
  const stored = new Map<string, number>();
  for (const r of await q.query<{ key: string; value: number }>(sql, [source])) stored.set(r.key, r.value);
  const out: any[] = [];
  for (const r of rows) {
    const prior = stored.get(key(r));
    if (prior === undefined) out.push(r);
    else if (Math.abs(prior - value(r)) > Math.abs(prior) * 1e-9) out.push({ ...r, published_at: today() });
  }
  return out;
}

const storeEcon = async (q: Queryable, source: string, rows: any[]) =>
  insertMany(q, "economic_observations", await changed(
    q,
    `SELECT DISTINCT ON (indicator_code, country_iso3, period_end) indicator_code || ':' || country_iso3 || ':' || period_end::text AS key, value
     FROM economic_observations WHERE source_id = $1 ORDER BY indicator_code, country_iso3, period_end, published_at DESC, id DESC`,
    source, rows, (r) => `${r.indicator_code}:${r.country_iso3}:${r.period_end}`, (r) => r.value,
  ));

const storeRates = async (q: Queryable, source: string, rows: any[]) =>
  insertMany(q, "interest_rate_observations", await changed(
    q,
    `SELECT DISTINCT ON (currency_code, rate_type, period_end) currency_code || ':' || rate_type || ':' || period_end::text AS key, rate AS value
     FROM interest_rate_observations WHERE source_id = $1 ORDER BY currency_code, rate_type, period_end, published_at DESC, id DESC`,
    source, rows, (r) => `${r.currency_code}:${r.rate_type}:${r.period_end}`, (r) => r.rate,
  ));

async function worldbank(db: Db, f: Fetch) {
  const codes = COUNTRIES.map((c) => c[0]).join(";");
  const known = new Set<string>(COUNTRIES.map((c) => c[0]));
  let inserted = 0;
  let seen = 0;
  const failures: string[] = [];
  for (const [indicator, , unit, , series] of INDICATORS) {
    if (!series) continue;
    try {
      const url = `https://api.worldbank.org/v2/country/${codes}/indicator/${series}?format=json&date=2015:${new Date().getUTCFullYear()}&per_page=2000`;
      const body: any = await (await get(f, url)).json();
      if (!Array.isArray(body) || !Array.isArray(body[1])) throw new Error("unexpected response");
      const published = body[0].lastupdated ?? today();
      const rows = body[1]
        .filter((r: any) => typeof r.value === "number" && known.has(r.countryiso3code))
        .map((r: any) => ({
          indicator_code: indicator, country_iso3: r.countryiso3code, value: r.value, unit, currency_code: unit === "USD" ? "USD" : null,
          period_end: `${r.date}-12-31`, published_at: published, source_id: SOURCE.worldbank,
          source_url: `https://data.worldbank.org/indicator/${series}`, data_class: "verified_institutional", verification_status: "verified",
        }));
      seen += rows.length;
      inserted += await db.tx((q) => storeEcon(q, SOURCE.worldbank, rows));
    } catch (e) {
      failures.push(`${series}: ${(e as Error).message}`);
    }
  }
  if (!seen) throw new Error(failures[0] ?? "no data returned");
  return { inserted, skipped: seen - inserted, message: failures.length ? `Partial: ${failures.join("; ")}` : null };
}

async function ecb(db: Db, f: Fetch) {
  const wanted = Object.keys(CURRENCIES).filter((c) => !["EUR", "SAR", "AED", "QAR", "BHD", "KWD", "AZN"].includes(c));
  const res = await get(f, `https://data-api.ecb.europa.eu/service/data/EXR/M.${wanted.join("+")}.EUR.SP00.E?startPeriod=2016-01&format=csvdata`);
  const rows = parseCsv(await res.text())
    .filter((r) => Number(r.OBS_VALUE) > 0 && endOfMonth(r.TIME_PERIOD) <= today())
    .map((r) => {
      const date = endOfMonth(r.TIME_PERIOD);
      return { base_currency: "EUR", quote_currency: r.CURRENCY, rate_date: date, rate: Number(r.OBS_VALUE), published_at: date, source_id: SOURCE.ecb, data_class: "verified_official" };
    });
  if (!rows.length) throw new Error("no data returned");
  const inserted = await db.tx(async (q) =>
    insertMany(q, "exchange_rates", await changed(
      q,
      `SELECT DISTINCT ON (quote_currency, rate_date) quote_currency || ':' || rate_date::text AS key, rate AS value FROM exchange_rates
       WHERE source_id = $1 ORDER BY quote_currency, rate_date, published_at DESC, id DESC`,
      SOURCE.ecb, rows, (r) => `${r.quote_currency}:${r.rate_date}`, (r) => r.rate,
    )),
  );
  return { inserted, skipped: rows.length - inserted, message: null };
}

async function bis(db: Db, f: Fetch) {
  const area = new Map<string, string>([["XM", "EUR"]]);
  for (const c of COUNTRIES) if (c[5] !== "EUR") area.set(c[1], c[5]);
  const res = await get(f, `https://stats.bis.org/api/v1/data/WS_CBPOL/M.${[...area.keys()].join("+")}/all?startPeriod=2016-01&format=csv`);
  const rows = parseCsv(await res.text())
    .filter((r) => area.has(r.REF_AREA) && r.OBS_VALUE !== "" && Number.isFinite(Number(r.OBS_VALUE)) && endOfMonth(r.TIME_PERIOD) <= today())
    .map((r) => {
      const date = endOfMonth(r.TIME_PERIOD);
      return {
        currency_code: area.get(r.REF_AREA)!, country_iso3: null, rate_type: "policy", rate: Number((Number(r.OBS_VALUE) / 100).toFixed(8)),
        period_end: date, published_at: date, source_id: SOURCE.bis, source_url: "https://data.bis.org/topics/CBPOL",
        data_class: "verified_official", verification_status: "verified",
      };
    });
  if (!rows.length) throw new Error("no data returned");
  const inserted = await db.tx((q) => storeRates(q, SOURCE.bis, rows));
  return { inserted, skipped: rows.length - inserted, message: null };
}

async function fred(db: Db, f: Fetch, apiKey: string) {
  let inserted = 0;
  let seen = 0;
  const failures: string[] = [];
  for (const [iso3, iso2] of COUNTRIES) {
    const series = `IRLTLT01${iso2}M156N`;
    try {
      const res = await get(f, `https://api.stlouisfed.org/fred/series/observations?series_id=${series}&observation_start=2016-01-01&file_type=json&api_key=${encodeURIComponent(apiKey)}`);
      const body: any = await res.json();
      const rows = (body.observations ?? [])
        .filter((o: any) => o.value !== "." && Number.isFinite(Number(o.value)))
        .map((o: any) => ({
          indicator_code: "gov_yield_10y", country_iso3: iso3, value: Number(o.value), unit: "%", currency_code: null,
          period_end: endOfMonth(o.date.slice(0, 7)), published_at: o.realtime_start, source_id: SOURCE.fred,
          source_url: `https://fred.stlouisfed.org/series/${series}`, data_class: "verified_institutional", verification_status: "verified",
        }));
      seen += rows.length;
      inserted += await db.tx((q) => storeEcon(q, SOURCE.fred, rows));
    } catch {
      failures.push(series);
    }
  }
  if (!seen) throw new Error("FRED returned no data; check the API key");
  return { inserted, skipped: seen - inserted, message: failures.length ? `Series unavailable: ${failures.join(", ")}` : null };
}

export async function ingest(db: Db, id: IngesterId, opts: { fetch?: Fetch; fredApiKey?: string } = {}) {
  const f = opts.fetch ?? fetch;
  const sourceId = SOURCE[id];
  if (id === "fred" && !opts.fredApiKey) return { source: id, status: "skipped" as const, inserted: 0, skipped: 0, message: "FRED_API_KEY not set (optional)" };
  const [{ id: jobId }] = await db.query<{ id: string }>("INSERT INTO data_ingestion_jobs (source_id, status) VALUES ($1, 'running') RETURNING id", [sourceId]);
  const finish = (status: string, i: number, s: number, message: string | null) =>
    db.query("UPDATE data_ingestion_jobs SET status = $2, finished_at = now(), rows_inserted = $3, rows_skipped = $4, message = $5 WHERE id = $1", [jobId, status, i, s, message]);
  try {
    const r = id === "worldbank" ? await worldbank(db, f) : id === "ecb" ? await ecb(db, f) : id === "bis" ? await bis(db, f) : await fred(db, f, opts.fredApiKey!);
    await finish("succeeded", r.inserted, r.skipped, r.message);
    return { source: id, status: "succeeded" as const, ...r };
  } catch (e) {
    const message = (e as Error).message;
    await finish("failed", 0, 0, message);
    return { source: id, status: "failed" as const, inserted: 0, skipped: 0, message };
  }
}
