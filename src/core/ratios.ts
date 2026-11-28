/** Bank ratios. A ratio is null (never zero) when any input is missing. */

export interface Statement {
  fiscalYear: number;
  totalAssets: number | null;
  totalLiabilities: number | null;
  totalEquity: number | null;
  totalDeposits: number | null;
  totalLoans: number | null;
  netInterestIncome: number | null;
  netProfit: number | null;
  operatingIncome: number | null;
  operatingExpenses: number | null;
  cashAndEquivalents: number | null;
  riskWeightedAssets: number | null;
  cet1Capital: number | null;
  tier1Capital: number | null;
  totalCapital: number | null;
  nonPerformingLoans: number | null;
  loanLossReserves: number | null;
  loanLossProvisions: number | null;
  interestEarningAssets: number | null;
  hqla: number | null;
  netCashOutflows30d: number | null;
  availableStableFunding: number | null;
  requiredStableFunding: number | null;
  leverageExposure: number | null;
  top20Deposits: number | null;
  /** Ratios published directly by a supervisor, used when components are not. */
  reportedLcr?: number | null;
  reportedNsfr?: number | null;
}

export const RATIO_DEFINITIONS = {
  cet1: { label: "CET1 ratio", group: "Capital", formula: "CET1 capital / RWA" },
  tier1: { label: "Tier 1 ratio", group: "Capital", formula: "Tier 1 capital / RWA" },
  totalCapital: { label: "Total capital ratio", group: "Capital", formula: "Total capital / RWA" },
  npl: { label: "NPL ratio", group: "Asset quality", formula: "Non-performing loans / Gross loans" },
  coverage: { label: "Provision coverage", group: "Asset quality", formula: "Loan-loss reserves / NPLs" },
  costOfRisk: { label: "Cost of risk", group: "Asset quality", formula: "Loan-loss provisions / Average loans" },
  lcr: { label: "LCR", group: "Liquidity", formula: "HQLA / 30-day net cash outflows" },
  nsfr: { label: "NSFR", group: "Liquidity", formula: "Available / Required stable funding" },
  loanToDeposit: { label: "Loan-to-deposit", group: "Liquidity", formula: "Loans / Deposits" },
  roa: { label: "ROA", group: "Profitability", formula: "Net profit / Average assets" },
  roe: { label: "ROE", group: "Profitability", formula: "Net profit / Average equity" },
  nim: { label: "Net interest margin", group: "Profitability", formula: "Net interest income / Average earning assets" },
  costToIncome: { label: "Cost-to-income", group: "Profitability", formula: "Operating expenses / Operating income" },
  leverage: { label: "Leverage ratio", group: "Leverage & funding", formula: "Tier 1 capital / Leverage exposure" },
  depositConcentration: { label: "Deposit concentration", group: "Leverage & funding", formula: "Top-20 deposits / Total deposits" },
  depositFunding: { label: "Deposit funding share", group: "Leverage & funding", formula: "Deposits / Total liabilities" },
} as const;

export type RatioKey = keyof typeof RATIO_DEFINITIONS;
export type Ratios = Record<RatioKey, number | null>;

const div = (a: number | null | undefined, b: number | null | undefined): number | null =>
  a === null || a === undefined || b === null || b === undefined || b === 0 ? null : a / b;

/** Average of opening and closing balance; null unless both exist. */
const avg = (cur: number | null, prev: number | null | undefined): number | null =>
  cur === null || prev === null || prev === undefined ? null : (cur + prev) / 2;

/**
 * `prior` must be the immediately preceding fiscal year. Return-on-average
 * ratios are left null without it rather than silently using closing balances.
 */
export function computeRatios(s: Statement, prior?: Statement): Ratios {
  const p = prior && prior.fiscalYear === s.fiscalYear - 1 ? prior : undefined;
  return {
    cet1: div(s.cet1Capital, s.riskWeightedAssets),
    tier1: div(s.tier1Capital, s.riskWeightedAssets),
    totalCapital: div(s.totalCapital, s.riskWeightedAssets),
    npl: div(s.nonPerformingLoans, s.totalLoans),
    coverage: div(s.loanLossReserves, s.nonPerformingLoans),
    costOfRisk: div(s.loanLossProvisions, avg(s.totalLoans, p?.totalLoans)),
    lcr: div(s.hqla, s.netCashOutflows30d) ?? s.reportedLcr ?? null,
    nsfr: div(s.availableStableFunding, s.requiredStableFunding) ?? s.reportedNsfr ?? null,
    loanToDeposit: div(s.totalLoans, s.totalDeposits),
    roa: div(s.netProfit, avg(s.totalAssets, p?.totalAssets)),
    roe: div(s.netProfit, avg(s.totalEquity, p?.totalEquity)),
    nim: div(s.netInterestIncome, avg(s.interestEarningAssets, p?.interestEarningAssets)),
    costToIncome: div(s.operatingExpenses, s.operatingIncome),
    leverage: div(s.tier1Capital, s.leverageExposure),
    depositConcentration: div(s.top20Deposits, s.totalDeposits),
    depositFunding: div(s.totalDeposits, s.totalLiabilities),
  };
}
