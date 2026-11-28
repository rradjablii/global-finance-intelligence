/**
 * Transparent research scores, 0-100, HIGHER = SAFER / STRONGER.
 * (The "Country Risk Score" is therefore a safety score: 100 = lowest risk.)
 * These are internal analytical metrics, not credit ratings.
 */

export interface Metric {
  key: string;
  label: string;
  /** Value scoring 0 and value scoring 100; linear and clamped between. */
  worst: number;
  best: number;
  weight: number;
}
export interface Component {
  key: string;
  label: string;
  weight: number;
  metrics: Metric[];
}
export interface ScoreModel {
  id: "bank_stability" | "country_risk";
  version: string;
  name: string;
  components: Component[];
  /** Minimum share of total weight backed by data before a score is published. */
  minCoverage: number;
}

const m = (key: string, label: string, worst: number, best: number, weight = 1): Metric => ({ key, label, worst, best, weight });

export const BANK_MODEL: ScoreModel = {
  id: "bank_stability",
  version: "1.0.0",
  name: "Bank Stability Score",
  minCoverage: 0.6,
  components: [
    { key: "capital", label: "Capital strength", weight: 25, metrics: [m("cet1", "CET1 ratio", 0.045, 0.18, 2), m("leverage", "Leverage ratio", 0.03, 0.08)] },
    { key: "asset", label: "Asset quality", weight: 20, metrics: [m("npl", "NPL ratio", 0.1, 0.005, 2), m("coverage", "Provision coverage", 0.3, 1.2)] },
    { key: "liquidity", label: "Liquidity", weight: 20, metrics: [m("lcr", "LCR", 1.0, 1.8), m("nsfr", "NSFR", 1.0, 1.35), m("loanToDeposit", "Loan-to-deposit", 1.3, 0.6)] },
    { key: "profit", label: "Profitability", weight: 15, metrics: [m("roa", "ROA", -0.005, 0.015), m("roe", "ROE", -0.02, 0.14), m("costToIncome", "Cost-to-income", 0.85, 0.4)] },
    { key: "funding", label: "Funding stability", weight: 10, metrics: [m("depositFunding", "Deposit funding share", 0.3, 0.8), m("depositConcentration", "Deposit concentration", 0.35, 0.05)] },
    { key: "external", label: "External creditworthiness", weight: 10, metrics: [m("externalCredit", "External credit assessment (0-100, licensed source)", 0, 100)] },
  ],
};

export const COUNTRY_MODEL: ScoreModel = {
  id: "country_risk",
  version: "1.0.0",
  name: "Country Risk Score",
  minCoverage: 0.6,
  components: [
    { key: "sovereign", label: "Sovereign risk", weight: 25, metrics: [m("gov_yield_10y", "10-year government yield (%)", 14, 1), m("gov_debt_gdp", "Government debt (% GDP)", 150, 30)] },
    { key: "fiscal", label: "Fiscal position", weight: 20, metrics: [m("fiscal_balance_gdp", "Fiscal balance (% GDP)", -8, 2), m("gov_debt_gdp", "Government debt (% GDP)", 150, 30)] },
    { key: "external", label: "External vulnerability", weight: 20, metrics: [m("current_account_gdp", "Current account (% GDP)", -8, 5), m("fx_reserves_months", "Reserves (months of imports)", 1, 9)] },
    { key: "macro", label: "Macroeconomic stability", weight: 15, metrics: [m("inflation_gap", "Inflation distance from 2% (pp)", 10, 0, 2), m("gdp_growth", "Real GDP growth (%)", -3, 4), m("unemployment", "Unemployment (%)", 15, 3)] },
    { key: "currency", label: "Currency & convertibility", weight: 10, metrics: [m("fx_volatility", "FX volatility vs USD (annualised, %)", 20, 2), m("capital_controls", "Capital controls (0 open - 1 strict)", 1, 0)] },
    { key: "institutional", label: "Institutional environment", weight: 10, metrics: [m("gov_effectiveness", "Government effectiveness (-2.5..2.5)", -1, 2), m("rule_of_law", "Rule of law (-2.5..2.5)", -1, 2)] },
  ],
};

export const MODELS = [BANK_MODEL, COUNTRY_MODEL];

export interface Input {
  value: number | null;
  dataClass?: string;
}

export const clampScore = (v: number, worst: number, best: number): number =>
  Math.min(100, Math.max(0, ((v - worst) / (best - worst)) * 100));

/** How much each data class is trusted when computing confidence. */
export const CLASS_CONFIDENCE: Record<string, number> = {
  verified_official: 1,
  verified_institutional: 0.9,
  third_party: 0.7,
  estimated: 0.5,
  simulated: 0.3,
  missing: 0,
};

export interface ScoreResult {
  modelId: string;
  modelVersion: string;
  score: number | null;
  /** Share of model weight backed by data. */
  coverage: number;
  /** Coverage adjusted for data quality. */
  confidence: number;
  confidenceLabel: "high" | "medium" | "low" | "insufficient";
  containsSimulated: boolean;
  customWeights: boolean;
  missing: string[];
  components: {
    key: string;
    label: string;
    weight: number;
    score: number | null;
    coverage: number;
    metrics: { key: string; label: string; value: number | null; score: number | null; dataClass: string }[];
  }[];
  calculatedAt: string;
}

export function computeScore(
  model: ScoreModel,
  inputs: Record<string, Input | undefined>,
  weights?: Record<string, number>,
): ScoreResult {
  const missing = new Set<string>();
  let containsSimulated = false;
  const comps = model.components.map((c) => {
    const weight = weights?.[c.key] ?? c.weight;
    if (!Number.isFinite(weight) || weight < 0) throw new RangeError(`weight for ${c.key} must be >= 0`);
    let sum = 0;
    let have = 0;
    let quality = 0;
    const total = c.metrics.reduce((a, x) => a + x.weight, 0);
    const metrics = c.metrics.map((x) => {
      const input = inputs[x.key];
      const value = input?.value ?? null;
      if (value === null || !Number.isFinite(value)) {
        missing.add(x.label);
        return { key: x.key, label: x.label, value: null, score: null, dataClass: "missing" };
      }
      const dataClass = input!.dataClass ?? "estimated";
      if (dataClass === "simulated") containsSimulated = true;
      const score = clampScore(value, x.worst, x.best);
      sum += score * x.weight;
      have += x.weight;
      quality += x.weight * (CLASS_CONFIDENCE[dataClass] ?? 0);
      return { key: x.key, label: x.label, value, score, dataClass };
    });
    return { key: c.key, label: c.label, weight, score: have ? sum / have : null, coverage: have / total, quality: quality / total, metrics };
  });
  const totalWeight = comps.reduce((a, c) => a + c.weight, 0);
  if (totalWeight <= 0) throw new RangeError("weights must not all be zero");
  const coverage = comps.reduce((a, c) => a + c.weight * c.coverage, 0) / totalWeight;
  const confidence = comps.reduce((a, c) => a + c.weight * c.quality, 0) / totalWeight;
  const scored = comps.filter((c) => c.score !== null);
  const scoredWeight = scored.reduce((a, c) => a + c.weight, 0);
  const publish = coverage >= model.minCoverage - 1e-9 && scoredWeight > 0;
  return {
    modelId: model.id,
    modelVersion: model.version,
    score: publish ? Math.round(scored.reduce((a, c) => a + c.score! * c.weight, 0) / scoredWeight) : null,
    coverage,
    confidence,
    confidenceLabel: !publish ? "insufficient" : confidence >= 0.8 ? "high" : confidence >= 0.55 ? "medium" : "low",
    containsSimulated,
    customWeights: model.components.some((c) => weights?.[c.key] !== undefined && weights[c.key] !== c.weight),
    missing: [...missing],
    components: comps.map(({ quality: _q, ...c }) => c),
    calculatedAt: new Date().toISOString(),
  };
}

export type Tier = "A" | "B" | "C" | "D";

/**
 * Tier reflects both presence and quality of data. Simulated values never count
 * towards a tier: a country with only fixtures is Tier D.
 */
export function coverageTier(realIndicators: number, requiredIndicators: number): Tier {
  const share = requiredIndicators ? realIndicators / requiredIndicators : 0;
  return share >= 0.9 ? "A" : share >= 0.7 ? "B" : share >= 0.4 ? "C" : "D";
}
