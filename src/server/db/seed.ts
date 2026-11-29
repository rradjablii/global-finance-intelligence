/** Reference data only. The application ships no market, bank or product values. */
import type { Db } from "./client.ts";
import { insertMany } from "./insert.ts";
import { COUNTRIES, CURRENCIES, DEPOSIT_LIMITS, DEPOSIT_SCHEMES, INDICATORS, REGIONS } from "../../shared/reference.ts";
import { MODELS } from "../../core/scoring.ts";
import { SCENARIOS } from "../../core/stress.ts";

export const PEGS: Record<string, string> = {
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
      { id: "worldbank", name: "World Bank Open Data", url: "https://data.worldbank.org", license: "CC BY 4.0 (check per-series terms)", access: "Public API, no key" },
      { id: "ecb", name: "European Central Bank Data Portal", url: "https://data.ecb.europa.eu", license: "Free reuse with source attribution", access: "Public API, no key" },
      { id: "bis", name: "Bank for International Settlements", url: "https://data.bis.org", license: "BIS terms of use; attribution required", access: "Public API, no key" },
      { id: "fred", name: "Federal Reserve Economic Data", url: "https://fred.stlouisfed.org", license: "FRED terms; some series are third-party copyright", access: "API key required" },
      { id: "manual", name: "Manually verified records", url: null, license: "Depends on the cited document", access: "Import endpoint" },
      { id: "imf", name: "International Monetary Fund", url: "https://www.imf.org", license: "IMF terms; attribution required", access: "Public API, no key" },
      { id: "fdic", name: "Federal Deposit Insurance Corporation", url: "https://www.fdic.gov", license: "US government public data", access: "Public API, no key" },
      { id: "eba", name: "European Banking Authority", url: "https://www.eba.europa.eu", license: "Reuse with attribution", access: "Public files" },
      { id: "apra", name: "Australian Prudential Regulation Authority", url: "https://www.apra.gov.au", license: "CC BY 3.0 AU", access: "Public files" },
      { id: "cdr", name: "Australian banks (Consumer Data Right)", url: "https://www.cdr.gov.au", license: "Each bank's terms; product reference data", access: "Public APIs, no key" },
    ]);
    await insertMany(q, "data_sources", [
      { id: "worldbank_wdi", provider_id: "worldbank", name: "World Development Indicators / Governance", url: "https://api.worldbank.org/v2", is_fixture: false, refresh_frequency: "Annual series, revised quarterly" },
      { id: "ecb_fx", provider_id: "ecb", name: "Euro reference rates (month-end)", url: "https://data-api.ecb.europa.eu/service/data/EXR", is_fixture: false, refresh_frequency: "Monthly" },
      { id: "bis_policy", provider_id: "bis", name: "Central bank policy rates", url: "https://stats.bis.org/api/v1/data/WS_CBPOL", is_fixture: false, refresh_frequency: "Monthly" },
      { id: "fred_series", provider_id: "fred", name: "FRED 10-year government yields", url: "https://api.stlouisfed.org/fred", is_fixture: false, refresh_frequency: "Monthly" },
      { id: "manual", provider_id: "manual", name: "Manual import", url: null, is_fixture: false, refresh_frequency: "Ad hoc" },
      { id: "ecb_mir", provider_id: "ecb", name: "MFI interest rates (euro area)", url: "https://data.ecb.europa.eu/data/datasets/MIR", is_fixture: false, refresh_frequency: "Monthly" },
      { id: "ecb_cbd", provider_id: "ecb", name: "Consolidated banking data", url: "https://data.ecb.europa.eu/data/datasets/CBD2", is_fixture: false, refresh_frequency: "Quarterly" },
      { id: "fdic", provider_id: "fdic", name: "BankFind financials", url: "https://banks.data.fdic.gov", is_fixture: false, refresh_frequency: "Quarterly (year-ends used)" },
      { id: "eba_te", provider_id: "eba", name: "2025 EU-wide Transparency Exercise", url: "https://www.eba.europa.eu", is_fixture: false, refresh_frequency: "Discontinued; static" },
      { id: "apra", provider_id: "apra", name: "ADI centralised publication", url: "https://www.apra.gov.au", is_fixture: false, refresh_frequency: "Quarterly (June used)" },
      { id: "bis_cpi", provider_id: "bis", name: "Monthly consumer price indices", url: "https://data.bis.org/topics/CPI", is_fixture: false, refresh_frequency: "Monthly" },
      { id: "bis_xru", provider_id: "bis", name: "Exchange rates not published by the ECB", url: "https://data.bis.org/topics/XRU", is_fixture: false, refresh_frequency: "Monthly" },
      { id: "imf_weo", provider_id: "imf", name: "World Economic Outlook inflation forecasts", url: "https://www.imf.org/external/datamapper", is_fixture: false, refresh_frequency: "April and October" },
      { id: "cdr_au", provider_id: "cdr", name: "Consumer Data Right product data", url: "https://consumerdatastandards.gov.au", is_fixture: false, refresh_frequency: "Continuous" },
    ]);
    for (const m of MODELS) {
      await insertMany(q, "model_definitions", [{ id: m.id, name: m.name, description: "Research score 0-100, higher is safer. Not a credit rating." }]);
      await insertMany(q, "model_versions", [{ model_id: m.id, version: m.version, config: JSON.stringify(m) }]);
    }
    await insertMany(q, "risk_scenarios", SCENARIOS.map((s) => ({ id: s.id, name: s.name, description: s.description, shock: JSON.stringify(s.shock) })));
    await insertMany(q, "users", [{ id: "local", display_name: "Local researcher", role: "owner" }]);
    await insertMany(q, "workspaces", [{ id: "default", user_id: "local", name: "My research" }]);
    await insertMany(q, "deposit_insurance_systems", Object.entries(DEPOSIT_SCHEMES).map(([country_iso3, [scheme_name, source_url]]) => {
      const limit = DEPOSIT_LIMITS[country_iso3];
      return {
        country_iso3, scheme_name, source_url, limit_amount: limit?.[0] ?? null, limit_currency: limit?.[1] ?? null,
        verified_at: limit ? "2026-11-28" : null, data_class: "third_party",
      };
    }));
  });
}
