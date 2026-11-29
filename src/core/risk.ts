/** Transparent risk classification: the overall level is the worst single factor. */
export const RISK_LEVELS = ["Low", "Moderate", "High", "Very high"] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export interface RiskInput {
  borrowed: boolean;
  /** True when money is converted between currencies at any point. */
  currencyExposed: boolean;
  /** Annualised volatility of the relevant exchange rate; null if unknown. */
  volatility: number | null;
  /** Annualised 3-year trend of the deposit currency against the funding or base currency. */
  trend: number | null;
  countryScore: number | null;
  insured: boolean;
  /** Deposit rate far above the local money-market rate. */
  unusualRate: boolean;
  /** Either side is a published average, not an offer. */
  averageOnly: boolean;
}

export function classifyRisk(i: RiskInput) {
  const factors: { level: number; reason: string }[] = [];
  const add = (level: number, reason: string) => factors.push({ level, reason });
  if (!i.currencyExposed) add(0, "No currency conversion");
  else if (i.volatility === null) add(2, "Currency history unavailable");
  else {
    const v = i.volatility;
    const pct = `${(v * 100).toFixed(1)}% a year`;
    if (v < 0.01) add(2, "Pegged or managed currency: a break would not show in history");
    else add(v < 0.05 ? 0 : v < 0.1 ? 1 : v < 0.2 ? 2 : 3, `Exchange-rate volatility ${pct}`);
    if (i.trend !== null && i.trend < -0.1) add(3, `Currency has been falling ${(-i.trend * 100).toFixed(0)}% a year`);
  }
  if (i.countryScore === null) add(2, "Country cannot be scored");
  else add(i.countryScore >= 60 ? 0 : i.countryScore >= 45 ? 1 : i.countryScore >= 30 ? 2 : 3, `Country score ${i.countryScore} of 100`);
  if (!i.insured) add(1, "Deposit protection not confirmed");
  if (i.unusualRate) add(2, "Deposit rate is far above the local market rate");
  if (i.borrowed) add(i.currencyExposed ? 2 : 1, i.currencyExposed ? "Borrowed money with currency exposure" : "Borrowed money must be repaid whatever happens");
  if (i.averageOnly) add(1, "Based on a published average, not an offer");
  const worst = Math.max(...factors.map((f) => f.level));
  return { level: RISK_LEVELS[worst], index: worst, reasons: factors.filter((f) => f.level > 0).sort((a, b) => b.level - a.level).map((f) => f.reason) };
}
