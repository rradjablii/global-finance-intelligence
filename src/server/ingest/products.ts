/**
 * Australian Consumer Data Right "product reference data": the banks' own public,
 * unauthenticated APIs. Eligibility for a particular customer is never assumed.
 */
import type { Db, Queryable } from "../db/client.ts";
import { insertMany } from "../db/insert.ts";
import { AU_BANKS } from "./banks.ts";
import { get, today, type Fetch } from "./http.ts";

const HOLDERS: Record<string, string> = {
  "au-cba": "https://api.commbank.com.au/public", "au-westpac": "https://digital-api.westpac.com.au", "au-nab": "https://openbank.api.nab.com.au",
  "au-anz": "https://api.anz", "au-ing": "https://id.ob.ing.com.au", "au-suncorp": "https://id-ob.suncorpbank.com.au",
  "au-bendigo": "https://api.cdr.bendigobank.com.au", "au-macquarie": "https://api.macquariebank.io",
};
const WANTED = new Set(["TERM_DEPOSITS", "TRANS_AND_SAVINGS_ACCOUNTS", "RESIDENTIAL_MORTGAGES", "PERS_LOANS", "BUSINESS_LOANS"]);

/** Versions differ between holders: step through until one is accepted. */
async function cdr(f: Fetch, url: string, versions: number[]): Promise<any> {
  let last: unknown;
  for (const v of versions) {
    try {
      return await (await get(f, url, { headers: { "x-v": String(v), "x-min-v": "1", accept: "application/json" } }, 30_000)).json();
    } catch (e) {
      last = e;
      if ((e as any).status !== 406) break;
    }
  }
  throw last;
}

/** "P6M" -> 6, "P1Y" -> 12, "P90D" -> 3. Ranges use their first value. */
export function months(duration: unknown): number | null {
  const m = /^P(?:(\d+)Y)?(?:(\d+)M)?(?:(\d+)W)?(?:(\d+)D)?/.exec(String(duration ?? ""));
  if (!m) return null;
  const n = Number(m[1] ?? 0) * 12 + Number(m[2] ?? 0) + Math.round((Number(m[3] ?? 0) * 7 + Number(m[4] ?? 0)) / 30.4);
  return n >= 1 && n <= 600 ? n : null;
}

const minTier = (r: any): number => {
  const t = (r.tiers ?? []).find((x: any) => x.unitOfMeasure === "DOLLAR");
  return Number(t?.minimumValue ?? 0);
};
const compounding = (frequency: unknown) =>
  (({ P1M: "monthly", P3M: "quarterly", P6M: "semiannual", P1Y: "annual", P12M: "annual" }) as Record<string, string>)[String(frequency)] ?? "simple";

/** Smallest balance tier first, then the highest rate offered at that tier. */
function entry<T extends { rate: string }>(rates: T[]): T | undefined {
  return [...rates].filter((r) => Number.isFinite(Number(r.rate))).sort((a, b) => minTier(a) - minTier(b) || Number(b.rate) - Number(a.rate))[0];
}

export function toProducts(bankId: string, bankName: string, base: string, p: any) {
  const eligibility: string[] = (p.eligibility ?? []).map((e: any) => e.eligibilityType);
  const business = eligibility.includes("BUSINESS") || p.productCategory === "BUSINESS_LOANS" || /business|corporate/i.test(p.name);
  const conditions = (p.eligibility ?? [])
    .map((e: any) => [e.eligibilityType, e.additionalValue, e.additionalInfo].filter((x) => String(x ?? "").trim()).join(": "))
    .filter(Boolean).join("; ").slice(0, 600) || null;
  const out: Record<string, any>[] = [];
  const make = (suffix: string, fields: Record<string, any>) =>
    out.push({
      id: `${bankId}-${p.productId}${suffix}`.toLowerCase().replace(/[^a-z0-9-]/g, "-"), bank_id: bankId, issuer_name: bankName, country_iso3: "AUS",
      currency_code: "AUD", name: p.name, rate_basis: "APR", compounding: "simple", rate_type: null, is_promotional: false, maturity_months: null,
      min_amount: null, max_amount: null, upfront_fee: null, annual_fee: null, withdrawal_restrictions: null, early_termination: null,
      tax_treatment: "Not specified by the source", repayment_terms: null, comparison_rate: null, conditions, deposit_insured: "unknown", effective_date: p.lastUpdated?.slice(0, 10) ?? null,
      last_verified_at: today(), source_id: "cdr_au", source_url: p.additionalInformation?.overviewUri || p.applicationUri || `${base}/cds-au/v1/banking/products`,
      data_class: "verified_institutional", business, ...fields,
    });

  const deposits: any[] = p.depositRates ?? [];
  const lending: any[] = p.lendingRates ?? [];
  if (p.productCategory === "TERM_DEPOSITS") {
    const byTerm = new Map<number, any[]>();
    for (const r of deposits.filter((x) => x.depositRateType === "FIXED")) {
      const m = months(r.additionalValue);
      if (m) byTerm.set(m, [...(byTerm.get(m) ?? []), r]);
    }
    for (const [m, list] of byTerm) {
      const r = entry(list);
      if (r) make(`-${m}m`, {
        category: business ? "corporate_deposit" : "term_deposit", name: `${p.name} · ${m} months`, interest_rate: Number(r.rate), rate_type: "fixed",
        maturity_months: m, compounding: compounding(r.applicationFrequency), min_amount: minTier(r) || null, deposit_insured: "yes",
        withdrawal_restrictions: "Fixed term; see the bank's terms", early_termination: "See the bank's terms",
      });
    }
  } else if (p.productCategory === "TRANS_AND_SAVINGS_ACCOUNTS") {
    const variable = entry(deposits.filter((x) => x.depositRateType === "VARIABLE" || x.depositRateType === "FLOATING"));
    const bonus = Math.max(0, ...deposits.filter((x) => x.depositRateType === "BONUS").map((x) => Number(x.rate) || 0));
    const intro = entry(deposits.filter((x) => x.depositRateType === "INTRODUCTORY"));
    const savings = /sav|saver|bonus|cash|notice|invest/i.test(p.name);
    if (variable) make("", {
      category: business ? (savings ? "corporate_deposit" : "current_account") : savings ? "savings" : "current_account",
      interest_rate: Number(variable.rate), rate_type: "floating", compounding: compounding(variable.applicationFrequency),
      min_amount: minTier(variable) || null, deposit_insured: "yes",
      withdrawal_restrictions: bonus ? `Base rate shown. A conditional bonus of up to ${(bonus * 100).toFixed(2)}% may apply` : null,
    });
    if (intro && savings && !business) make("-intro", {
      category: "savings", name: `${p.name} (introductory)`, interest_rate: Number(intro.rate), rate_type: "floating", is_promotional: true,
      maturity_months: months(intro.additionalValue), deposit_insured: "yes",
      withdrawal_restrictions: "Introductory rate as published; confirm whether it includes the base rate",
    });
  } else {
    const category = p.productCategory === "RESIDENTIAL_MORTGAGES" ? "mortgage" : p.productCategory === "PERS_LOANS" ? "personal_loan" : "business_loan";
    // Lowest advertised rate per rate type and fixed term.
    const groups = new Map<string, any>();
    for (const r of lending) {
      if (!["FIXED", "VARIABLE", "FLOATING"].includes(r.lendingRateType) || !(Number(r.rate) > 0)) continue;
      const fixed = r.lendingRateType === "FIXED" ? months(r.additionalValue) : null;
      const key = r.lendingRateType === "FIXED" ? `fixed-${fixed ?? "x"}` : "variable";
      if (!groups.has(key) || Number(r.rate) < Number(groups.get(key).rate)) groups.set(key, r);
    }
    for (const [key, r] of groups) {
      const fixed = key.startsWith("fixed");
      make(`-${key}`, {
        category, name: `${p.name} · ${fixed ? `fixed${key.endsWith("x") ? "" : ` ${key.slice(6)} months`}` : "variable"}`,
        comparison_rate: Number(r.comparisonRate) > 0 ? Number(r.comparisonRate) : null,
        // For fixed-rate personal and business loans the fixed period is the offered term.
        maturity_months: fixed && category !== "mortgage" && !key.endsWith("x") ? Number(key.slice(6)) : null,
        interest_rate: Number(r.rate), rate_type: fixed ? "fixed" : "floating", compounding: "monthly", deposit_insured: "not_applicable",
        repayment_terms: "Lowest advertised rate for this type. Loan term, fees and your pricing tier are not captured",
      });
    }
  }
  return out;
}

async function pool<T, R>(items: T[], size: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

export async function cdrAustralia(db: Db, f: Fetch) {
  const all: Record<string, any>[] = [];
  const failures: string[] = [];
  for (const bank of AU_BANKS) {
    const base = HOLDERS[bank.id];
    try {
      const list: any[] = [];
      for (let page = 1; page <= 10; page++) {
        const body = await cdr(f, `${base}/cds-au/v1/banking/products?page-size=100&page=${page}`, [4, 5, 3, 6]);
        list.push(...body.data.products);
        if (page >= (body.meta?.totalPages ?? 1)) break;
      }
      let missed = 0;
      const details = await pool(list.filter((p) => WANTED.has(p.productCategory)), 4, async (p) => {
        try {
          return (await cdr(f, `${base}/cds-au/v1/banking/products/${encodeURIComponent(p.productId)}`, [7, 6, 5, 4, 3])).data;
        } catch {
          missed++;
          return null;
        }
      });
      for (const d of details) if (d) all.push(...toProducts(bank.id, bank.name, base, d));
      if (missed) failures.push(`${bank.name}: ${missed} products unavailable`);
    } catch (e) {
      failures.push(`${bank.name}: ${(e as Error).message}`);
    }
  }
  if (!all.length) throw new Error(failures[0] ?? "no products returned");

  await db.tx(async (q: Queryable) => {
    await insertMany(q, "banks", AU_BANKS.map((b) => ({
      id: b.id, name: b.name, country_iso3: "AUS", operating_currencies: ["AUD"], source_id: "cdr_au",
      source_url: HOLDERS[b.id], data_class: "verified_institutional",
    })));
    const unique = [...new Map(all.map((p) => [p.id, p])).values()];
    const rows = unique.map(({ business: _b, ...row }) => row);
    const updates = Object.keys(rows[0]).filter((c) => c !== "id").map((c) => `${c} = EXCLUDED.${c}`).join(", ");
    await insertMany(q, "financial_products", rows, `ON CONFLICT (id) DO UPDATE SET ${updates}`);
    await insertMany(q, "product_eligibility", unique.flatMap((p) =>
      ["resident", "non_resident"].map((residency) => ({
        product_id: p.id, residency, customer_type: p.business ? "business" : "individual", status: "unknown", note: "Check the bank's eligibility conditions",
      }))));
    await insertMany(q, "product_rate_history", rows.map((p) => ({ product_id: p.id, observed_at: today(), interest_rate: p.interest_rate, source_url: p.source_url })));
  });
  return { inserted: new Set(all.map((p) => p.id)).size, skipped: 0, message: failures.length ? failures.join("; ") : null };
}
