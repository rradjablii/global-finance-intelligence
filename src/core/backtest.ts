/**
 * Monthly carry-strategy backtest with point-in-time data.
 * A decision on date d may only use observations whose publication date is <= d.
 */
import { annualizedVolatility, maxDrawdown, sharpe, sortino, valueAtRisk, expectedShortfall } from "./stats.ts";

export interface Dated {
  /** Reference date of the observation, ISO yyyy-mm-dd. */
  date: string;
  /** When it became public. */
  publishedAt: string;
  value: number;
}

/** Latest-reference value known at `asOf`, taking the latest revision known then. */
export function knownAt(series: Dated[], asOf: string): Dated | null {
  let best: Dated | null = null;
  for (const o of series) {
    if (o.publishedAt > asOf || o.date > asOf) continue;
    if (!best || o.date > best.date || (o.date === best.date && o.publishedAt > best.publishedAt)) best = o;
  }
  return best;
}

export interface BacktestInput {
  /** Month-end spot, domestic per foreign, ascending. */
  spot: { date: string; value: number }[];
  domesticRate: Dated[];
  foreignRate: Dated[];
  /** Hold the carry position only if the known differential exceeds this. */
  threshold: number;
  /** Cost charged whenever the position is opened or closed, fraction. */
  switchCost: number;
}

export function backtestCarry(i: BacktestInput) {
  const spot = [...i.spot].sort((a, b) => a.date.localeCompare(b.date));
  let equity = 1;
  let inPosition = false;
  const path: { date: string; equity: number; inPosition: boolean; signalDifferential: number | null; periodReturn: number }[] = [];
  const returns: number[] = [];
  for (let k = 0; k + 1 < spot.length; k++) {
    const d = spot[k].date;
    const rd = knownAt(i.domesticRate, d);
    const rf = knownAt(i.foreignRate, d);
    const diff = rd && rf ? rf.value - rd.value : null;
    const want = diff !== null && diff > i.threshold;
    let r = want !== inPosition ? -i.switchCost : 0;
    if (want) r += (1 + rf!.value / 12) * (spot[k + 1].value / spot[k].value) - 1 - rd!.value / 12;
    inPosition = want;
    equity *= 1 + r;
    returns.push(r);
    path.push({ date: spot[k + 1].date, equity, inPosition: want, signalDifferential: diff, periodReturn: r });
  }
  const years = returns.length / 12;
  return {
    path,
    months: returns.length,
    monthsInPosition: path.filter((p) => p.inPosition).length,
    totalReturn: equity - 1,
    annualizedReturn: years > 0 && equity > 0 ? Math.pow(equity, 1 / years) - 1 : null,
    volatility: annualizedVolatility(returns, 12),
    sharpe: sharpe(returns, 0, 12),
    sortino: sortino(returns, 0, 12),
    maxDrawdown: maxDrawdown([1, ...path.map((p) => p.equity)]),
    valueAtRisk95: valueAtRisk(returns),
    expectedShortfall95: expectedShortfall(returns),
  };
}
