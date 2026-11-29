/** Price-level factors CPI_end / CPI_start. Missing data yields null, never zero. */
import { parseDate } from "./accrual.ts";

export interface IndexPoint { period: string; value: number }

const month = (d: string) => d.slice(0, 7);

/** From actual index observations for the start and end months. No filling. */
export function historicalFactor(index: IndexPoint[], start: string, end: string): number | null {
  const find = (d: string) => index.find((p) => month(p.period) === month(d))?.value;
  const a = find(start);
  const b = find(end);
  return a && b ? b / a : null;
}

/** Constant annual assumption over the horizon. */
export const constantFactor = (annual: number, years: number): number => {
  if (!(annual > -1) || !Number.isFinite(annual)) throw new RangeError("inflation must be above -100%");
  return Math.pow(1 + annual, years);
};

/**
 * Compound annual forecasts over the calendar days they cover. Null unless
 * every year in the horizon has a forecast.
 */
export function forecastFactor(forecasts: { year: number; value: number }[], start: string, end: string): number | null {
  const from = parseDate(start).getTime();
  const to = parseDate(end).getTime();
  let factor = 1;
  for (let y = parseDate(start).getUTCFullYear(); y <= parseDate(end).getUTCFullYear(); y++) {
    const a = Math.max(from, Date.UTC(y, 0, 1));
    const b = Math.min(to, Date.UTC(y + 1, 0, 1));
    if (b <= a) continue;
    const f = forecasts.find((x) => x.year === y);
    if (!f) return null;
    factor *= Math.pow(1 + f.value, (b - a) / (Date.UTC(y + 1, 0, 1) - Date.UTC(y, 0, 1)));
  }
  return factor;
}

/** Year-on-year inflation series from a monthly index. */
export function yearOnYear(index: IndexPoint[]) {
  const byMonth = new Map(index.map((p) => [month(p.period), p.value]));
  return index.flatMap((p) => {
    const prior = byMonth.get(`${Number(p.period.slice(0, 4)) - 1}${p.period.slice(4, 7)}`);
    return prior ? [{ period: p.period, value: p.value / prior - 1 }] : [];
  });
}
