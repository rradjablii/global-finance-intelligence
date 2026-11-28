/** Real bank financials from supervisors: FDIC (US), EBA (EU/EEA), APRA (Australia). */
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import type { Db, Queryable } from "../db/client.ts";
import { insertMany } from "../db/insert.ts";
import { materialiseRatios, STATEMENT_COLUMNS } from "../repos/banks.ts";
import { COUNTRIES } from "../../shared/reference.ts";
import { csvLine, get, today, type Fetch } from "./http.ts";
import { readSheet } from "./xlsx.ts";

type Values = Partial<Record<keyof typeof STATEMENT_COLUMNS | "reportedLcr" | "reportedNsfr", number | null>>;
export interface BankRecord { id: string; name: string; country: string; headquarters?: string | null; website?: string | null; classification?: string | null; currency: string }
export interface StatementRecord { bankId: string; fiscalYear: number; currency: string; publishedAt: string; values: Values }

async function store(db: Db, sourceId: string, sourceUrl: string, banks: BankRecord[], statements: StatementRecord[]) {
  if (!statements.length) throw new Error("no bank statements found");
  return db.tx(async (q: Queryable) => {
    await insertMany(q, "banks", banks.map((b) => ({
      id: b.id, name: b.name, country_iso3: b.country, headquarters: b.headquarters ?? null, website: b.website ?? null,
      classification: b.classification ?? null, operating_currencies: [b.currency], source_id: sourceId, source_url: sourceUrl, data_class: "verified_official",
    })));
    const rows = statements.map((s) => ({
      bank_id: s.bankId, fiscal_year: s.fiscalYear, currency_code: s.currency, published_at: s.publishedAt, source_id: sourceId,
      source_url: sourceUrl, data_class: "verified_official",
      ...Object.fromEntries(Object.entries(STATEMENT_COLUMNS).map(([k, col]) => [col, (s.values as any)[k] ?? null])),
      reported_lcr: s.values.reportedLcr ?? null, reported_nsfr: s.values.reportedNsfr ?? null,
    }));
    const inserted = await insertMany(q, "bank_statements", rows);
    await materialiseRatios(q);
    return { inserted, skipped: rows.length - inserted, message: null as string | null };
  });
}

const num = (v: unknown, scale = 1): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n * scale : null;
};

const FDIC = "https://api.fdic.gov/banks";
/** Largest US banks by assets, last five year-ends. FDIC amounts are in thousands. */
export async function fdic(db: Db, f: Fetch, limit = 150) {
  const latest = new Date().getUTCFullYear() - 1;
  const fields = "CERT,REPDTE,ASSET,LIAB,EQTOT,DEP,LNLSGR,NIM,NETINC,NONII,NONIX,CHBAL,RWAJT,RBCT1CER,RBCT1J,RBCT,RBC1AAJ,NCLNLS,LNATRES,ELNATR,ERNAST";
  const query = async (path: string, params: Record<string, string>) =>
    ((await (await get(f, `${FDIC}/${path}?${new URLSearchParams({ ...params, format: "json" })}`)).json()) as any).data.map((d: any) => d.data);
  const top = await query("financials", { filters: `REPDTE:${latest}1231`, fields: "CERT", sort_by: "ASSET", sort_order: "DESC", limit: String(limit) });
  const certs = `CERT:(${top.map((r: any) => r.CERT).join(" OR ")})`;
  const info = await query("institutions", { filters: certs, fields: "CERT,NAME,CITY,STALP,WEBADDR,SPECGRPN", limit: String(limit) });
  const banks: BankRecord[] = info.map((i: any) => ({
    id: `fdic-${i.CERT}`, name: i.NAME, country: "USA", headquarters: [i.CITY, i.STALP].filter(Boolean).join(", "),
    website: i.WEBADDR ? (/^https?:/i.test(i.WEBADDR) ? i.WEBADDR : `https://${i.WEBADDR}`) : null, classification: i.SPECGRPN ?? null, currency: "USD",
  }));
  const known = new Set(banks.map((b) => b.id));
  const statements: StatementRecord[] = [];
  for (let year = latest - 4; year <= latest; year++) {
    for (const r of await query("financials", { filters: `${certs} AND REPDTE:${year}1231`, fields, limit: String(limit) })) {
      if (!known.has(`fdic-${r.CERT}`)) continue;
      const k = (v: unknown) => num(v, 0.001);
      const rwa = k(r.RWAJT) || null;
      const tier1 = k(r.RBCT1J);
      const nii = k(r.NIM);
      const other = k(r.NONII);
      statements.push({
        bankId: `fdic-${r.CERT}`, fiscalYear: year, currency: "USD", publishedAt: `${year + 1}-03-01`,
        values: {
          totalAssets: k(r.ASSET), totalLiabilities: k(r.LIAB), totalEquity: k(r.EQTOT), totalDeposits: k(r.DEP), totalLoans: k(r.LNLSGR),
          netInterestIncome: nii, netProfit: k(r.NETINC), operatingIncome: nii !== null && other !== null ? nii + other : null,
          operatingExpenses: k(r.NONIX), cashAndEquivalents: k(r.CHBAL), riskWeightedAssets: rwa,
          // Community-bank-leverage-ratio filers report no risk-weighted figures.
          cet1Capital: rwa && num(r.RBCT1CER) ? (num(r.RBCT1CER)! / 100) * rwa : null, tier1Capital: tier1, totalCapital: rwa ? k(r.RBCT) || null : null,
          nonPerformingLoans: k(r.NCLNLS), loanLossReserves: k(r.LNATRES), loanLossProvisions: k(r.ELNATR), interestEarningAssets: k(r.ERNAST),
          leverageExposure: tier1 && num(r.RBC1AAJ) ? tier1 / (num(r.RBC1AAJ)! / 100) : null,
        },
      });
    }
  }
  return store(db, "fdic", "https://banks.data.fdic.gov", banks, statements);
}

const EBA = "https://www.eba.europa.eu/assets/TE2025/Full_database/883401";

async function* ebaRows(f: Fetch, file: string): AsyncGenerator<Record<string, string>> {
  const res = await get(f, `${EBA}/${file}`, {}, 600_000);
  let head: string[] | null = null;
  for await (const line of createInterface({ input: Readable.fromWeb(res.body as any), crlfDelay: Infinity })) {
    const cells = csvLine(head ? line : line.replace(/^﻿/, ""));
    if (!head) head = cells;
    else yield Object.fromEntries(head.map((h, i) => [h, cells[i]]));
  }
}

/** EU/EEA banks, year-end 2024, in EUR millions. The EBA has discontinued this exercise. */
export async function eba(db: Db, f: Fetch) {
  const meta = readSheet(Buffer.from(await (await get(f, `${EBA}/TR_Metadata.xlsx`)).arrayBuffer()), "List of Institutions");
  const names = new Map(meta.filter((r) => r.C?.length === 20 && r.D).map((r) => [r.C, r.D]));
  const iso3 = new Map(COUNTRIES.map((c) => [c[1], c[0]]));
  const data = new Map<string, { country: string; items: Map<string, number> }>();
  const add = (r: Record<string, string>, key: string) => {
    if (r.Period !== "202412") return;
    let bank = data.get(r.LEI_Code);
    if (!bank) data.set(r.LEI_Code, (bank = { country: r.NSA, items: new Map() }));
    const v = Number(r.Amount);
    if (Number.isFinite(v)) bank.items.set(key, (bank.items.get(key) ?? 0) + v);
  };
  const simple = new Set(["2521010", "2521214", "2521216", "2521001", "2520138", "2520102", "2520133", "2520101", "2520903", "2520301", "2520304", "2520316", "2520317", "2520318", "2520335"]);
  for await (const r of ebaRows(f, "tr_oth.csv")) {
    if (r.n_quarters !== "4") continue;
    if (simple.has(r.Item) && r.Exposure === "0" && r.ASSETS_FV === "0" && r.ASSETS_Stages === "0" && r.Financial_instruments === "0") add(r, r.Item);
    // Customer deposits: governments, other financial corporations, companies and households.
    if (r.Item === "2521215" && r.Financial_instruments === "30" && ["102", "202", "301", "401"].includes(r.Exposure)) add(r, "deposits");
  }
  for await (const r of ebaRows(f, "tr_cre.csv")) {
    if ((r.Item !== "2520603" && r.Item !== "2520613") || r.Portfolio !== "0" || r.Country !== "0" || r.Exposure !== "0" || r.Status !== "0" || r.NACE_codes !== "0") continue;
    if (r.Perf_Status === "0" || r.Perf_Status === "2") add(r, `${r.Item}:${r.Perf_Status}`);
  }
  const banks: BankRecord[] = [];
  const statements: StatementRecord[] = [];
  for (const [lei, d] of data) {
    const country = iso3.get(d.country);
    const name = names.get(lei);
    if (!country || !name) continue;
    const v = (k: string) => d.items.get(k) ?? null;
    const sum = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b);
    const abs = (a: number | null) => (a === null ? null : Math.abs(a));
    const id = `eba-${lei.toLowerCase()}`;
    banks.push({ id, name, country, currency: "EUR" });
    statements.push({
      bankId: id, fiscalYear: 2024, currency: "EUR", publishedAt: "2025-12-05",
      values: {
        totalAssets: v("2521010"), totalLiabilities: v("2521214"), totalEquity: v("2521216"), totalDeposits: v("deposits"), totalLoans: v("2520603:0"),
        netInterestIncome: sum(v("2520301"), v("2520304") === null ? null : -Math.abs(v("2520304")!)), netProfit: v("2520335"),
        operatingIncome: v("2520316"), operatingExpenses: sum(abs(v("2520317")), abs(v("2520318"))), cashAndEquivalents: v("2521001"),
        riskWeightedAssets: v("2520138"), cet1Capital: v("2520102"), tier1Capital: v("2520133"), totalCapital: v("2520101"),
        nonPerformingLoans: v("2520603:2"), loanLossReserves: abs(v("2520613:2")), leverageExposure: v("2520903"),
      },
    });
  }
  return store(db, "eba_te", "https://www.eba.europa.eu/risk-and-data-analysis/risk-analysis/eu-wide-transparency-exercise", banks, statements);
}

const APRA_URL =
  "https://www.apra.gov.au/system/files/2026-09/Authorised%20deposit-taking%20institution%20centralised%20publication%20-%20March%202013%20to%20June%202026%20%281%29.xlsx";
/** Australian product-data brands and the APRA entity that holds the deposits. */
export const AU_BANKS = [
  { id: "au-cba", entity: /^Commonwealth Bank of Australia$/i, name: "Commonwealth Bank of Australia" },
  { id: "au-westpac", entity: /^Westpac Banking Corporation$/i, name: "Westpac Banking Corporation" },
  { id: "au-nab", entity: /^National Australia Bank Limited$/i, name: "National Australia Bank Limited" },
  { id: "au-anz", entity: /^Australia and New Zealand Banking Group Limited$/i, name: "Australia and New Zealand Banking Group Limited" },
  { id: "au-ing", entity: /^ING Bank \(Australia\) Limited$/i, name: "ING Bank (Australia) Limited" },
  { id: "au-suncorp", entity: /^(Norfina|Suncorp-Metway)/i, name: "Suncorp Bank" },
  { id: "au-bendigo", entity: /^Bendigo and Adelaide Bank Limited$/i, name: "Bendigo and Adelaide Bank Limited" },
  { id: "au-macquarie", entity: /^Macquarie Bank Limited$/i, name: "Macquarie Bank Limited" },
];

/** Capital and liquidity only (June year-ends); AUD millions. */
export async function apra(db: Db, f: Fetch) {
  const rows = readSheet(Buffer.from(await (await get(f, APRA_URL)).arrayBuffer()), "Table 4");
  const banks: BankRecord[] = AU_BANKS.map((b) => ({ id: b.id, name: b.name, country: "AUS", currency: "AUD" }));
  const statements: StatementRecord[] = [];
  const latest = new Date().getUTCFullYear();
  for (const r of rows) {
    const bank = AU_BANKS.find((b) => b.entity.test(r.C ?? ""));
    if (!bank || !Number(r.D)) continue;
    const date = new Date(Date.UTC(1899, 11, 30) + Number(r.D) * 86_400_000);
    const year = date.getUTCFullYear();
    if (date.getUTCMonth() !== 5 || year < latest - 4) continue;
    statements.push({
      bankId: bank.id, fiscalYear: year, currency: "AUD", publishedAt: [`${year}-09-17`, today()].sort()[0],
      values: { cet1Capital: num(r.G), tier1Capital: num(r.H), totalCapital: num(r.I), riskWeightedAssets: num(r.J), reportedLcr: num(r.U), reportedNsfr: num(r.V) },
    });
  }
  return store(db, "apra", "https://www.apra.gov.au/quarterly-authorised-deposit-taking-institution-statistics", banks.filter((b) => statements.some((s) => s.bankId === b.id)), statements);
}
