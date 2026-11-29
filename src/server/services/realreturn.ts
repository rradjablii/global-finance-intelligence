/**
 * Data behind the real-return calculator. Every figure carries source, date,
 * frequency and status; anything unavailable is null, never zero.
 */
import type { Queryable } from "../db/client.ts";
import { loadMarket, type Market, type Obs } from "./market.ts";
import { countrySummaries, type CountrySummary } from "./countries.ts";
import { bankSummaries } from "./banks.ts";
import { listProducts } from "../repos/products.ts";
import { currencyStats, returnCorrelation } from "../../core/fxstats.ts";
import { yearOnYear } from "../../core/inflation.ts";
import type { DailyRates } from "./spot.ts";

export type Status = "Latest available" | "Historical" | "Estimated" | "Forecast" | "Unavailable";
export interface Datum {
  label: string;
  value: number | null;
  unit: "rate" | "percent" | "index" | "ratio" | "number";
  date: string | null;
  frequency: string;
  status: Status;
  stale: boolean;
  source: string;
  url: string | null;
}

const SOURCES: Record<string, [string, string]> = {
  worldbank_wdi: ["World Bank", "https://data.worldbank.org"], ecb_fx: ["ECB", "https://data.ecb.europa.eu"], bis_policy: ["BIS", "https://data.bis.org/topics/CBPOL"],
  ecb_mir: ["ECB MFI rates", "https://data.ecb.europa.eu/data/datasets/MIR"], fred_series: ["FRED", "https://fred.stlouisfed.org"], ecb_cbd: ["ECB banking data", "https://data.ecb.europa.eu/data/datasets/CBD2"],
  bis_xru: ["BIS (crossed with ECB)", "https://data.bis.org/topics/XRU"], bis_cpi: ["BIS consumer prices", "https://data.bis.org/topics/CPI"], imf_weo: ["IMF World Economic Outlook", "https://www.imf.org/external/datamapper/PCPIPCH"], manual: ["Manual import", ""],
};
const MAX_AGE_DAYS: Record<string, number> = { Daily: 7, Monthly: 100, Quarterly: 220, Annual: 820 };
const ageDays = (date: string) => (Date.now() - Date.parse(date)) / 86_400_000;

function datum(label: string, o: Obs | null | undefined, unit: Datum["unit"], frequency: string, scale = 1): Datum {
  const [source, url] = SOURCES[o?.sourceId ?? ""] ?? [o?.sourceId ?? "No source connected", ""];
  return {
    label, value: o ? o.value * scale : null, unit, date: o?.period ?? null, frequency,
    status: o ? "Latest available" : "Unavailable", stale: o ? ageDays(o.period) > MAX_AGE_DAYS[frequency] : false,
    source, url: o?.sourceUrl || url || null,
  };
}
const frequencyOf = (o: Obs | null) => (!o ? "Annual" : o.sourceId === "worldbank_wdi" ? "Annual" : "Monthly");

/**
 * Code can be deployed before migration 006 has run. A missing table means "no
 * data" (shown as unavailable); every other error still surfaces.
 */
const optional = <T,>(rows: Promise<T[]>): Promise<T[]> =>
  rows.catch((e) => {
    if ((e as { code?: string }).code === "42P01") return [];
    throw e;
  });

async function prices(q: Queryable) {
  const index = await optional(q.query<{ area: string; period: string; value: number }>(
    "SELECT DISTINCT ON (area, period_end) area, period_end AS period, value FROM price_indices ORDER BY area, period_end, published_at DESC, id DESC",
  ));
  const forecasts = await optional(q.query<{ area: string; year: number; value: number; published: string }>(
    "SELECT DISTINCT ON (area, year) area, year, value, published_at AS published FROM inflation_forecasts ORDER BY area, year, published_at DESC, id DESC",
  ));
  return (area: string) => {
    const levels = index.filter((x) => x.area === area).map(({ period, value }) => ({ period, value }));
    const annual = yearOnYear(levels);
    const latest = annual.at(-1) ?? null;
    return {
      area,
      index: levels,
      annual,
      latest: latest && { ...latest, stale: ageDays(latest.period) > MAX_AGE_DAYS.Monthly, source: "BIS consumer prices", url: SOURCES.bis_cpi[1] },
      forecasts: forecasts.filter((x) => x.area === area).map(({ year, value, published }) => ({ year, value, published })),
    };
  };
}

/** Price area for a currency used by several countries, else the country itself. */
const priceArea = (iso3: string) => iso3;

export interface ContextInput {
  base: string;
  residence: string;
  destinations: string[];
  includeSimulated: boolean;
  daily: DailyRates | null;
}

export async function realReturnContext(q: Queryable, i: ContextInput) {
  const market: Market = await loadMarket(q, i.includeSimulated);
  const countries = await countrySummaries(q, i.includeSimulated);
  const banks = await bankSummaries(q, i.includeSimulated);
  const products = (await listProducts(q, { includeSimulated: i.includeSimulated, limit: 5000 })).items;
  const priceOf = await prices(q);
  const fxSources = new Map(
    (await q.query<{ c: string; s: string }>("SELECT DISTINCT quote_currency AS c, source_id AS s FROM exchange_rates")).map((r) => [r.c, r.s]),
  );
  const insurance = new Map((await q.query<any>("SELECT * FROM deposit_insurance_systems")).map((r) => [r.country_iso3, r]));
  const residence = countries.find((c) => c.iso3 === i.residence);
  if (!residence) throw new RangeError("unknown residence country");
  // A euro investor without a euro-area residence still measures prices in euros.
  const baseArea = residence.currency_code === i.base ? priceArea(residence.iso3) : i.base === "EUR" ? "EMU" : residence.iso3;

  const series = (currency: string) =>
    currency === i.base ? [] : market.cross(i.base, currency).map((p) => ({ date: p.date, value: p.value }));

  const spotOf = (currency: string) => {
    if (currency === i.base) return { value: 1, date: null, status: "Latest available" as Status, frequency: "Same currency", source: "Identity", stale: false, url: null };
    const d = i.daily?.get(currency);
    const b = i.daily?.get(i.base);
    if (d && b) return { value: b.perEur / d.perEur, date: d.date, status: "Latest available" as Status, frequency: "Daily", source: "ECB reference rates", stale: ageDays(d.date) > MAX_AGE_DAYS.Daily, url: SOURCES.ecb_fx[1] };
    const last = market.cross(i.base, currency).at(-1);
    if (!last) return null;
    const [source, url] = SOURCES[fxSources.get(currency === "EUR" ? i.base : currency) ?? "ecb_fx"] ?? SOURCES.ecb_fx;
    return { value: last.value, date: last.date, status: "Historical" as Status, frequency: "Month-end", source, stale: ageDays(last.date) > 45, url };
  };

  const destination = (c: CountrySummary) => {
    const history = series(c.currency_code);
    const stats = c.currency_code === i.base ? null : history.length > 2 ? currencyStats(history) : null;
    const against = (other: string) => (other === i.base || other === c.currency_code || !stats ? null : returnCorrelation(history, series(other)));
    const latest = (code: string) => market.latest(c.iso3, code);
    const rate = (type: string) => market.latestRate(c.currency_code, type, c.iso3);

    const deposit = rate("deposit_avg");
    const offers = products
      .filter((p) => p.country_iso3 === c.iso3 && ["term_deposit", "savings", "government_bond"].includes(p.category) && (p.interest_rate ?? 0) > 0)
      .sort((a, b) => b.interest_rate! - a.interest_rate!)
      .slice(0, 12)
      .map((p) => ({ kind: p.category === "government_bond" ? "Government security" : "Bank offer", label: `${p.issuer_name} · ${p.name}`, rate: p.interest_rate!, months: p.maturity_months, date: p.last_verified_at, url: p.source_url, promotional: p.is_promotional }));
    // Only deposit-type rates are offered as deposit assumptions: never policy or interbank rates.
    const depositRates = [
      ...(deposit ? [{ kind: "National average", label: `${c.name} average deposit rate (${deposit.period.slice(0, 7)})`, rate: deposit.value, months: null, date: deposit.period, url: deposit.sourceUrl, promotional: false }] : []),
      ...offers,
    ];

    const local = banks.filter((b) => b.country_iso3 === c.iso3 && b.score.score !== null);
    const policy = rate("policy");
    const money = rate("interbank_3m");
    const scheme = insurance.get(c.iso3);
    return {
      iso3: c.iso3, iso2: c.iso2, name: c.name, currency: c.currency_code,
      spot: spotOf(c.currency_code),
      history,
      stats,
      correlation: { usd: against("USD"), eur: against("EUR") },
      cpi: priceOf(priceArea(c.iso3)),
      depositRates,
      moneyRate: money && money.period >= `${new Date().getUTCFullYear() - 1}-01-01` ? { value: money.value, date: money.period, kind: "3-month market rate" } : policy ? { value: policy.value, date: policy.period, kind: "policy rate (proxy)" } : null,
      indicators: [
        datum("Central bank policy rate", policy, "rate", "Monthly"),
        datum("3-month market rate", money, "rate", "Monthly"),
        datum("10-year government yield", latest("gov_yield_10y"), "percent", frequencyOf(latest("gov_yield_10y"))),
        datum("Real GDP growth", latest("gdp_growth"), "percent", "Annual"),
        datum("Government debt, % GDP", latest("gov_debt_gdp"), "percent", "Annual"),
        datum("Fiscal balance, % GDP", latest("fiscal_balance_gdp"), "percent", "Annual"),
        datum("Current account, % GDP", latest("current_account_gdp"), "percent", "Annual"),
        datum("Reserves, months of imports", latest("fx_reserves_months"), "number", "Annual"),
        datum("Unemployment", latest("unemployment"), "percent", "Annual"),
        datum("Government effectiveness (−2.5 to 2.5)", latest("gov_effectiveness"), "number", "Annual"),
        datum("Rule of law (−2.5 to 2.5)", latest("rule_of_law"), "number", "Annual"),
        datum("Banking sector non-performing loans", latest("bank_npl"), "percent", "Annual"),
        datum("Bank CET1 ratio", latest("bank_cet1"), "percent", "Quarterly"),
        datum("Sovereign credit rating", null, "number", "Annual"),
        datum("External debt", null, "percent", "Annual"),
        datum("Capital controls", null, "number", "Annual"),
        datum("Currency convertibility", null, "number", "Annual"),
      ],
      risk: {
        countryScore: c.score.score,
        confidence: c.score.confidenceLabel,
        components: c.score.components.map((x) => ({ label: x.label, weight: x.weight, score: x.score === null ? null : Math.round(x.score), partial: x.coverage < 1 })),
        bankScore: local.length ? Math.round(local.reduce((a, b) => a + b.score.score!, 0) / local.length) : null,
        banksScored: local.length,
        regime: c.exchange_rate_regime,
        insurance: scheme ? { scheme: scheme.scheme_name, limit: scheme.limit_amount, currency: scheme.limit_currency, checked: scheme.verified_at, url: scheme.source_url } : null,
      },
    };
  };

  const picked = i.destinations.map((d) => countries.find((c) => c.iso3 === d)).filter((c): c is CountrySummary => !!c);
  return {
    base: {
      currency: i.base,
      residence: { iso3: residence.iso3, name: residence.name, currency: residence.currency_code },
      cpi: priceOf(baseArea),
      cpiArea: baseArea === "EMU" ? "Euro area" : countries.find((c) => c.iso3 === baseArea)?.name ?? baseArea,
      moneyRate: market.latestRate(i.base, "interbank_3m")?.value ?? market.latestRate(i.base, "policy")?.value ?? null,
    },
    destinations: picked.map(destination),
    retrievedAt: new Date().toISOString(),
  };
}
