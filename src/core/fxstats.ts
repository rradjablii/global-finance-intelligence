/** Descriptive history of one currency measured in another (month-end data). */
import { annualizedVolatility, correlation, maxDrawdown, simpleReturns } from "./stats.ts";

export interface Point { date: string; value: number }
export const HORIZONS: [string, number][] = [["1M", 1], ["3M", 3], ["6M", 6], ["1Y", 12], ["3Y", 36], ["5Y", 60]];

export function currencyStats(series: Point[]) {
  const v = series.map((p) => p.value);
  const changes = HORIZONS.map(([label, months]) => ({ label, change: v.length > months ? v.at(-1)! / v[v.length - 1 - months] - 1 : null }));
  const window = v.slice(-61);
  const yearly = window.slice(12).map((x, i) => x / window[i] - 1);
  let peak = v[0];
  const drawdowns = series.map((p) => {
    peak = Math.max(peak, p.value);
    return { date: p.date, value: p.value / peak - 1 };
  });
  return {
    changes,
    /** Annualised change over up to 36 months. A description, not a forecast. */
    trend: v.length > 12 ? Math.pow(v.at(-1)! / v.slice(-37)[0], 12 / (v.slice(-37).length - 1)) - 1 : null,
    volatility: v.length > 24 ? annualizedVolatility(simpleReturns(v.slice(-61)), 12) : null,
    /** Worst 12-month change within the last five years. */
    worst12m: yearly.length ? Math.min(...yearly) : null,
    maxDrawdown: maxDrawdown(v),
    drawdowns,
    months: v.length,
  };
}

/** Correlation of monthly returns on matching months; null if either is constant. */
export function returnCorrelation(a: Point[], b: Point[]): number | null {
  const other = new Map(b.map((p) => [p.date.slice(0, 7), p.value]));
  const pairs = a.flatMap((p) => (other.has(p.date.slice(0, 7)) ? [[p.value, other.get(p.date.slice(0, 7))!]] : [])).slice(-61);
  const x = simpleReturns(pairs.map((p) => p[0]));
  const y = simpleReturns(pairs.map((p) => p[1]));
  if (x.every((r) => Math.abs(r) < 1e-12) || y.every((r) => Math.abs(r) < 1e-12)) return null;
  return correlation(x, y);
}
