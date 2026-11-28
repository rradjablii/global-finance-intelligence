import type { Queryable } from "../db/client.ts";
import type { Statement } from "../../core/ratios.ts";

export const STATEMENT_COLUMNS = {
  totalAssets: "total_assets", totalLiabilities: "total_liabilities", totalEquity: "total_equity", totalDeposits: "total_deposits",
  totalLoans: "total_loans", netInterestIncome: "net_interest_income", netProfit: "net_profit", operatingIncome: "operating_income",
  operatingExpenses: "operating_expenses", cashAndEquivalents: "cash_and_equivalents", riskWeightedAssets: "risk_weighted_assets",
  cet1Capital: "cet1_capital", tier1Capital: "tier1_capital", totalCapital: "total_capital", nonPerformingLoans: "non_performing_loans",
  loanLossReserves: "loan_loss_reserves", loanLossProvisions: "loan_loss_provisions", interestEarningAssets: "interest_earning_assets",
  hqla: "hqla", netCashOutflows30d: "net_cash_outflows_30d", availableStableFunding: "available_stable_funding",
  requiredStableFunding: "required_stable_funding", leverageExposure: "leverage_exposure", top20Deposits: "top20_deposits",
} as const;

export function toStatement(row: any): Statement {
  const s: any = { fiscalYear: row.fiscal_year };
  for (const [key, col] of Object.entries(STATEMENT_COLUMNS)) s[key] = row[col] ?? null;
  return s as Statement;
}

export interface BankRow {
  id: string; name: string; country_iso3: string; country_name: string; region_code: string; headquarters: string | null; website: string | null;
  classification: string | null; operating_currencies: string[]; international_presence: string | null; foreign_customers: string;
  external_credit_score: number | null; data_class: string; source_id: string; source_url: string | null;
  ownership_type: string | null; parent_name: string | null;
}

const SELECT = `SELECT b.*, c.name AS country_name, c.region_code, o.ownership_type, o.parent_name
  FROM banks b JOIN countries c ON c.iso3 = b.country_iso3 LEFT JOIN bank_ownership o ON o.bank_id = b.id`;

export const listBanks = (q: Queryable, includeSimulated: boolean) =>
  q.query<BankRow>(`${SELECT} WHERE ($1 OR b.data_class <> 'simulated') ORDER BY b.name`, [includeSimulated]);

export const getBank = async (q: Queryable, id: string) => (await q.query<BankRow>(`${SELECT} WHERE b.id = $1`, [id]))[0] ?? null;

/** Latest published version of each fiscal year, oldest first. */
export const listStatements = (q: Queryable, bankId?: string) =>
  q.query<any>(
    `SELECT DISTINCT ON (bank_id, fiscal_year) * FROM bank_statements WHERE ($1::text IS NULL OR bank_id = $1)
     ORDER BY bank_id, fiscal_year, published_at DESC, id DESC`,
    [bankId ?? null],
  );
