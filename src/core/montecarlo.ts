import { quantile, mean } from "./stats.ts";
import { assertNonNegative, assertPositive } from "./money.ts";

/** Work cap so a request handler can never run an unbounded simulation. */
export const MAX_STEPS_TOTAL = 3_000_000;

/** mulberry32: small seeded PRNG, for reproducible research runs (not cryptography). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(next: () => number): number {
  const u = Math.max(next(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next());
}

export interface CarrySimInput {
  investmentRate: number;
  borrowingRate: number;
  years: number;
  /** Expected annual drift of S (domestic per foreign). */
  fxDrift: number;
  fxVolatility: number;
  otherCosts?: number;
  paths: number;
  seed: number;
}

/** FX follows geometric Brownian motion with monthly steps. Excludes jumps. */
export function simulateCarry(i: CarrySimInput) {
  assertPositive("years", i.years);
  assertPositive("paths", i.paths);
  assertNonNegative("fxVolatility", i.fxVolatility);
  const steps = Math.max(1, Math.round(i.years * 12));
  if (i.paths * steps > MAX_STEPS_TOTAL) throw new RangeError("simulation too large: reduce paths or horizon");
  const dt = i.years / steps;
  const next = rng(i.seed);
  const results: number[] = [];
  for (let p = 0; p < i.paths; p++) {
    let logS = 0;
    for (let s = 0; s < steps; s++) {
      logS += (i.fxDrift - 0.5 * i.fxVolatility ** 2) * dt + i.fxVolatility * Math.sqrt(dt) * gaussian(next);
    }
    results.push(
      (1 + i.investmentRate * i.years) * Math.exp(logS) - 1 - i.borrowingRate * i.years - (i.otherCosts ?? 0),
    );
  }
  const p5 = quantile(results, 0.05)!;
  const tail = results.filter((r) => r <= p5);
  const lo = quantile(results, 0.005)!;
  const hi = quantile(results, 0.995)!;
  const bins = 40;
  const width = (hi - lo) / bins || 1e-9;
  const histogram = Array.from({ length: bins }, (_, k) => ({ x: lo + (k + 0.5) * width, count: 0 }));
  for (const r of results) histogram[Math.min(bins - 1, Math.max(0, Math.floor((r - lo) / width)))].count++;
  return {
    paths: i.paths,
    seed: i.seed,
    mean: mean(results)!,
    p5,
    p50: quantile(results, 0.5)!,
    p95: quantile(results, 0.95)!,
    probabilityOfLoss: results.filter((r) => r < 0).length / results.length,
    valueAtRisk95: Math.max(0, -p5),
    expectedShortfall95: Math.max(0, -mean(tail)!),
    histogram,
  };
}
