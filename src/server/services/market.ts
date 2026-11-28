/**
 * Series selection rule: for any one series, if non-simulated observations exist
 * they are used exclusively; fixtures are used only when nothing real exists and
 * the caller allows them. Real and simulated points are never mixed in a series.
 */
import type { Queryable } from "../db/client.ts";
import { annualizedVolatility, maxDrawdown, simpleReturns } from "../../core/stats.ts";

export interface Obs {
  period: string;
  publishedAt: string;
  value: number;
  dataClass: string;
  sourceId: string;
  sourceUrl: string | null;
}

export function selectSeries<T extends Obs>(rows: T[], includeSimulated: boolean): T[] {
  let pool = rows.filter((r) => r.dataClass !== "simulated");
  if (!pool.length && includeSimulated) pool = rows;
  const byPeriod = new Map<string, T>();
  for (const r of pool) {
    const prior = byPeriod.get(r.period);
    if (!prior || r.publishedAt >= prior.publishedAt) byPeriod.set(r.period, r);
  }
  return [...byPeriod.values()].sort((a, b) => a.period.localeCompare(b.period));
}

function group<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const list = m.get(k);
    if (list) list.push(r);
    else m.set(k, [r]);
  }
  return m;
}

const OBS_COLUMNS = `period_end AS period, published_at AS "publishedAt", value, data_class AS "dataClass", source_id AS "sourceId", source_url AS "sourceUrl"`;

/**
 * Optional cache of the raw rows, for deployments where every read crosses the
 * network. Off by default; the Vercel entry turns it on.
 */
let cacheMs = 0;
let cached = new WeakMap<Queryable, { at: number; rows: ReturnType<typeof readRows> }>();
export const setMarketCache = (ms: number) => void (cacheMs = ms);
export const clearMarketCache = () => void (cached = new WeakMap());

function rawRows(q: Queryable) {
  if (!cacheMs) return readRows(q);
  const hit = cached.get(q);
  if (hit && Date.now() - hit.at < cacheMs) return hit.rows;
  // The promise is cached, so concurrent requests share one read.
  const rows = readRows(q);
  cached.set(q, { at: Date.now(), rows });
  rows.catch(() => cached.delete(q));
  return rows;
}

async function readRows(q: Queryable) {
  const econ = await q.query<Obs & { key: string }>(
    `SELECT country_iso3 || ':' || indicator_code AS key, ${OBS_COLUMNS} FROM economic_observations ORDER BY id`,
  );
  const rates = await q.query<Obs & { key: string }>(
    `SELECT COALESCE(country_iso3, currency_code) || ':' || rate_type AS key, period_end AS period, published_at AS "publishedAt", rate AS value,
       data_class AS "dataClass", source_id AS "sourceId", source_url AS "sourceUrl" FROM interest_rate_observations ORDER BY id`,
  );
  const fx = await q.query<Obs & { key: string }>(
    `SELECT quote_currency AS key, rate_date AS period, published_at AS "publishedAt", rate AS value,
       data_class AS "dataClass", source_id AS "sourceId", NULL AS "sourceUrl" FROM exchange_rates WHERE base_currency = 'EUR' ORDER BY id`,
  );
  return { econ, rates, fx };
}

export async function loadMarket(q: Queryable, includeSimulated: boolean) {
  const { econ, rates, fx } = await rawRows(q);
  const econMap = group(econ, (r) => r.key);
  const rateMap = group(rates, (r) => r.key);
  const fxMap = new Map([...group(fx, (r) => r.key)].map(([k, v]) => [k, selectSeries(v, includeSimulated)]));
  const cache = new Map<string, Obs[]>();
  const memo = (key: string, rows: Obs[] | undefined) => {
    let s = cache.get(key);
    if (!s) cache.set(key, (s = selectSeries(rows ?? [], includeSimulated)));
    return s;
  };

  const series = (iso3: string, indicator: string) => memo(`e:${iso3}:${indicator}`, econMap.get(`${iso3}:${indicator}`));
  /** Country-specific series when one exists, otherwise the currency-wide one. */
  const rateSeries = (ccy: string, type: string, iso3?: string) => {
    const own = iso3 ? memo(`r:${iso3}:${type}`, rateMap.get(`${iso3}:${type}`)) : [];
    return own.length ? own : memo(`r:${ccy}:${type}`, rateMap.get(`${ccy}:${type}`));
  };

  /** Month-end series of DOMESTIC units per 1 FOREIGN unit, via EUR crosses. */
  function cross(domestic: string, foreign: string): { date: string; value: number; dataClass: string }[] {
    if (domestic === foreign) return [];
    const eur = (c: string) => (c === "EUR" ? null : new Map((fxMap.get(c) ?? []).map((o) => [o.period.slice(0, 7), o])));
    const d = eur(domestic);
    const f = eur(foreign);
    const base = f ?? d;
    if (!base) return [];
    const out: { date: string; value: number; dataClass: string }[] = [];
    for (const [month, ref] of base) {
      const dv = d ? d.get(month) : ref;
      const fv = f ? f.get(month) : ref;
      if (!dv || !fv) continue;
      const classes = [d ? dv.dataClass : null, f ? fv.dataClass : null].filter(Boolean) as string[];
      out.push({
        date: ref.period,
        value: (d ? dv.value : 1) / (f ? fv.value : 1),
        dataClass: classes.includes("simulated") ? "simulated" : classes[0],
      });
    }
    return out.sort((a, b) => a.date.localeCompare(b.date));
  }

  return {
    series,
    rateSeries,
    latest: (iso3: string, indicator: string): Obs | null => series(iso3, indicator).at(-1) ?? null,
    latestRate: (ccy: string, type: string, iso3?: string): Obs | null => rateSeries(ccy, type, iso3).at(-1) ?? null,
    cross,
    spot: (domestic: string, foreign: string) =>
      domestic === foreign ? { date: "", value: 1, dataClass: "verified_official" } : (cross(domestic, foreign).at(-1) ?? null),
    /** Statistics of `foreign` measured in `domestic`; volatility over 36 months. */
    fxStats(domestic: string, foreign: string) {
      if (domestic === foreign) return { volatility: 0, trend: 0, change12m: 0, maxDrawdown: 0, worst12m: 0, dataClass: "verified_official", months: 0 };
      const s = cross(domestic, foreign);
      if (s.length < 25) return null;
      const values = s.map((p) => p.value);
      const yearly = values.slice(12).map((v, i) => v / values[i] - 1);
      return {
        volatility: annualizedVolatility(simpleReturns(values.slice(-37)), 12)!,
        // Annualised change over up to the last 36 months. A description, not a forecast.
        trend: Math.pow(values.at(-1)! / values.slice(-37)[0], 12 / (values.slice(-37).length - 1)) - 1,
        change12m: values.at(-1)! / values.at(-13)! - 1,
        maxDrawdown: maxDrawdown(values)!,
        worst12m: Math.min(...yearly),
        dataClass: s.some((p) => p.dataClass === "simulated") ? "simulated" : s.at(-1)!.dataClass,
        months: s.length,
      };
    },
  };
}

export type Market = Awaited<ReturnType<typeof loadMarket>>;
