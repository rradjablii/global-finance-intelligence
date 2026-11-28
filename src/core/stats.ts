/** Statistics on plain floating-point series. Returns null on insufficient data. */

export const mean = (x: number[]): number | null => (x.length ? x.reduce((a, b) => a + b, 0) / x.length : null);

export function stdev(x: number[]): number | null {
  if (x.length < 2) return null;
  const m = mean(x)!;
  return Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1));
}

export function simpleReturns(prices: number[]): number[] {
  const out: number[] = [];
  for (let i = 1; i < prices.length; i++) out.push(prices[i] / prices[i - 1] - 1);
  return out;
}

export function annualizedVolatility(returns: number[], periodsPerYear: number): number | null {
  const s = stdev(returns);
  return s === null ? null : s * Math.sqrt(periodsPerYear);
}

/** Annualised Sharpe ratio; riskFree is an annual rate. */
export function sharpe(returns: number[], riskFree: number, periodsPerYear: number): number | null {
  const s = stdev(returns);
  if (s === null || s < 1e-12) return null;
  return ((mean(returns)! - riskFree / periodsPerYear) / s) * Math.sqrt(periodsPerYear);
}

/** Sortino with downside deviation taken over all observations, target = riskFree. */
export function sortino(returns: number[], riskFree: number, periodsPerYear: number): number | null {
  if (returns.length < 2) return null;
  const target = riskFree / periodsPerYear;
  const downside = Math.sqrt(returns.reduce((a, r) => a + Math.min(0, r - target) ** 2, 0) / returns.length);
  if (downside < 1e-12) return null;
  return ((mean(returns)! - target) / downside) * Math.sqrt(periodsPerYear);
}

/** Largest peak-to-trough decline, as a positive fraction. */
export function maxDrawdown(prices: number[]): number | null {
  if (prices.length < 2) return null;
  let peak = prices[0];
  let worst = 0;
  for (const p of prices) {
    peak = Math.max(peak, p);
    worst = Math.max(worst, 1 - p / peak);
  }
  return worst;
}

/** Linear-interpolated quantile (Hyndman-Fan type 7). */
export function quantile(x: number[], q: number): number | null {
  if (!x.length) return null;
  const s = [...x].sort((a, b) => a - b);
  const h = (s.length - 1) * q;
  const lo = Math.floor(h);
  const hi = Math.ceil(h);
  return s[lo] + (h - lo) * (s[hi] - s[lo]);
}

/** Historical VaR as a positive loss fraction (0 if the quantile is a gain). */
export function valueAtRisk(returns: number[], confidence = 0.95): number | null {
  if (returns.length < 20) return null;
  return Math.max(0, -quantile(returns, 1 - confidence)!);
}

/** Mean loss in the tail at or beyond the VaR quantile. */
export function expectedShortfall(returns: number[], confidence = 0.95): number | null {
  if (returns.length < 20) return null;
  const cut = quantile(returns, 1 - confidence)!;
  return Math.max(0, -mean(returns.filter((r) => r <= cut))!);
}

export function correlation(x: number[], y: number[]): number | null {
  if (x.length !== y.length || x.length < 3) return null;
  const mx = mean(x)!;
  const my = mean(y)!;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < x.length; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  return sxx === 0 || syy === 0 ? null : sxy / Math.sqrt(sxx * syy);
}

/** Ordinary least squares y = alpha + beta·x. */
export function linearRegression(x: number[], y: number[]) {
  const r = correlation(x, y);
  if (r === null) return null;
  const beta = (r * stdev(y)!) / stdev(x)!;
  const alpha = mean(y)! - beta * mean(x)!;
  return { alpha, beta, rSquared: r * r, n: x.length };
}
