/** Central ISO 4217 metadata, derived from the country reference list. */
import { COUNTRIES, CURRENCIES } from "./reference.ts";

const FLAG_AREA: Record<string, string> = { EUR: "EU" };
export const flag = (iso2: string) => [...iso2.toUpperCase()].map((c) => String.fromCodePoint(0x1f1e6 + c.charCodeAt(0) - 65)).join("");

function symbol(code: string): string {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency: code, currencyDisplay: "narrowSymbol" }).formatToParts(0).find((p) => p.type === "currency")?.value ?? code;
  } catch {
    return code;
  }
}

export const CURRENCY_LIST = Object.entries(CURRENCIES).map(([code, name]) => {
  const countries = COUNTRIES.filter((c) => c[5] === code);
  return { code, name, symbol: symbol(code), flag: flag(FLAG_AREA[code] ?? countries[0]?.[1] ?? "UN"), countries: countries.map((c) => c[0]) };
});
export const currencyOf = (code: string) => CURRENCY_LIST.find((c) => c.code === code);

export const COUNTRY_LIST = COUNTRIES.map(([iso3, iso2, , name, , currency]) => ({ iso3, iso2, name, currency, flag: flag(iso2), currencyName: CURRENCIES[currency] }));
export const countryOf = (iso3: string) => COUNTRY_LIST.find((c) => c.iso3 === iso3);
