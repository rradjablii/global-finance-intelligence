/** Monthly CPI and non-ECB exchange rates (BIS), and inflation forecasts (IMF). */
import type { Db } from "../db/client.ts";
import { insertMany } from "../db/insert.ts";
import { COUNTRIES } from "../../shared/reference.ts";
import { csvLine, endOfMonth, get, today, type Fetch } from "./http.ts";

async function bisCsv(f: Fetch, path: string) {
  const lines = (await (await get(f, `https://stats.bis.org/api/v1/data/${path}&format=csv`)).text()).trim().split("\n");
  const head = csvLine(lines[0]);
  return lines.slice(1).map((l) => {
    const cells = csvLine(l);
    return Object.fromEntries(head.map((h, i) => [h, cells[i]]));
  });
}

/** Keep rows that are new, or revised against the latest stored vintage. */
async function appendVintages(db: Db, table: string, key: string, source: string, rows: any[], keyOf: (r: any) => string) {
  const stored = new Map(
    (await db.query<{ k: string; value: number }>(
      `SELECT DISTINCT ON (area, ${key}) area || ':' || ${key}::text AS k, value FROM ${table} WHERE source_id = $1 ORDER BY area, ${key}, published_at DESC, id DESC`,
      [source],
    )).map((r) => [r.k, r.value]),
  );
  const changed = rows.flatMap((r) => {
    const prior = stored.get(keyOf(r));
    if (prior === undefined) return [r];
    return Math.abs(prior - r.value) > Math.abs(prior) * 1e-9 ? [{ ...r, published_at: today() }] : [];
  });
  const inserted = await db.tx((q) => insertMany(q, table, changed));
  return { inserted, skipped: rows.length - inserted, message: null as string | null };
}

export async function bisCpi(db: Db, f: Fetch) {
  const areas = new Map<string, string>(COUNTRIES.map((c) => [c[1], c[0]]));
  areas.set("XM", "EMU");
  // Unit 628 is the index level.
  const rows = (await bisCsv(f, `WS_LONG_CPI/M.${[...areas.keys()].join("+")}.628?startPeriod=2015-01`))
    .filter((r) => areas.has(r.REF_AREA) && Number(r.OBS_VALUE) > 0 && endOfMonth(r.TIME_PERIOD) <= today())
    .map((r) => ({ area: areas.get(r.REF_AREA)!, period_end: endOfMonth(r.TIME_PERIOD), value: Number(r.OBS_VALUE), published_at: endOfMonth(r.TIME_PERIOD), source_id: "bis_cpi" }));
  if (!rows.length) throw new Error("no price index data returned");
  return appendVintages(db, "price_indices", "period_end", "bis_cpi", rows, (r) => `${r.area}:${r.period_end}`);
}

/** Currencies the ECB does not publish. Stored as units per EUR, like the ECB series. */
export const BIS_FX: Record<string, string> = { AZ: "AZN", SA: "SAR", AE: "AED", QA: "QAR", BH: "BHD", KW: "KWD", RU: "RUB" };

export async function bisFx(db: Db, f: Fetch) {
  const usdPerEur = new Map(
    (await db.query<{ period: string; rate: number }>(
      "SELECT DISTINCT ON (rate_date) rate_date AS period, rate FROM exchange_rates WHERE source_id = 'ecb_fx' AND quote_currency = 'USD' ORDER BY rate_date, published_at DESC, id DESC",
    )).map((r) => [r.period.slice(0, 7), r.rate]),
  );
  if (!usdPerEur.size) throw new Error("load ECB exchange rates first");
  const rows = (await bisCsv(f, `WS_XRU/M.${Object.keys(BIS_FX).join("+")}..E?startPeriod=2016-01`)).flatMap((r) => {
    const eur = usdPerEur.get(r.TIME_PERIOD);
    const currency = BIS_FX[r.REF_AREA];
    if (!eur || !currency || r.CURRENCY !== currency || !(Number(r.OBS_VALUE) > 0)) return [];
    const date = endOfMonth(r.TIME_PERIOD);
    return [{ base_currency: "EUR", quote_currency: currency, rate_date: date, rate: Number((Number(r.OBS_VALUE) * eur).toFixed(8)), published_at: date, source_id: "bis_xru", data_class: "verified_institutional" }];
  });
  if (!rows.length) throw new Error("no exchange rates returned");
  // Rates are derived from two sources, so only missing months are appended.
  const have = new Set((await db.query<{ k: string }>("SELECT quote_currency || ':' || rate_date::text AS k FROM exchange_rates WHERE source_id = 'bis_xru'")).map((r) => r.k));
  const fresh = rows.filter((r) => !have.has(`${r.quote_currency}:${r.rate_date}`));
  const inserted = await db.tx((q) => insertMany(q, "exchange_rates", fresh));
  return { inserted, skipped: rows.length - inserted, message: null as string | null };
}

export async function imfForecasts(db: Db, f: Fetch) {
  const body: any = await (await get(f, "https://www.imf.org/external/datamapper/api/v1/PCPIPCH")).json();
  const values = body?.values?.PCPIPCH;
  if (!values) throw new Error("unexpected IMF response");
  const year = new Date().getUTCFullYear();
  const published = today();
  const rows = [...COUNTRIES.map((c) => [c[0], c[0]]), ["EMU", "EURO"]].flatMap(([area, code]) =>
    Object.entries(values[code] ?? {})
      // The current year is still a projection; earlier years are not forecasts.
      .filter(([y, v]) => Number(y) >= year && Number(y) <= year + 5 && typeof v === "number")
      .map(([y, v]) => ({ area, year: Number(y), value: Number(((v as number) / 100).toFixed(6)), published_at: published, source_id: "imf_weo" })),
  );
  if (!rows.length) throw new Error("no forecasts returned");
  return appendVintages(db, "inflation_forecasts", "year", "imf_weo", rows, (r) => `${r.area}:${r.year}`);
}
