import type { Queryable } from "../db/client.ts";
import { loadMarket } from "./market.ts";
import { countrySummaries } from "./countries.ts";
import { bankSummaries } from "./banks.ts";
import { scanOpportunities, type Assumptions } from "./opportunities.ts";
import { applyShock, SCENARIOS } from "../../core/stress.ts";
import { clampScore } from "../../core/scoring.ts";

/** Ten risk dimensions. Scores are 0-100 where HIGHER = LOWER risk; null = not assessed. */
export async function riskMatrix(q: Queryable, includeSimulated: boolean) {
  const market = await loadMarket(q, includeSimulated);
  const countries = await countrySummaries(q, includeSimulated);
  const banks = await bankSummaries(q, includeSimulated);
  const rows = countries.map((c) => {
    const comp = (key: string) => c.score.components.find((x) => x.key === key)?.score ?? null;
    const scale = (indicator: string, worst: number, best: number) => {
      const o = market.latest(c.iso3, indicator);
      return o ? clampScore(o.value, worst, best) : null;
    };
    const local = banks.filter((b) => b.country_iso3 === c.iso3 && b.score.score !== null);
    const bankAvg = local.length ? local.reduce((a, b) => a + b.score.score!, 0) / local.length : null;
    const policy = market.rateSeries(c.currency_code, "policy");
    const rateMove = policy.length > 12 ? Math.abs(policy.at(-1)!.value - policy.at(-13)!.value) : null;
    const inflation = c.indicators.inflation;
    const npl = scale("bank_npl", 10, 0.5);
    const car = scale("bank_car", 8, 22) ?? scale("bank_cet1", 4.5, 18);
    const dims: Record<string, number | null> = {
      sovereign: comp("sovereign"),
      banking: npl !== null && car !== null ? (npl + car) / 2 : (npl ?? car),
      currency: comp("currency"),
      inflation: inflation ? clampScore(Math.abs(inflation.value - 2), 10, 0) : null,
      interestRate: rateMove === null ? null : clampScore(rateMove, 0.04, 0),
      liquidity: scale("bank_liquid_assets", 8, 35),
      counterparty: bankAvg,
      regulatory: scale("rule_of_law", -1, 2),
      capitalControl: scale("capital_controls", 1, 0),
      geopolitical: null,
    };
    return {
      iso3: c.iso3, name: c.name, region: c.region_code, tier: c.tier, countryScore: c.score.score,
      containsSimulated: c.score.containsSimulated || local.some((b) => b.score.containsSimulated),
      dimensions: Object.fromEntries(Object.entries(dims).map(([k, v]) => [k, v === null ? null : Math.round(v)])),
    };
  });
  return {
    dimensions: [
      ["sovereign", "Sovereign", "10Y yield, government debt"],
      ["banking", "Banking", "Sector NPL and capital (CAR or CET1) ratios"],
      ["currency", "Currency", "FX volatility, capital controls"],
      ["inflation", "Inflation", "Distance from 2%"],
      ["interestRate", "Interest rate", "12-month policy rate change"],
      ["liquidity", "Liquidity", "Banking liquid assets"],
      ["counterparty", "Counterparty", "Mean bank stability score of covered banks"],
      ["regulatory", "Regulatory", "Rule of law (proxy only)"],
      ["capitalControl", "Capital control", "Capital control index"],
      ["geopolitical", "Geopolitical", "Not assessed: no licensed or verifiable source connected"],
    ].map(([key, label, basis]) => ({ key, label, basis })),
    rows,
  };
}

export async function stressOpportunities(q: Queryable, a: Assumptions, scenarioIds: string[], opportunityIds?: string[]) {
  const scan = await scanOpportunities(q, a);
  const countries = new Map((await countrySummaries(q, a.includeSimulated)).map((c) => [c.iso3, c]));
  const pool = scan.rankings.highestReturn;
  const chosen = opportunityIds?.length
    ? opportunityIds.map((id) => pool.find((d) => d.id === id)).filter(Boolean)
    : scan.rankings.riskAdjusted.slice(0, 8);
  const scenarios = SCENARIOS.filter((s) => scenarioIds.includes(s.id));
  return {
    scenarios,
    results: chosen.map((o: any) => ({
      id: o.id, title: o.title, currency: o.currency, containsSimulated: o.containsSimulated,
      byScenario: scenarios.map((s) => ({
        scenarioId: s.id,
        ...applyShock(
          {
            netReturn: o.netReturn, rateType: o.rateType, years: o.months / 12, fxExposed: o.fxExposed,
            inflation: (countries.get(a.residence)?.indicators.inflation?.value ?? null) === null ? null : countries.get(a.residence)!.indicators.inflation!.value / 100,
            bankScore: o.bankScore, countryScore: o.countryScore,
          },
          s.shock,
        ),
      })),
    })),
  };
}
