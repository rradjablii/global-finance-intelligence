/** Deterministic, instantaneous shocks. Assumptions are explicit, not forecasts. */

export interface Shock {
  /** Parallel change in floating policy-linked rates, decimal (0.01 = +1pp). */
  rateShift: number;
  /** Move in the investment currency vs base currency (-0.1 = 10% depreciation). */
  fxMove: number;
  inflationShift: number;
  /** Change in sovereign yields, decimal. */
  yieldShift: number;
  /** Points removed from bank stability and country scores. */
  bankScorePenalty: number;
  countryScorePenalty: number;
  /** Extra cost to exit or fund early, fraction of principal per year. */
  liquidityCost: number;
}

const zero: Shock = { rateShift: 0, fxMove: 0, inflationShift: 0, yieldShift: 0, bankScorePenalty: 0, countryScorePenalty: 0, liquidityCost: 0 };

export const SCENARIOS: { id: string; name: string; description: string; shock: Shock }[] = [
  { id: "rates_up", name: "Interest rates +1%", description: "Parallel +100bp in floating rates.", shock: { ...zero, rateShift: 0.01 } },
  { id: "rates_down", name: "Interest rates −1%", description: "Parallel −100bp in floating rates.", shock: { ...zero, rateShift: -0.01 } },
  { id: "fx_down_10", name: "Currency depreciates 10%", description: "Investment currency falls 10% against base currency.", shock: { ...zero, fxMove: -0.1 } },
  { id: "inflation_up_3", name: "Inflation +3%", description: "Inflation rises 3 percentage points; nominal rates unchanged.", shock: { ...zero, inflationShift: 0.03 } },
  { id: "bank_liquidity", name: "Banking liquidity deteriorates", description: "Bank stability −15 points, 1% annual liquidity cost.", shock: { ...zero, bankScorePenalty: 15, liquidityCost: 0.01 } },
  { id: "sovereign_yields", name: "Sovereign yields rise", description: "+200bp sovereign yields, country score −10.", shock: { ...zero, yieldShift: 0.02, countryScorePenalty: 10 } },
  { id: "recession", name: "Global recession", description: "Rates −150bp, currency −5%, scores −10.", shock: { ...zero, rateShift: -0.015, fxMove: -0.05, bankScorePenalty: 10, countryScorePenalty: 10 } },
  { id: "twin_crisis", name: "Currency and banking crisis", description: "Currency −25%, bank −30, country −20, 3% liquidity cost.", shock: { ...zero, fxMove: -0.25, rateShift: 0.03, inflationShift: 0.04, yieldShift: 0.03, bankScorePenalty: 30, countryScorePenalty: 20, liquidityCost: 0.03 } },
];

export interface Position {
  /** Net annual return in the position currency, decimal. */
  netReturn: number;
  rateType: "fixed" | "floating";
  years: number;
  /** True when the position is exposed to FX (unhedged, non-base currency). */
  fxExposed: boolean;
  inflation: number | null;
  bankScore: number | null;
  countryScore: number | null;
}

export function applyShock(p: Position, s: Shock) {
  const nominal = p.netReturn + (p.rateType === "floating" ? s.rateShift : 0) - s.liquidityCost;
  // FX shock applies once over the horizon; express as an annual figure.
  const fx = p.fxExposed ? s.fxMove : 0;
  const horizon = Math.max(p.years, 1 / 12);
  const total = (1 + nominal * horizon) * (1 + fx) - 1;
  const stressedReturn = total / horizon;
  const clamp = (v: number | null, d: number) => (v === null ? null : Math.max(0, v - d));
  return {
    baseReturn: p.netReturn,
    stressedReturn,
    change: stressedReturn - p.netReturn,
    realReturn: p.inflation === null ? null : stressedReturn - (p.inflation + s.inflationShift),
    bankScore: clamp(p.bankScore, s.bankScorePenalty),
    countryScore: clamp(p.countryScore, s.countryScorePenalty),
  };
}
