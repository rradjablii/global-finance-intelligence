/**
 * Real, after-cost, currency-adjusted returns.
 *
 * EXCHANGE RATE CONVENTION: units of the investor's BASE currency per ONE unit
 * of the investment currency. A higher rate means the investment currency rose.
 *
 * REAL RETURN: (1 + nominal return) / (CPI_end / CPI_start) - 1, using the
 * price level of the currency in which the result is measured, once.
 */
import { accrue, type Accrual, type DepositPlan } from "./accrual.ts";
import { theoreticalForward } from "./fx.ts";
import { yearFraction } from "./interest.ts";

export interface Costs {
  /** Conversion spread plus percentage fee, each way, as a fraction. */
  entrySpread?: number;
  exitSpread?: number;
  /** Fixed charges in base currency (transfer, conversion). */
  entryFees?: number;
  exitFees?: number;
  /** Fixed charges in the investment currency (correspondent, closing). */
  foreignFees?: number;
  /** Account maintenance per month, investment currency, settled at the end. */
  monthlyFee?: number;
  /** Fixed early-withdrawal charge, investment currency. */
  earlyFee?: number;
}

export interface Taxes {
  /** Investor's home-country tax rate on the interest. */
  residenceRate?: number;
  /** Whether foreign withholding is credited against home tax. */
  creditForeignTax?: boolean;
  /** Tax on a currency gain, if the investor's rules have one. */
  fxGainRate?: number;
}

export interface DepositCase {
  /** Initial capital in base currency. */
  capital: number;
  spotStart: number;
  /** Assumed (or historical) spot at the end of the deposit. */
  spotEnd: number;
  plan: DepositPlan;
  costs?: Costs;
  taxes?: Taxes;
  /** CPI_end / CPI_start for the investor's country; null if unavailable. */
  baseInflation: number | null;
  localInflation: number | null;
  /** Hedge: forward rate (same convention) locked for the maturity proceeds. */
  forward?: number;
}

const positive = (name: string, v: number) => {
  if (!(v > 0) || !Number.isFinite(v)) throw new RangeError(`${name} must be greater than zero`);
};
const share = (name: string, v: number) => {
  if (!(v >= 0 && v < 1) || !Number.isFinite(v)) throw new RangeError(`${name} must be at least 0 and below 100%`);
};

const real = (nominal: number, inflation: number | null) => (inflation === null ? null : (1 + nominal) / inflation - 1);
const annualize = (r: number | null, years: number) => (r === null || r <= -1 || years <= 0 ? null : Math.pow(1 + r, 1 / years) - 1);

/** Months of holding, for per-month charges (a part month counts). */
const monthsHeld = (years: number) => Math.ceil(years * 12 - 1e-9);

function settle(c: DepositCase) {
  positive("capital", c.capital);
  positive("starting exchange rate", c.spotStart);
  positive("ending exchange rate", c.spotEnd);
  const k = c.costs ?? {};
  const t = c.taxes ?? {};
  const entrySpread = k.entrySpread ?? 0;
  const exitSpread = k.exitSpread ?? 0;
  share("entry spread", entrySpread);
  share("exit spread", exitSpread);
  share("residence tax", t.residenceRate ?? 0);
  share("currency-gain tax", t.fxGainRate ?? 0);
  for (const [name, v] of Object.entries(k)) if (v !== undefined && !(v >= 0)) throw new RangeError(`${name} must not be negative`);

  const invested = c.capital - (k.entryFees ?? 0);
  positive("capital after entry fees", invested);
  const principal = invested / (c.spotStart * (1 + entrySpread));
  const a: Accrual = accrue(principal, c.plan);
  const foreignFees = (k.foreignFees ?? 0) + (k.monthlyFee ?? 0) * monthsHeld(a.years) + (a.early ? (k.earlyFee ?? 0) : 0);
  const foreignEnd = a.balance - foreignFees;
  return { k, t, entrySpread, exitSpread, principal, accrual: a, foreignFees, foreignEnd };
}

/** Everything that depends on the ending exchange rate. */
function convertBack(c: DepositCase, s: ReturnType<typeof settle>, spotEnd: number) {
  // A hedge fixes the rate; after an early withdrawal it no longer matches.
  const rate = c.forward !== undefined && !s.accrual.early ? c.forward : spotEnd;
  const proceeds = s.foreignEnd * rate * (1 - s.exitSpread);
  const withholdingBase = s.accrual.withholding * rate;
  const interestBase = Math.max(0, s.accrual.grossInterest * rate);
  const homeTax = interestBase * (s.t.residenceRate ?? 0);
  const additionalTax = s.t.creditForeignTax ? Math.max(0, homeTax - withholdingBase) : homeTax;
  const fxGain = s.principal * (rate - c.spotStart);
  const fxTax = Math.max(0, fxGain) * (s.t.fxGainRate ?? 0);
  const final = proceeds - (s.k.exitFees ?? 0) - additionalTax - fxTax;
  return { rate, proceeds, withholdingBase, additionalTax, fxTax, final };
}

/** Ending spot at which the final value equals `target`; null if none exists. */
function solveSpot(c: DepositCase, s: ReturnType<typeof settle>, target: number): number | null {
  const f = (spot: number) => convertBack({ ...c, forward: undefined }, s, spot).final - target;
  let lo = c.spotStart * 1e-6;
  let hi = c.spotStart * 1e6;
  if (f(lo) > 0 || f(hi) < 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) > 0) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

export function evaluateDeposit(c: DepositCase) {
  const s = settle(c);
  const x = convertBack(c, s, c.spotEnd);
  const { accrual: a, principal } = s;
  const nominalReturn = x.final / c.capital - 1;
  const realReturn = real(nominalReturn, c.baseInflation);
  const localReturn = s.foreignEnd / principal - 1;
  const localReal = real(localReturn, c.localInflation);

  // Exact split of (final - capital): the lines below sum to net profit.
  const entryCosts = principal * c.spotStart - c.capital;
  const interest = a.grossInterest * c.spotStart;
  const currency = (principal + a.grossInterest - a.withholding - s.foreignFees) * (x.rate - c.spotStart);
  const taxes = -(a.withholding * c.spotStart + x.additionalTax + x.fxTax);
  const costs = entryCosts - s.foreignFees * c.spotStart - s.foreignEnd * x.rate * s.exitSpread - (s.k.exitFees ?? 0);

  const breakEvenSpot = solveSpot(c, s, c.capital);
  const realBreakEvenSpot = c.baseInflation === null ? null : solveSpot(c, s, c.capital * c.baseInflation);
  return {
    initialCapital: c.capital,
    spotStart: c.spotStart,
    foreignPrincipal: principal,
    grossInterest: a.grossInterest,
    withholdingTax: a.withholding,
    foreignFees: s.foreignFees,
    foreignEndBalance: s.foreignEnd,
    spotEnd: x.rate,
    hedged: c.forward !== undefined && !a.early,
    finalValue: x.final,
    additionalTax: x.additionalTax + x.fxTax,
    totalTaxes: x.withholdingBase + x.additionalTax + x.fxTax,
    totalCosts: -costs,
    nominalProfit: x.final - c.capital,
    nominalReturn,
    baseInflation: c.baseInflation === null ? null : c.baseInflation - 1,
    /** Profit in start-date purchasing power. */
    realProfit: c.baseInflation === null ? null : x.final / c.baseInflation - c.capital,
    realReturn,
    annualizedNominal: annualize(nominalReturn, a.years),
    annualizedReal: annualize(realReturn, a.years),
    localReturn,
    localRealReturn: localReal,
    decomposition: { interest, currency, taxes, costs },
    breakEvenSpot,
    breakEvenMove: breakEvenSpot === null ? null : breakEvenSpot / c.spotStart - 1,
    realBreakEvenSpot,
    realBreakEvenMove: realBreakEvenSpot === null ? null : realBreakEvenSpot / c.spotStart - 1,
    years: a.years,
    end: a.end,
    early: a.early,
    timeline: a.timeline,
  };
}
export type DepositResult = ReturnType<typeof evaluateDeposit>;

/** CIP estimate, base per investment currency. NOT a dealable quote. */
export function estimatedForward(spot: number, baseMoneyRate: number, investMoneyRate: number, years: number): number {
  return theoreticalForward(spot, baseMoneyRate, investMoneyRate, years);
}

export interface CarryCase {
  /** Amount borrowed, expressed in base currency at the start. */
  notional: number;
  /** Investor's own money held as margin (earns nothing here). 0 = not stated. */
  equity: number;
  /** Base per unit of the funding currency. */
  fundingStart: number;
  fundingEnd: number;
  /** Base per unit of the investment currency. */
  investStart: number;
  investEnd: number;
  borrowRate: number;
  plan: DepositPlan;
  /** Spread on each funding <-> investment conversion. */
  spread?: number;
  /** All other fixed charges, base currency. */
  fees?: number;
  /** Tax on profit after funding interest; losses are not relieved. */
  taxRate?: number;
  /** Covered trade: funding currency per unit of investment currency, bid side. */
  forward?: number;
  baseInflation: number | null;
}

export function evaluateCarry(c: CarryCase) {
  positive("notional", c.notional);
  for (const [n, v] of [["funding start rate", c.fundingStart], ["funding end rate", c.fundingEnd], ["investment start rate", c.investStart], ["investment end rate", c.investEnd]] as const) positive(n, v);
  if (!(c.equity >= 0)) throw new RangeError("equity must not be negative");
  const spread = c.spread ?? 0;
  share("spread", spread);
  share("tax", c.taxRate ?? 0);

  const borrowed = c.notional / c.fundingStart; // funding currency
  const crossStart = c.investStart / c.fundingStart; // funding per invest
  const principal = borrowed / (crossStart * (1 + spread));
  const a = accrue(principal, c.plan);
  const years = yearFraction(new Date(`${c.plan.start}T00:00:00Z`), new Date(`${a.end}T00:00:00Z`), c.plan.dayCount ?? "ACT/365");
  const covered = c.forward !== undefined && !a.early;
  const crossEnd = covered ? c.forward! : (c.investEnd / c.fundingEnd) * (1 - spread);
  const repayment = borrowed * (1 + c.borrowRate * years);
  const proceeds = a.balance * crossEnd; // funding currency
  const preTax = (proceeds - repayment) * c.fundingEnd - (c.fees ?? 0);
  const tax = Math.max(0, preTax) * (c.taxRate ?? 0);
  const profit = preTax - tax;

  const fundingCost = borrowed * c.borrowRate * years * c.fundingEnd;
  const interestIncome = a.grossInterest * c.investStart;
  const base = c.equity > 0 ? c.equity : c.notional;
  const nominalReturn = profit / base;
  // Only invested equity loses purchasing power; borrowed money does not.
  const realReturn = c.baseInflation === null ? null : c.equity > 0 ? (1 + nominalReturn) / c.baseInflation - 1 : nominalReturn / c.baseInflation;
  const realProfit = c.baseInflation === null ? null : c.equity > 0 ? (c.equity + profit) / c.baseInflation - c.equity : profit / c.baseInflation;

  // Cross rate at which profit before tax is zero.
  const breakEvenCross = (repayment + (c.fees ?? 0) / c.fundingEnd) / a.balance;
  return {
    covered,
    borrowed,
    principal,
    repayment,
    proceeds,
    crossStart,
    crossEnd,
    interestIncome,
    withholdingTax: a.withholding * c.investStart,
    fundingCost,
    grossCarry: interestIncome - borrowed * c.borrowRate * years * c.fundingStart,
    /** Cost (+) or gain (-) of the forward relative to spot. */
    hedgeCost: covered ? (crossStart - c.forward!) / crossStart : null,
    tax,
    profit,
    nominalReturn,
    realProfit,
    realReturn,
    annualizedReal: annualize(realReturn, years),
    returnOn: c.equity > 0 ? ("equity" as const) : ("notional" as const),
    breakEvenCross,
    breakEvenMove: breakEvenCross / (crossStart * (1 - (covered ? 0 : spread))) - 1,
    years,
    timeline: a.timeline,
  };
}

export interface Scenario { id: "optimistic" | "base" | "trend" | "pessimistic" | "custom"; label: string; move: number }

/**
 * Exchange-rate scenarios from historical volatility: one standard deviation
 * over the horizon. A description of past variability, not a forecast.
 */
export function scenarios(volatility: number | null, years: number, customMove: number, trend: number | null = null): Scenario[] {
  const band = volatility === null ? null : volatility * Math.sqrt(Math.max(years, 0));
  return [
    ...(band === null ? [] : [{ id: "optimistic" as const, label: "Optimistic (+1 historical σ)", move: Math.exp(band) - 1 }]),
    { id: "base" as const, label: "Base (rate unchanged)", move: 0 },
    ...(trend === null ? [] : [{ id: "trend" as const, label: "Recent 3-year trend continues", move: Math.pow(1 + trend, years) - 1 }]),
    ...(band === null ? [] : [{ id: "pessimistic" as const, label: "Pessimistic (−1 historical σ)", move: Math.exp(-band) - 1 }]),
    { id: "custom" as const, label: "Your scenario", move: customMove },
  ];
}

/** Real return grid: rows move the exchange rate, columns shift base inflation. */
export function sensitivityMatrix(c: DepositCase, moves: number[], inflationShifts: number[]) {
  const s = settle(c);
  const years = s.accrual.years;
  const annual = c.baseInflation === null ? null : Math.pow(c.baseInflation, 1 / years) - 1;
  return moves.map((move) => {
    const final = convertBack(c, s, c.spotStart * (1 + move)).final;
    return inflationShifts.map((shift) => (annual === null ? null : final / c.capital / Math.pow(1 + annual + shift, years) - 1));
  });
}

/** One-at-a-time changes and their effect on the real return. */
export function sensitivityList(c: DepositCase) {
  const base = evaluateDeposit(c);
  const years = base.years;
  const annual = c.baseInflation === null ? 0 : Math.pow(c.baseInflation, 1 / years) - 1;
  const inflation = (d: number) => (c.baseInflation === null ? null : Math.pow(1 + annual + d, years));
  const cases: [string, DepositCase][] = [
    ["Inflation +2pp", { ...c, baseInflation: inflation(0.02) }],
    ["Inflation −2pp", { ...c, baseInflation: inflation(-0.02) }],
    ["Currency falls 10%", { ...c, spotEnd: c.spotEnd * 0.9, forward: undefined }],
    ["Currency rises 10%", { ...c, spotEnd: c.spotEnd * 1.1, forward: undefined }],
    ["Deposit rate +2pp", { ...c, plan: { ...c.plan, annualRate: c.plan.annualRate + 0.02 } }],
    ["Deposit rate −2pp", { ...c, plan: { ...c.plan, annualRate: c.plan.annualRate - 0.02 } }],
    ["Home tax +10pp", { ...c, taxes: { ...c.taxes, residenceRate: Math.min(0.99, (c.taxes?.residenceRate ?? 0) + 0.1) } }],
    ["Conversion cost +1pp each way", { ...c, costs: { ...c.costs, entrySpread: (c.costs?.entrySpread ?? 0) + 0.01, exitSpread: (c.costs?.exitSpread ?? 0) + 0.01 } }],
  ];
  return cases.map(([label, changed]) => {
    const r = evaluateDeposit(changed);
    return { label, realReturn: r.realReturn, change: r.realReturn === null || base.realReturn === null ? null : r.realReturn - base.realReturn };
  });
}
