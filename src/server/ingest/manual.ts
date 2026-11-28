/** Manually verified records: every record must cite a source document. */
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { insertMany } from "../db/insert.ts";
import { materialiseRatios } from "../db/seed.ts";
import { STATEMENT_COLUMNS } from "../repos/banks.ts";

const date = z.iso.date();
const httpUrl = z.url({ protocol: /^https?$/ });
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]{1,60}$/);
const cls = z.enum(["verified_official", "verified_institutional", "third_party", "estimated"]);
const provenance = { sourceUrl: httpUrl, dataClass: cls, publishedAt: date };

const statementValues = Object.fromEntries(Object.keys(STATEMENT_COLUMNS).map((k) => [k, z.number().finite().nullable().optional()]));

export const importSchema = z.object({
  observations: z.array(z.object({ indicator: z.string(), country: z.string().length(3), value: z.number().finite(), periodEnd: date, ...provenance })).max(2000).default([]),
  banks: z.array(z.object({
    id: slug, name: z.string().min(2).max(200), country: z.string().length(3), headquarters: z.string().optional(), website: httpUrl.optional(),
    classification: z.string().optional(), operatingCurrencies: z.array(z.string().length(3)).default([]), sourceUrl: httpUrl, dataClass: cls,
  })).max(500).default([]),
  statements: z.array(z.object({ bankId: slug, fiscalYear: z.int().min(1990).max(2100), currency: z.string().length(3), ...statementValues, ...provenance })).max(2000).default([]),
  products: z.array(z.object({
    id: slug, bankId: slug.nullable().default(null), issuerName: z.string().min(2), country: z.string().length(3), currency: z.string().length(3),
    category: z.enum(["savings", "term_deposit", "current_account", "personal_loan", "business_loan", "mortgage", "corporate_deposit", "government_bond", "money_market", "other"]),
    name: z.string().min(2), interestRate: z.number().min(-0.2).max(5).nullable(), rateBasis: z.enum(["APR", "APY"]), maturityMonths: z.int().positive().nullable().default(null),
    minAmount: z.number().nonnegative().nullable().default(null), depositInsured: z.enum(["yes", "no", "unknown", "not_applicable"]).default("unknown"),
    isPromotional: z.boolean().default(false), effectiveDate: date, lastVerifiedAt: date, sourceUrl: httpUrl, dataClass: cls,
  })).max(2000).default([]),
});

export async function importRecords(db: Db, input: z.infer<typeof importSchema>) {
  return db.tx(async (q) => {
    const units = new Map((await q.query<{ code: string; unit: string }>("SELECT code, unit FROM economic_indicators")).map((r) => [r.code, r.unit]));
    const source_id = "manual";
    const status = (c: string) => (c.startsWith("verified") ? "verified" : "unverified");
    const observations = await insertMany(q, "economic_observations", input.observations.map((o) => {
      if (!units.has(o.indicator)) throw new RangeError(`Unknown indicator: ${o.indicator}`);
      return {
        indicator_code: o.indicator, country_iso3: o.country, value: o.value, unit: units.get(o.indicator), period_end: o.periodEnd,
        published_at: o.publishedAt, source_id, source_url: o.sourceUrl, data_class: o.dataClass, verification_status: status(o.dataClass),
      };
    }));
    const banks = await insertMany(q, "banks", input.banks.map((b) => ({
      id: b.id, name: b.name, country_iso3: b.country, headquarters: b.headquarters, website: b.website, classification: b.classification,
      operating_currencies: b.operatingCurrencies, source_id, source_url: b.sourceUrl, data_class: b.dataClass,
    })));
    const statements = await insertMany(q, "bank_statements", input.statements.map((s: any) => ({
      bank_id: s.bankId, fiscal_year: s.fiscalYear, currency_code: s.currency, published_at: s.publishedAt, source_id,
      source_url: s.sourceUrl, data_class: s.dataClass,
      ...Object.fromEntries(Object.entries(STATEMENT_COLUMNS).map(([k, col]) => [col, s[k] ?? null])),
    })));
    const products = await insertMany(q, "financial_products", input.products.map((p) => ({
      id: p.id, bank_id: p.bankId, issuer_name: p.issuerName, country_iso3: p.country, currency_code: p.currency, category: p.category,
      name: p.name, interest_rate: p.interestRate, rate_basis: p.rateBasis, maturity_months: p.maturityMonths, min_amount: p.minAmount,
      deposit_insured: p.depositInsured, is_promotional: p.isPromotional, effective_date: p.effectiveDate, last_verified_at: p.lastVerifiedAt,
      source_id, source_url: p.sourceUrl, data_class: p.dataClass,
    })));
    await materialiseRatios(q);
    return { observations, banks, statements, products };
  });
}
