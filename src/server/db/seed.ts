/**
 * Reference data plus development fixtures. Every fixture value is SIMULATED:
 * generated from a seeded random generator around illustrative anchors. Bank
 * names are fictional. Nothing here describes a real institution or offer.
 */
import type { Db, Queryable } from "./client.ts";
import { insertMany } from "./insert.ts";
import { COUNTRIES, CURRENCIES, DEPOSIT_SCHEMES, INDICATORS, REGIONS } from "../../shared/reference.ts";
import { rng } from "../../core/montecarlo.ts";
import { MODELS } from "../../core/scoring.ts";
import { SCENARIOS } from "../../core/stress.ts";
import { theoreticalForward } from "../../core/fx.ts";
import { computeRatios } from "../../core/ratios.ts";
import { toStatement } from "../repos/banks.ts";

export const FIXTURE_SOURCE = "fixtures";
const PEGS: Record<string, string> = {
  USD: "Floating", GBP: "Floating", EUR: "Floating (euro area)", CHF: "Floating (managed episodes)", JPY: "Floating", CAD: "Floating",
  AUD: "Floating", SGD: "Managed band", SEK: "Floating", NOK: "Floating", DKK: "Pegged to EUR", HKD: "Currency board (USD)",
};

export async function seedReference(db: Db): Promise<void> {
  await db.tx(async (q) => {
    await insertMany(q, "regions", Object.entries(REGIONS).map(([code, name]) => ({ code, name })));
    await insertMany(q, "currencies", Object.entries(CURRENCIES).map(([code, name]) => ({ code, name })));
    await insertMany(q, "countries", COUNTRIES.map(([iso3, iso2, iso_numeric, name, region_code, currency_code, phase, latitude, longitude]) => ({
      iso3, iso2, iso_numeric, name, region_code, currency_code, phase, latitude, longitude,
      exchange_rate_regime: PEGS[currency_code] ?? null,
    })));
    await insertMany(q, "economic_indicators", INDICATORS.map(([code, name, unit, category]) => ({ code, name, unit, category })));
    await insertMany(q, "data_providers", [
      { id: "gfi", name: "GFI development fixtures", url: null, license: "Internal. Simulated values, not for any decision.", access: "Bundled" },
      { id: "worldbank", name: "World Bank Open Data", url: "https://data.worldbank.org", license: "CC BY 4.0 (check per-series terms)", access: "Public API, no key" },
      { id: "ecb", name: "European Central Bank Data Portal", url: "https://data.ecb.europa.eu", license: "Free reuse with source attribution", access: "Public API, no key" },
      { id: "bis", name: "Bank for International Settlements", url: "https://data.bis.org", license: "BIS terms of use; attribution required", access: "Public API, no key" },
      { id: "fred", name: "Federal Reserve Economic Data", url: "https://fred.stlouisfed.org", license: "FRED terms; some series are third-party copyright", access: "API key required" },
      { id: "manual", name: "Manually verified records", url: null, license: "Depends on the cited document", access: "Import endpoint" },
    ]);
    await insertMany(q, "data_sources", [
      { id: FIXTURE_SOURCE, provider_id: "gfi", name: "Development fixtures (simulated)", url: null, is_fixture: true, refresh_frequency: "Static" },
      { id: "worldbank_wdi", provider_id: "worldbank", name: "World Development Indicators / Governance", url: "https://api.worldbank.org/v2", is_fixture: false, refresh_frequency: "Annual series, revised quarterly" },
      { id: "ecb_fx", provider_id: "ecb", name: "Euro reference rates (month-end)", url: "https://data-api.ecb.europa.eu/service/data/EXR", is_fixture: false, refresh_frequency: "Monthly" },
      { id: "bis_policy", provider_id: "bis", name: "Central bank policy rates", url: "https://stats.bis.org/api/v1/data/WS_CBPOL", is_fixture: false, refresh_frequency: "Monthly" },
      { id: "fred_series", provider_id: "fred", name: "FRED 10-year government yields", url: "https://api.stlouisfed.org/fred", is_fixture: false, refresh_frequency: "Monthly" },
      { id: "manual", provider_id: "manual", name: "Manual import", url: null, is_fixture: false, refresh_frequency: "Ad hoc" },
    ]);
    for (const m of MODELS) {
      await insertMany(q, "model_definitions", [{ id: m.id, name: m.name, description: "Research score 0-100, higher is safer. Not a credit rating." }]);
      await insertMany(q, "model_versions", [{ model_id: m.id, version: m.version, config: JSON.stringify(m) }]);
    }
    await insertMany(q, "risk_scenarios", SCENARIOS.map((s) => ({ id: s.id, name: s.name, description: s.description, shock: JSON.stringify(s.shock) })));
    await insertMany(q, "users", [{ id: "local", display_name: "Local researcher", role: "owner" }]);
    await insertMany(q, "workspaces", [{ id: "default", user_id: "local", name: "My research" }]);
    await insertMany(q, "deposit_insurance_systems", Object.entries(DEPOSIT_SCHEMES).map(([country_iso3, [scheme_name, source_url]]) => ({
      country_iso3, scheme_name, source_url, data_class: "third_party",
    })));
  });
}

/** Illustrative anchors per currency: [short rate %, units per 1 EUR, annual FX vol]. */
const ANCHORS: Record<string, [number, number, number]> = {
  EUR: [2.2, 1, 0], USD: [3.9, 1.12, 0.07], GBP: [4.0, 0.86, 0.065], CHF: [0.4, 0.95, 0.055], JPY: [0.7, 150, 0.09],
  CAD: [2.6, 1.5, 0.065], AUD: [3.6, 1.66, 0.085], SGD: [2.1, 1.48, 0.045], SEK: [2.0, 11.2, 0.065], NOK: [4.1, 11.5, 0.09],
  DKK: [1.9, 7.45, 0.003], HKD: [3.9, 8.75, 0.07],
};

const iso = (d: Date) => d.toISOString().slice(0, 10);
const monthEnd = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0));
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

export async function hasFixtures(q: Queryable): Promise<boolean> {
  return (await q.query("SELECT 1 FROM banks WHERE source_id = $1 LIMIT 1", [FIXTURE_SOURCE])).length > 0;
}

export async function seedFixtures(db: Db): Promise<boolean> {
  if (await hasFixtures(db)) return false;
  const next = rng(20260101);
  const between = (a: number, b: number) => a + next() * (b - a);
  const round = (v: number, dp = 2) => Math.round(v * 10 ** dp) / 10 ** dp;
  const pick = <T,>(xs: T[]) => xs[Math.floor(next() * xs.length)];
  const sim = { source_id: FIXTURE_SOURCE, data_class: "simulated" };
  const phase1 = COUNTRIES.filter((c) => c[6] === 1);
  const months: Date[] = [];
  for (let y = 2016; y <= 2026; y++) for (let m = 0; m < 12; m++) if (y < 2026 || m <= 9) months.push(monthEnd(y, m));

  await db.tx(async (q) => {
    // Macro history 2015-2025.
    const econ: Record<string, unknown>[] = [];
    for (const [iso3] of phase1) {
      const base: Record<string, number> = {
        gdp_nominal: between(0.1, 4) * 1e12, gdp_per_capita: between(35000, 110000), gdp_growth: between(0.5, 3), inflation: between(0.8, 3.8),
        unemployment: between(2.5, 9), gov_debt_gdp: between(30, 130), fiscal_balance_gdp: between(-5, 2), current_account_gdp: between(-4, 8),
        fx_reserves_months: between(1, 8), gov_yield_10y: between(0.8, 4.8), bank_credit_gdp: between(60, 200), bank_capital_assets: between(5, 10),
        bank_car: between(15, 23), bank_npl: between(0.5, 4), bank_liquid_assets: between(15, 35), capital_controls: between(0, 0.2),
        foreign_ownership_restrictions: between(0, 0.3), gov_effectiveness: between(0.3, 2), rule_of_law: between(0.2, 1.9),
      };
      base.gdp_real = base.gdp_nominal * 0.85;
      base.fx_reserves_usd = base.gdp_nominal * between(0.02, 0.2);
      for (const [code, , unit] of INDICATORS) {
        const level = ["gdp_nominal", "gdp_real", "gdp_per_capita", "fx_reserves_usd"].includes(code);
        let v = base[code];
        // Walk backwards from the anchor so the latest year sits near it.
        for (let year = 2025; year >= 2015; year--) {
          econ.push({
            indicator_code: code, country_iso3: iso3, value: round(v, level ? 0 : 3), unit, currency_code: unit === "USD" ? "USD" : null,
            period_end: `${year}-12-31`, published_at: `${year + 1}-04-15`, verification_status: "fixture", ...sim,
          });
          if (level) v /= 1 + between(0, 0.05);
          else v += between(-0.07, 0.07) * Math.max(Math.abs(base[code]), 0.1);
        }
      }
    }
    await insertMany(q, "economic_observations", econ);

    // Policy / market rates and FX history.
    const rates: Record<string, unknown>[] = [];
    const latestShort: Record<string, number> = {};
    for (const [ccy, [anchor]] of Object.entries(ANCHORS)) {
      let v = anchor;
      const path: number[] = [];
      for (let i = months.length - 1; i >= 0; i--) {
        path[i] = v;
        if (next() < 0.15) v = Math.max(-0.5, v + pick([-0.25, 0.25]));
      }
      latestShort[ccy] = anchor / 100;
      months.forEach((d, i) => {
        const spreads = { policy: 0, interbank_3m: 0.15, deposit_avg: -0.6, lending_avg: 2.4 };
        for (const [rate_type, s] of Object.entries(spreads)) {
          rates.push({
            currency_code: ccy, country_iso3: null, rate_type, rate: round((path[i] + s) / 100, 5), period_end: iso(d),
            published_at: iso(addDays(d, rate_type === "policy" ? 1 : 35)), verification_status: "fixture", ...sim,
          });
        }
      });
    }
    await insertMany(q, "interest_rate_observations", rates);

    const fx: Record<string, unknown>[] = [];
    const latestPerEur: Record<string, number> = { EUR: 1 };
    for (const [ccy, [, anchor, vol]] of Object.entries(ANCHORS)) {
      if (ccy === "EUR") continue;
      let v = anchor;
      for (let i = months.length - 1; i >= 0; i--) {
        if (i === months.length - 1) latestPerEur[ccy] = v;
        fx.push({ base_currency: "EUR", quote_currency: ccy, rate_date: iso(months[i]), rate: round(v, 6), published_at: iso(months[i]), ...sim });
        v *= Math.exp((vol / Math.sqrt(12)) * Math.sqrt(-2 * Math.log(Math.max(next(), 1e-9))) * Math.cos(2 * Math.PI * next()));
      }
    }
    await insertMany(q, "exchange_rates", fx);

    // 3M forwards against USD, near parity with noise. base = foreign, quote = USD.
    const fwd: Record<string, unknown>[] = [];
    for (const ccy of Object.keys(ANCHORS)) {
      if (ccy === "USD") continue;
      const spot = latestPerEur.USD / latestPerEur[ccy];
      const f = theoreticalForward(spot, latestShort.USD + 0.0015, latestShort[ccy] + 0.0015, 0.25) * (1 + between(-0.0025, 0.0025));
      fwd.push({
        base_currency: ccy, quote_currency: "USD", quote_date: iso(months[months.length - 1]), tenor_months: 3,
        spot_bid: round(spot * 0.9999, 8), spot_ask: round(spot * 1.0001, 8), forward_bid: round(f * 0.9998, 8), forward_ask: round(f * 1.0002, 8), ...sim,
      });
    }
    await insertMany(q, "forward_rates", fwd);

    await insertMany(q, "sovereign_securities", phase1.flatMap(([iso3, , , name, , ccy]) =>
      [3, 24, 120].map((tenor) => ({
        id: `sim-gov-${iso3}-${tenor}`, country_iso3: iso3, currency_code: ccy, name: `SIM ${name} government ${tenor}M`, tenor_months: tenor,
        yield: round(latestShort[ccy] + (tenor / 120) * between(0.002, 0.012), 5), as_of: "2026-10-31", ...sim,
      })),
    ));

    // Fictional banks, statements and products.
    const names = ["Aurora", "Basalt", "Cobalt", "Dunmore", "Ember", "Fjord", "Granite", "Harbor", "Indigo", "Juniper", "Kestrel", "Lumen"];
    const banks: Record<string, unknown>[] = [];
    const owners: Record<string, unknown>[] = [];
    const statements: Record<string, unknown>[] = [];
    const products: Record<string, unknown>[] = [];
    const eligibility: Record<string, unknown>[] = [];
    let n = 0;
    for (const [iso3, iso2, , country, , ccy] of phase1) {
      const count = ["USA", "GBR", "DEU", "CHE", "SGP"].includes(iso3) ? 3 : 2;
      for (let k = 0; k < count; k++, n++) {
        const id = `sim-${iso2.toLowerCase()}-${k + 1}`;
        const name = `SIM ${names[n % names.length]} Bank (${iso2}-${k + 1})`;
        const intl = k === 0 ? "Multiple markets (simulated)" : "Domestic";
        banks.push({
          id, name, country_iso3: iso3, headquarters: `${country} (fictional)`, website: "https://example.com",
          classification: pick(["Universal", "Commercial", "Retail", "Savings"]), operating_currencies: ccy === "USD" ? ["USD"] : [ccy, "USD"],
          international_presence: intl, foreign_customers: pick(["yes", "no", "unknown"]),
          external_credit_score: next() < 0.7 ? Math.round(between(45, 90)) : null, ...sim,
        });
        owners.push({ bank_id: id, ownership_type: pick(["Publicly listed", "Privately held", "Cooperative", "State-owned"]), parent_name: null });

        const scale = ANCHORS[ccy][1];
        let assets = between(20_000, 600_000) * scale;
        const quality = between(0, 1);
        const sparse = n % 9 === 8; // some banks publish less, to exercise missing-data paths
        for (let year = 2021; year <= 2025; year++) {
          assets *= 1 + between(-0.02, 0.09);
          const equity = assets * between(0.055, 0.1);
          const deposits = assets * between(0.5, 0.72);
          const loans = deposits * between(0.65, 1.15);
          const rwa = assets * between(0.35, 0.55);
          const cet1 = rwa * (0.105 + quality * 0.07 + between(-0.008, 0.008));
          const opInc = assets * between(0.025, 0.038);
          const opEx = opInc * (0.72 - quality * 0.24);
          const npl = loans * (0.045 - quality * 0.038);
          const profit = (opInc - opEx) * 0.65 - loans * 0.002;
          const r = (v: number) => round(v, 1);
          statements.push({
            bank_id: id, fiscal_year: year, currency_code: ccy, total_assets: r(assets), total_liabilities: r(assets - equity), total_equity: r(equity),
            total_deposits: r(deposits), total_loans: r(loans), net_interest_income: r(opInc * 0.65), net_profit: r(profit), operating_income: r(opInc),
            operating_expenses: r(opEx), cash_and_equivalents: r(assets * between(0.07, 0.15)), risk_weighted_assets: r(rwa), cet1_capital: r(cet1),
            tier1_capital: r(cet1 * 1.12), total_capital: r(cet1 * 1.3), non_performing_loans: r(npl), loan_loss_reserves: r(npl * between(0.5, 1.1)),
            loan_loss_provisions: r(loans * between(0.001, 0.006)), interest_earning_assets: r(assets * 0.9),
            hqla: sparse ? null : r(deposits * 0.25), net_cash_outflows_30d: sparse ? null : r((deposits * 0.25) / between(1.15, 1.85)),
            available_stable_funding: sparse ? null : r(assets * 0.68), required_stable_funding: sparse ? null : r((assets * 0.68) / between(1.03, 1.34)),
            leverage_exposure: r(assets * 1.08), top20_deposits: sparse ? null : r(deposits * between(0.06, 0.24)),
            published_at: `${year + 1}-03-15`, ...sim,
          });
        }

        const short = latestShort[ccy];
        const weak = (1 - quality) * 0.008;
        const add = (suffix: string, p: Record<string, unknown>, nonResident = pick(["eligible", "not_eligible", "unknown"])) => {
          const pid = `${id}-${suffix}`;
          products.push({
            id: pid, bank_id: id, issuer_name: name, country_iso3: iso3, currency_code: ccy, rate_basis: "APR", compounding: "annual",
            rate_type: "fixed", is_promotional: false, maturity_months: null, min_amount: null, max_amount: null, upfront_fee: 0, annual_fee: 0,
            withdrawal_restrictions: null, early_termination: null, tax_treatment: "Not specified", repayment_terms: null,
            deposit_insured: "not_applicable", effective_date: "2026-11-01", ...sim, ...p,
          });
          const business = p.category === "business_loan" || p.category === "corporate_deposit";
          const customer_type = business ? "business" : "individual";
          eligibility.push({ product_id: pid, residency: "resident", customer_type, status: "eligible", note: "Simulated" });
          eligibility.push({ product_id: pid, residency: "non_resident", customer_type, status: nonResident, note: "Simulated" });
        };
        const rate = (v: number) => round(Math.max(0, v), 5);
        add("savings", { category: "savings", name: "SIM Savings Account", interest_rate: rate(short - 0.008 + weak), rate_type: "floating", compounding: "monthly", deposit_insured: "yes", min_amount: 0, withdrawal_restrictions: "None (simulated)" });
        for (const m of [3, 6, 12, 24]) {
          if ((m === 6 && k !== 0) || (m === 24 && k === 1)) continue;
          add(`td${m}`, { category: "term_deposit", name: `SIM ${m}-Month Term Deposit`, interest_rate: rate(short + weak + between(-0.003, 0.004) + m * 0.00005), maturity_months: m, min_amount: 1000 * Math.round(scale), max_amount: 1_000_000 * Math.round(scale), deposit_insured: "yes", withdrawal_restrictions: "Locked until maturity (simulated)", early_termination: "Forfeits accrued interest (simulated)" });
        }
        if (k === 0) add("promo", { category: "savings", name: "SIM Introductory Saver (promo)", interest_rate: rate(short + 0.012), is_promotional: true, rate_type: "floating", maturity_months: 6, max_amount: 50_000 * Math.round(scale), deposit_insured: "yes" });
        add("current", { category: "current_account", name: "SIM Current Account", interest_rate: 0, rate_type: "floating", deposit_insured: "yes", annual_fee: 0 });
        add("personal", { category: "personal_loan", name: "SIM Personal Loan", interest_rate: rate(short + between(0.025, 0.06)), maturity_months: 36, min_amount: 2000 * Math.round(scale), max_amount: 60_000 * Math.round(scale), upfront_fee: 100 * Math.round(scale), repayment_terms: "Monthly amortising (simulated)" });
        add("business", { category: "business_loan", name: "SIM Business Term Loan", interest_rate: rate(short + between(0.015, 0.04)), rate_type: "floating", maturity_months: 12, min_amount: 25_000 * Math.round(scale), repayment_terms: "Bullet or amortising (simulated)" });
        add("mortgage", { category: "mortgage", name: "SIM 5-Year Fixed Mortgage", interest_rate: rate(short + between(0.008, 0.022)), maturity_months: 300, repayment_terms: "Monthly amortising (simulated)" });
        if (k === 0) {
          add("corp", { category: "corporate_deposit", name: "SIM Corporate Deposit 3M", interest_rate: rate(short - 0.001), maturity_months: 3, min_amount: 250_000 * Math.round(scale), deposit_insured: "unknown" });
          add("mm", { category: "money_market", name: "SIM Money Market Account", interest_rate: rate(short - 0.002), rate_type: "floating", deposit_insured: "no" });
        }
      }
      products.push({
        id: `sim-bill-${iso3}`, bank_id: null, issuer_name: `SIM ${country} Treasury`, country_iso3: iso3, category: "government_bond", name: "SIM 12-Month Government Bill",
        currency_code: ccy, interest_rate: round(Math.max(0, latestShort[ccy] + between(-0.002, 0.003)), 5), rate_basis: "APY", compounding: "annual", rate_type: "fixed",
        is_promotional: false, maturity_months: 12, min_amount: 1000 * Math.round(ANCHORS[ccy][1]), max_amount: null, upfront_fee: 0, annual_fee: 0,
        withdrawal_restrictions: "Secondary market sale (price risk)", early_termination: null, tax_treatment: "Not specified", repayment_terms: null,
        deposit_insured: "not_applicable", effective_date: "2026-11-01", ...sim,
      });
      for (const residency of ["resident", "non_resident"])
        eligibility.push({ product_id: `sim-bill-${iso3}`, residency, customer_type: "individual", status: residency === "resident" ? "eligible" : "unknown", note: "Simulated" });
    }
    await insertMany(q, "banks", banks);
    await insertMany(q, "bank_ownership", owners);
    await insertMany(q, "bank_statements", statements);
    await insertMany(q, "financial_products", products);
    await insertMany(q, "product_eligibility", eligibility);
    await materialiseRatios(q);
  });
  return true;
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
