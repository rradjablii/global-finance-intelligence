import type { Queryable } from "../db/client.ts";
import { listBanks, listStatements, toStatement, type BankRow } from "../repos/banks.ts";
import { computeRatios, type Ratios, type Statement } from "../../core/ratios.ts";
import { computeScore, BANK_MODEL, type Input } from "../../core/scoring.ts";

export interface BankYear {
  fiscalYear: number; currency: string; publishedAt: string; dataClass: string; sourceUrl: string | null;
  statement: Statement; ratios: Ratios;
}

function toYears(rows: any[]): BankYear[] {
  const sorted = [...rows].sort((a, b) => a.fiscal_year - b.fiscal_year);
  return sorted.map((r, i) => {
    const statement = toStatement(r);
    const prior = i > 0 ? toStatement(sorted[i - 1]) : undefined;
    return {
      fiscalYear: r.fiscal_year, currency: r.currency_code, publishedAt: r.published_at, dataClass: r.data_class,
      sourceUrl: r.source_url, statement, ratios: computeRatios(statement, prior),
    };
  });
}

export function scoreBank(bank: BankRow, years: BankYear[], weights?: Record<string, number>) {
  const latest = years.at(-1);
  const inputs: Record<string, Input> = {};
  if (latest) for (const [k, v] of Object.entries(latest.ratios)) inputs[k] = { value: v, dataClass: latest.dataClass };
  inputs.externalCredit = { value: bank.external_credit_score, dataClass: bank.data_class };
  return computeScore(BANK_MODEL, inputs, weights);
}

export async function bankSummaries(q: Queryable, includeSimulated: boolean, weights?: Record<string, number>) {
  const banks = await listBanks(q, includeSimulated);
  const rows = await listStatements(q);
  const byBank = new Map<string, any[]>();
  for (const r of rows) {
    if (!includeSimulated && r.data_class === "simulated") continue;
    byBank.set(r.bank_id, [...(byBank.get(r.bank_id) ?? []), r]);
  }
  return banks.map((bank) => {
    const years = toYears(byBank.get(bank.id) ?? []);
    const latest = years.at(-1) ?? null;
    return {
      ...bank,
      fiscalYear: latest?.fiscalYear ?? null,
      statementCurrency: latest?.currency ?? null,
      totalAssets: latest?.statement.totalAssets ?? null,
      ratios: latest?.ratios ?? null,
      score: scoreBank(bank, years, weights),
      years,
    };
  });
}
export type BankSummary = Awaited<ReturnType<typeof bankSummaries>>[number];

/** Median of each ratio among peers (same region, excluding the bank itself). */
export function peerMedians(all: BankSummary[], bank: BankSummary) {
  const peers = all.filter((b) => b.region_code === bank.region_code && b.id !== bank.id && b.ratios);
  const out: Record<string, number | null> = {};
  for (const key of Object.keys(bank.ratios ?? {})) {
    const v = peers.map((p) => (p.ratios as any)[key]).filter((x): x is number => x !== null).sort((a, b) => a - b);
    out[key] = v.length < 3 ? null : v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
  }
  return { group: "Same region", count: peers.length, medians: out };
}
