import type { Queryable } from "../db/client.ts";
import { computeRatios, type Statement } from "../../core/ratios.ts";
import { insertMany } from "../db/insert.ts";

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
  s.reportedLcr = row.reported_lcr ?? null;
  s.reportedNsfr = row.reported_nsfr ?? null;
  return s as Statement;
}

/** Recompute and store ratios for statements that have none. */
export async function materialiseRatios(q: Queryable): Promise<void> {
  const rows = await q.query("SELECT * FROM bank_statements ORDER BY bank_id, fiscal_year, published_at");
  const done = new Set((await q.query("SELECT DISTINCT statement_id::text AS id FROM bank_ratios")).map((r) => r.id));
  const byYear = new Map<string, any>();
  for (const r of rows) byYear.set(`${r.bank_id}:${r.fiscal_year}`, r);
  const out: Record<string, unknown>[] = [];
  for (const r of rows) {
    if (done.has(String(r.id))) continue;
    const prior = byYear.get(`${r.bank_id}:${r.fiscal_year - 1}`);
    for (const [ratio_key, value] of Object.entries(computeRatios(toStatement(r), prior && toStatement(prior))))
      out.push({ statement_id: r.id, ratio_key, value });
  }
  await insertMany(q, "bank_ratios", out);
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
