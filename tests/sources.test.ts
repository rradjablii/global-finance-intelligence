/** Parsers for real data providers, using hand-built samples. */
import { describe, expect, it } from "vitest";
import { createDb } from "../src/server/db/client.ts";
import { migrate } from "../src/server/db/migrate.ts";
import { seedReference } from "../src/server/db/seed.ts";
import { ingest } from "../src/server/ingest/index.ts";
import { months, toProducts } from "../src/server/ingest/products.ts";
import { csvLine } from "../src/server/ingest/http.ts";
import { computeRatios, type Statement } from "../src/core/ratios.ts";

describe("product reference data", () => {
  it("parses ISO durations", () => {
    expect(["P6M", "P1Y", "P90D", "P1Y6M", "P7D", "junk"].map(months)).toEqual([6, 12, 3, 18, null, null]);
  });
  const rate = (r: string, term: string, min: string) => ({ depositRateType: "FIXED", rate: r, additionalValue: term, tiers: [{ unitOfMeasure: "DOLLAR", minimumValue: min }] });
  it("takes the smallest tier per term and never assumes eligibility", () => {
    const out = toProducts("au-x", "Bank X", "https://x", {
      productId: "td", productCategory: "TERM_DEPOSITS", name: "Term Deposit",
      depositRates: [rate("0.050", "P12M", "500000"), rate("0.040", "P12M", "1000"), rate("0.045", "P12M", "1000"), rate("0.030", "P6M", "1000")],
    });
    expect(out.map((p) => [p.maturity_months, p.interest_rate, p.min_amount])).toEqual([[12, 0.045, 1000], [6, 0.03, 1000]]);
    expect(out[0]).toMatchObject({ category: "term_deposit", data_class: "verified_institutional", business: false });
  });
  it("keeps conditional bonuses out of the rate and takes the lowest loan rate", () => {
    const [savings] = toProducts("au-x", "Bank X", "https://x", {
      productId: "s", productCategory: "TRANS_AND_SAVINGS_ACCOUNTS", name: "Bonus Saver",
      depositRates: [{ depositRateType: "VARIABLE", rate: "0.001" }, { depositRateType: "BONUS", rate: "0.04" }],
    });
    expect(savings).toMatchObject({ category: "savings", interest_rate: 0.001 });
    expect(savings.withdrawal_restrictions).toContain("4.00%");
    const loans = toProducts("au-x", "Bank X", "https://x", {
      productId: "m", productCategory: "RESIDENTIAL_MORTGAGES", name: "Home",
      lendingRates: [{ lendingRateType: "VARIABLE", rate: "0.07" }, { lendingRateType: "VARIABLE", rate: "0.062" }, { lendingRateType: "FIXED", rate: "0.059", additionalValue: "P3Y" }],
    });
    expect(loans.map((p) => [p.interest_rate, p.maturity_months])).toEqual([[0.062, null], [0.059, null]]);
  });
});

describe("supervisory data", () => {
  it("loads US banks from FDIC thousands into millions, idempotently", async () => {
    const db = await createDb();
    await migrate(db);
    await seedReference(db);
    const stub = (async (url: any) => {
      const u = new URL(String(url));
      const row = u.pathname.endsWith("institutions")
        ? { CERT: 1, NAME: "Stub Bank", CITY: "A", STALP: "NY", WEBADDR: "stub.example" }
        : { CERT: 1, ASSET: 5_000_000, DEP: 4_000_000, LNLSGR: 2_000_000, RWAJT: 3_000_000, RBCT1CER: 12, NCLNLS: 20_000, EQTOT: 500_000 };
      return Response.json({ data: [{ data: row }] });
    }) as typeof fetch;
    expect(await ingest(db, "fdic", { fetch: stub })).toMatchObject({ status: "succeeded", inserted: 5 });
    expect(await ingest(db, "fdic", { fetch: stub })).toMatchObject({ inserted: 0, skipped: 5 });
    const [s] = await db.query("SELECT total_assets, cet1_capital, data_class FROM bank_statements ORDER BY fiscal_year DESC LIMIT 1");
    expect(s).toEqual({ total_assets: 5000, cet1_capital: 360, data_class: "verified_official" });
    await db.close();
  });
  it("uses published liquidity ratios when components are absent", () => {
    const r = computeRatios({ fiscalYear: 2026, reportedLcr: 1.31, reportedNsfr: 1.13 } as Statement);
    expect([r.lcr, r.nsfr, r.cet1]).toEqual([1.31, 1.13, null]);
  });
  it("splits quoted CSV lines", () => {
    expect(csvLine('"a,b","c""d",1\r')).toEqual(["a,b", 'c"d', "1"]);
  });
});
