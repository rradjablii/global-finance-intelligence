import type { Queryable } from "../db/client.ts";
import { loadMarket, type Market } from "./market.ts";
import { computeScore, coverageTier, COUNTRY_MODEL, type Input } from "../../core/scoring.ts";
import { CORE_INDICATORS } from "../../shared/reference.ts";

export interface CountryRow {
  iso3: string; iso2: string; iso_numeric: string; name: string; region_code: string; region_name: string; currency_code: string;
  phase: number; exchange_rate_regime: string | null; latitude: number; longitude: number;
}

export const listCountryRows = (q: Queryable) =>
  q.query<CountryRow>("SELECT c.*, r.name AS region_name FROM countries c JOIN regions r ON r.code = c.region_code ORDER BY c.phase, c.name");

/** Annual indicators older than this are shown on profiles but not scored. */
export const MAX_AGE_YEARS = 4;

export function freshLatest(m: Market, iso3: string, indicator: string, now = new Date()) {
  const o = m.latest(iso3, indicator);
  const cutoff = `${now.getUTCFullYear() - MAX_AGE_YEARS}-01-01`;
  return o && o.period >= cutoff ? o : null;
}

export function countryInputs(m: Market, c: CountryRow): Record<string, Input> {
  const out: Record<string, Input> = {};
  for (const component of COUNTRY_MODEL.components)
    for (const metric of component.metrics) {
      const o = freshLatest(m, c.iso3, metric.key);
      out[metric.key] = { value: o?.value ?? null, dataClass: o?.dataClass };
    }
  const inflation = freshLatest(m, c.iso3, "inflation");
  out.inflation_gap = { value: inflation ? Math.abs(inflation.value - 2) : null, dataClass: inflation?.dataClass };
  // USD is measured against EUR, since volatility against itself says nothing.
  const fx = m.fxStats(c.currency_code === "USD" ? "EUR" : "USD", c.currency_code);
  out.fx_volatility = { value: fx ? fx.volatility * 100 : null, dataClass: fx?.dataClass };
  return out;
}

export function summarizeCountry(m: Market, c: CountryRow, weights?: Record<string, number>) {
  const value = (code: string) => {
    const o = m.latest(c.iso3, code);
    return o ? { value: o.value, period: o.period, publishedAt: o.publishedAt, dataClass: o.dataClass } : null;
  };
  const rate = (type: string) => {
    const o = m.latestRate(c.currency_code, type, c.iso3);
    // Years-old national averages stay in the history charts but are not "current".
    return o && o.period >= `${new Date().getUTCFullYear() - 2}-01-01` ? { value: o.value, period: o.period, publishedAt: o.publishedAt, dataClass: o.dataClass } : null;
  };
  const score = computeScore(COUNTRY_MODEL, countryInputs(m, c), weights);
  const core = CORE_INDICATORS.map((code) => freshLatest(m, c.iso3, code));
  const real = core.filter((o) => o && o.dataClass !== "simulated").length;
  const present = core.filter(Boolean).length;
  const fx = m.fxStats("USD", c.currency_code);
  return {
    ...c,
    tier: coverageTier(real, CORE_INDICATORS.length),
    coverage: { required: CORE_INDICATORS.length, present, real, simulated: present - real },
    score,
    indicators: {
      gdp_nominal: value("gdp_nominal"), gdp_growth: value("gdp_growth"), inflation: value("inflation"), unemployment: value("unemployment"),
      gov_debt_gdp: value("gov_debt_gdp"), gov_yield_10y: value("gov_yield_10y"), bank_npl: value("bank_npl"), bank_car: value("bank_car"), bank_cet1: value("bank_cet1"),
      current_account_gdp: value("current_account_gdp"),
    },
    rates: { policy: rate("policy"), deposit: rate("deposit_avg"), lending: rate("lending_avg") },
    fx: fx && { change12mVsUsd: fx.change12m, volatilityVsUsd: fx.volatility, dataClass: fx.dataClass },
  };
}

export async function countrySummaries(q: Queryable, includeSimulated: boolean, weights?: Record<string, number>) {
  const market = await loadMarket(q, includeSimulated);
  return (await listCountryRows(q)).map((c) => summarizeCountry(market, c, weights));
}
export type CountrySummary = Awaited<ReturnType<typeof countrySummaries>>[number];

/** Plain-language assessments, each citing the indicators it rests on. */
export function assessments(s: CountrySummary) {
  const comp = (key: string) => s.score.components.find((c) => c.key === key)!;
  const word = (v: number | null) => (v === null ? "cannot be assessed" : v >= 70 ? "appears comparatively strong" : v >= 45 ? "appears mixed" : "shows elevated risk");
  const evidence = (keys: string[]) =>
    keys.flatMap((k) => comp(k).metrics).filter((m, i, all) => m.value !== null && all.findIndex((x) => x.key === m.key) === i);
  const make = (title: string, keys: string[]) => {
    const scores = keys.map((k) => comp(k).score).filter((v): v is number => v !== null);
    const avg = scores.length ? scores.reduce((a, b) => a + b, 0) / scores.length : null;
    const ev = evidence(keys);
    return {
      title,
      score: avg === null ? null : Math.round(avg),
      text: ev.length
        ? `${title} ${word(avg)} on the available indicators: ${ev.map((m) => `${m.label} = ${Number(m.value!.toFixed(2))}${m.dataClass === "simulated" ? " (simulated)" : ""}`).join("; ")}.`
        : `${title} cannot be assessed: no supporting data.`,
    };
  };
  return [
    make("Macroeconomic position", ["macro"]),
    make("Sovereign and fiscal position", ["sovereign", "fiscal"]),
    make("External position", ["external"]),
    make("Currency risk position", ["currency"]),
    make("Institutional environment", ["institutional"]),
  ];
}
