import type { Queryable } from "../db/client.ts";

export interface ProductRow {
  id: string; bank_id: string | null; issuer_name: string; country_iso3: string; country_name: string; category: string; name: string;
  currency_code: string; interest_rate: number | null; rate_basis: "APR" | "APY"; compounding: string; rate_type: string | null;
  is_promotional: boolean; maturity_months: number | null; min_amount: number | null; max_amount: number | null; upfront_fee: number | null;
  annual_fee: number | null; withdrawal_restrictions: string | null; early_termination: string | null; tax_treatment: string | null;
  repayment_terms: string | null; deposit_insured: string; effective_date: string | null; last_verified_at: string | null;
  source_id: string; source_url: string | null; data_class: string;
  comparison_rate?: number | null; conditions?: string | null;
  eligibility: { residency: string; customerType: string; status: string; note: string | null }[];
}

export interface ProductFilter {
  includeSimulated: boolean;
  category?: string;
  currency?: string;
  country?: string;
  bankId?: string;
  search?: string;
  sort?: "rate_desc" | "rate_asc" | "name" | "maturity";
  limit?: number;
  offset?: number;
}

const ORDER = {
  rate_desc: "p.interest_rate DESC NULLS LAST",
  rate_asc: "p.interest_rate ASC NULLS LAST",
  name: "p.name",
  maturity: "p.maturity_months ASC NULLS FIRST",
} as const;

export async function listProducts(q: Queryable, f: ProductFilter): Promise<{ items: ProductRow[]; total: number }> {
  const params: unknown[] = [];
  const where: string[] = [];
  const add = (clause: (p: string) => string, v: unknown) => where.push(clause(`$${params.push(v)}`));
  if (!f.includeSimulated) where.push("p.data_class <> 'simulated'");
  if (f.category) add((p) => `p.category = ${p}`, f.category);
  if (f.currency) add((p) => `p.currency_code = ${p}`, f.currency);
  if (f.country) add((p) => `p.country_iso3 = ${p}`, f.country);
  if (f.bankId) add((p) => `p.bank_id = ${p}`, f.bankId);
  if (f.search) add((p) => `(p.name ILIKE ${p} OR p.issuer_name ILIKE ${p})`, `%${f.search.replace(/[\\%_]/g, "\\$&")}%`);
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = (await q.query<{ n: number }>(`SELECT count(*)::int AS n FROM financial_products p ${clause}`, params))[0].n;
  const items = await q.query<ProductRow>(
    `SELECT p.*, c.name AS country_name,
       COALESCE((SELECT json_agg(json_build_object('residency', e.residency, 'customerType', e.customer_type, 'status', e.status, 'note', e.note))
         FROM product_eligibility e WHERE e.product_id = p.id), '[]') AS eligibility
     FROM financial_products p JOIN countries c ON c.iso3 = p.country_iso3 ${clause}
     ORDER BY ${ORDER[f.sort ?? "name"]}, p.id LIMIT $${params.push(f.limit ?? 1000)} OFFSET $${params.push(f.offset ?? 0)}`,
    params,
  );
  return { items, total };
}
