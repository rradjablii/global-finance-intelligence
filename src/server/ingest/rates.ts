/** Market and bank interest rates, banking-sector capital and US Treasury yields. */
import type { Db } from "../db/client.ts";
import { insertMany } from "../db/insert.ts";
import { COUNTRIES } from "../../shared/reference.ts";
import { csvLine, endOfMonth, get, today, type Fetch } from "./http.ts";

export interface RateRow {
  currency_code: string; country_iso3: string | null; rate_type: string; rate: number; period_end: string; published_at: string;
  source_id: string; source_url: string; data_class: string; verification_status: string;
}

export async function ecbCsv(f: Fetch, path: string) {
  const lines = (await (await get(f, `https://data-api.ecb.europa.eu/service/data/${path}&format=csvdata`)).text()).trim().split("\n");
  const head = csvLine(lines[0]);
  return lines.slice(1).map((l) => {
    const cells = csvLine(l);
    return Object.fromEntries(head.map((h, i) => [h, cells[i]]));
  });
}

export const EURO = ["DE", "FR", "NL", "LU", "IE", "BE", "AT", "IT", "ES"];
const iso3 = new Map(COUNTRIES.map((c) => [c[1], c[0]]));

/** ECB MIR: average rates on new business, euro-area countries. */
export async function mirRates(f: Fetch): Promise<RateRow[]> {
  const out: RateRow[] = [];
  // Household time deposits up to one year; household loans for house purchase.
  for (const [rate_type, key] of [["deposit_avg", "B.L22.F.R.A.2250.EUR.N"], ["lending_avg", "B.A2C.A.R.A.2250.EUR.N"], ["consumer_loan", "B.A2B.A.R.A.2250.EUR.N"]]) {
    for (const r of await ecbCsv(f, `MIR/M.${EURO.join("+")}.${key}?startPeriod=2016-01`)) {
      const date = endOfMonth(r.TIME_PERIOD);
      if (r.OBS_VALUE === "" || !iso3.has(r.REF_AREA) || date > today()) continue;
      out.push({
        currency_code: "EUR", country_iso3: iso3.get(r.REF_AREA)!, rate_type, rate: Number((Number(r.OBS_VALUE) / 100).toFixed(8)),
        period_end: date, published_at: date, source_id: "ecb_mir", source_url: "https://data.ecb.europa.eu/data/datasets/MIR",
        data_class: "verified_official", verification_status: "verified",
      });
    }
  }
  return out;
}

/** ECB consolidated banking data: CET1 ratio of domestic banks. */
export async function cbdCet1(f: Fetch) {
  const areas = [...EURO, "SE", "DK", "PL", "CZ", "HU", "RO"];
  const rows = await ecbCsv(f, `CBD2/Q.${areas.join("+")}.W0.11._Z._Z.A.A.I4008._Z._Z._Z._Z._Z._Z.PC?startPeriod=2018-Q1`);
  return rows
    .filter((r) => r.OBS_VALUE !== "" && iso3.has(r.REF_AREA))
    .map((r) => {
      const [y, q] = r.TIME_PERIOD.split("-Q");
      const date = endOfMonth(`${y}-${Number(q) * 3}`);
      return {
        indicator_code: "bank_cet1", country_iso3: iso3.get(r.REF_AREA)!, value: Number(r.OBS_VALUE), unit: "%", period_end: date, published_at: date,
        source_id: "ecb_cbd", source_url: "https://data.ecb.europa.eu/data/datasets/CBD2", data_class: "verified_official", verification_status: "verified",
      };
    });
}

async function fredObservations(f: Fetch, series: string, key: string, extra = "") {
  const url = `https://api.stlouisfed.org/fred/series/observations?series_id=${series}&observation_start=2016-01-01&file_type=json${extra}&api_key=${encodeURIComponent(key)}`;
  const body: any = await (await get(f, url)).json();
  return (body.observations ?? []).filter((o: any) => o.value !== "." && Number.isFinite(Number(o.value))) as { date: string; value: string }[];
}

/** 3-month interbank rates by country plus US deposit and mortgage averages. */
export async function fredRates(f: Fetch, key: string): Promise<{ rows: RateRow[]; missing: string[] }> {
  const rows: RateRow[] = [];
  const missing: string[] = [];
  const add = async (series: string, currency: string, country: string | null, rate_type: string) => {
    try {
      for (const o of await fredObservations(f, series, key, "&frequency=m")) {
        const date = endOfMonth(o.date.slice(0, 7));
        if (date > today()) continue;
        rows.push({
          currency_code: currency, country_iso3: country, rate_type, rate: Number((Number(o.value) / 100).toFixed(8)), period_end: date, published_at: date,
          source_id: "fred_series", source_url: `https://fred.stlouisfed.org/series/${series}`, data_class: "verified_institutional", verification_status: "verified",
        });
      }
    } catch {
      missing.push(series);
    }
  };
  const seen = new Set<string>();
  await add("IR3TIB01EZM156N", "EUR", null, "interbank_3m");
  for (const c of COUNTRIES) {
    if (c[5] === "EUR" || seen.has(c[5])) continue;
    seen.add(c[5]);
    await add(`IR3TIB01${c[1]}M156N`, c[5], null, "interbank_3m");
  }
  await add("NDR12MCD", "USD", "USA", "deposit_avg");
  await add("MORTGAGE30US", "USD", "USA", "lending_avg");
  await add("TERMCBPER24NS", "USD", "USA", "consumer_loan");
  return { rows, missing };
}

export const TREASURIES: [string, number, string][] = [["DGS3MO", 3, "3-month"], ["DGS6MO", 6, "6-month"], ["DGS1", 12, "1-year"], ["DGS2", 24, "2-year"], ["DGS10", 120, "10-year"]];

/** Latest US Treasury constant-maturity yields as investable-instrument references. */
export async function treasuries(db: Db, f: Fetch, key: string) {
  const products: Record<string, unknown>[] = [];
  const securities: Record<string, unknown>[] = [];
  for (const [series, tenor, label] of TREASURIES) {
    const o = (await fredObservations(f, series, key)).at(-1);
    if (!o) continue;
    const id = `ust-${tenor}m`;
    const url = `https://fred.stlouisfed.org/series/${series}`;
    const rate = Number((Number(o.value) / 100).toFixed(8));
    securities.push({ id: `${id}-${o.date}`, country_iso3: "USA", currency_code: "USD", name: `US Treasury ${label}`, tenor_months: tenor, yield: rate, as_of: o.date, source_id: "fred_series", data_class: "verified_institutional" });
    products.push({
      id, bank_id: null, issuer_name: "US Treasury", country_iso3: "USA", category: "government_bond", name: `${label} constant-maturity yield`,
      currency_code: "USD", interest_rate: rate, rate_basis: "APY", compounding: "annual", rate_type: "fixed", maturity_months: tenor,
      withdrawal_restrictions: "Secondary market sale carries price risk", deposit_insured: "not_applicable", effective_date: o.date,
      last_verified_at: today(), source_id: "fred_series", source_url: url, data_class: "verified_institutional",
    });
  }
  if (!products.length) return;
  await db.tx(async (q) => {
    await insertMany(q, "sovereign_securities", securities);
    await insertMany(q, "financial_products", products, "ON CONFLICT (id) DO UPDATE SET interest_rate = EXCLUDED.interest_rate, effective_date = EXCLUDED.effective_date, last_verified_at = EXCLUDED.last_verified_at");
    await insertMany(q, "product_eligibility", products.flatMap((p) =>
      ["resident", "non_resident"].map((residency) => ({ product_id: p.id, residency, customer_type: "individual", status: "unknown", note: "Depends on broker and jurisdiction" }))));
    await insertMany(q, "product_rate_history", products.map((p) => ({ product_id: p.id, observed_at: p.effective_date, interest_rate: p.interest_rate, source_url: p.source_url })));
  });
}
