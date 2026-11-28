/**
 * Rates are decimal fractions (0.05 = 5%). Time is in years unless stated.
 */
import { D, toMoney, toRate, assertFinite, assertNonNegative, assertPositive } from "./money.ts";

export type Compounding = "simple" | "annual" | "semiannual" | "quarterly" | "monthly" | "daily" | "continuous";
export type DayCount = "ACT/360" | "ACT/365" | "30/360";

const PERIODS: Record<Exclude<Compounding, "simple" | "continuous">, number> = {
  annual: 1,
  semiannual: 2,
  quarterly: 4,
  monthly: 12,
  daily: 365,
};

/** Growth factor of 1 unit over `years` at nominal annual rate. */
export function growthFactor(rate: number, years: number, compounding: Compounding): number {
  assertFinite("rate", rate);
  assertNonNegative("years", years);
  if (compounding === "continuous") return Math.exp(rate * years);
  if (compounding === "simple") return new D(1).plus(new D(rate).times(years)).toNumber();
  const m = PERIODS[compounding];
  const base = new D(1).plus(new D(rate).div(m));
  if (base.lte(0)) throw new RangeError("rate implies a loss of 100% or more per period");
  return base.pow(new D(m).times(years)).toNumber();
}

/** Nominal APR -> effective annual yield (APY). */
export function aprToApy(apr: number, compounding: Compounding): number {
  // Simple interest paid once a year has APY equal to its APR.
  if (compounding === "simple") return apr;
  return toRate(growthFactor(apr, 1, compounding) - 1);
}

export function apyToApr(apy: number, compounding: Compounding): number {
  assertFinite("apy", apy);
  if (apy <= -1) throw new RangeError("apy must be greater than -100%");
  if (compounding === "simple" || compounding === "annual") return apy;
  if (compounding === "continuous") return toRate(Math.log1p(apy));
  const m = PERIODS[compounding];
  return toRate(m * (Math.pow(1 + apy, 1 / m) - 1));
}

export function yearFraction(start: Date, end: Date, convention: DayCount): number {
  if (end < start) throw new RangeError("end must not precede start");
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000);
  if (convention === "ACT/360") return days / 360;
  if (convention === "ACT/365") return days / 365;
  // 30/360 bond basis (ISDA).
  const d1 = Math.min(start.getUTCDate(), 30);
  const d2 = end.getUTCDate() === 31 && d1 === 30 ? 30 : end.getUTCDate();
  return (
    (360 * (end.getUTCFullYear() - start.getUTCFullYear()) +
      30 * (end.getUTCMonth() - start.getUTCMonth()) +
      (d2 - d1)) /
    360
  );
}

export interface DepositInput {
  principal: number;
  annualRate: number;
  months: number;
  compounding: Compounding;
  /** Tax on interest income, fraction. */
  taxRate?: number;
  /** One-off fees in the deposit currency. */
  fees?: number;
  /** Annual inflation, used for the real return. */
  inflation?: number;
}

export function depositReturn(i: DepositInput) {
  assertPositive("principal", i.principal);
  assertNonNegative("months", i.months);
  const taxRate = i.taxRate ?? 0;
  const fees = i.fees ?? 0;
  assertNonNegative("taxRate", taxRate);
  assertNonNegative("fees", fees);
  const years = i.months / 12;
  const P = new D(i.principal);
  const gross = P.times(new D(growthFactor(i.annualRate, years, i.compounding)).minus(1));
  const tax = gross.gt(0) ? gross.times(taxRate) : new D(0);
  const net = gross.minus(tax).minus(fees);
  const periodReturn = net.div(P).toNumber();
  const annualizedNet = years > 0 ? Math.pow(1 + periodReturn, 1 / years) - 1 : 0;
  return {
    grossInterest: toMoney(gross),
    tax: toMoney(tax),
    fees: toMoney(fees),
    netInterest: toMoney(net),
    maturityValue: toMoney(P.plus(net)),
    periodReturn: toRate(periodReturn),
    annualizedNetReturn: toRate(annualizedNet),
    realAnnualReturn:
      i.inflation === undefined ? null : toRate((1 + annualizedNet) / (1 + i.inflation) - 1),
  };
}

export interface LoanInput {
  principal: number;
  annualRate: number;
  months: number;
  upfrontFees?: number;
}

export interface Installment {
  period: number;
  payment: number;
  interest: number;
  principal: number;
  balance: number;
}

/**
 * Level-payment amortization with monthly compounding. Each line is rounded to
 * cents and the final payment absorbs the rounding residual, as lenders do.
 */
export function amortize(i: LoanInput) {
  assertPositive("principal", i.principal);
  assertPositive("months", i.months);
  assertNonNegative("annualRate", i.annualRate);
  if (!Number.isInteger(i.months) || i.months > 600) throw new RangeError("months must be an integer up to 600");
  const P = new D(i.principal);
  const r = new D(i.annualRate).div(12);
  const payment = (r.isZero() ? P.div(i.months) : P.times(r).div(new D(1).minus(r.plus(1).pow(-i.months)))).toDecimalPlaces(2);
  let balance = P;
  let totalInterest = new D(0);
  const schedule: Installment[] = [];
  for (let k = 1; k <= i.months; k++) {
    const interest = balance.times(r).toDecimalPlaces(2);
    let principalPart = payment.minus(interest);
    if (k === i.months || principalPart.gt(balance)) principalPart = balance;
    balance = balance.minus(principalPart);
    totalInterest = totalInterest.plus(interest);
    schedule.push({
      period: k,
      payment: toMoney(principalPart.plus(interest)),
      interest: toMoney(interest),
      principal: toMoney(principalPart),
      balance: toMoney(balance),
    });
    if (balance.isZero()) break;
  }
  const fees = i.upfrontFees ?? 0;
  assertNonNegative("upfrontFees", fees);
  return {
    monthlyPayment: payment.toNumber(),
    totalInterest: toMoney(totalInterest),
    totalPaid: toMoney(P.plus(totalInterest).plus(fees)),
    effectiveAnnualCost: effectiveLoanCost(i.principal - fees, schedule.map((s) => s.payment)),
    schedule,
  };
}

/** Annualised IRR of borrower cash flows (net proceeds vs monthly payments). */
export function effectiveLoanCost(netProceeds: number, payments: number[]): number | null {
  if (netProceeds <= 0) return null;
  const npv = (r: number) => payments.reduce((acc, p, k) => acc + p / Math.pow(1 + r, k + 1), 0) - netProceeds;
  let lo = -0.5;
  let hi = 1;
  if (npv(lo) < 0 || npv(hi) > 0) return null;
  for (let n = 0; n < 200; n++) {
    const mid = (lo + hi) / 2;
    if (npv(mid) > 0) lo = mid;
    else hi = mid;
  }
  return toRate(Math.pow(1 + (lo + hi) / 2, 12) - 1);
}

export interface SpreadInput {
  principal: number;
  depositRate: number;
  borrowRate: number;
  years: number;
  /** All other costs for the whole period, same currency. */
  otherCosts?: number;
  taxRate?: number;
}

/** Simplified (simple-interest) spread. Not an arbitrage profit estimate. */
export function interestSpread(i: SpreadInput) {
  assertPositive("principal", i.principal);
  assertPositive("years", i.years);
  const P = new D(i.principal);
  const spread = new D(i.depositRate).minus(i.borrowRate);
  const gross = P.times(spread).times(i.years);
  const taxable = P.times(i.depositRate).times(i.years);
  const tax = taxable.gt(0) ? taxable.times(i.taxRate ?? 0) : new D(0);
  const net = gross.minus(tax).minus(i.otherCosts ?? 0);
  return {
    spread: toRate(spread),
    grossProfit: toMoney(gross),
    tax: toMoney(tax),
    netProfit: toMoney(net),
    netAnnualReturnOnPrincipal: toRate(net.div(P).div(i.years)),
    breakEvenDepositRate: toRate(
      new D(i.borrowRate)
        .plus(new D(i.otherCosts ?? 0).div(P).div(i.years))
        .div(new D(1).minus(i.taxRate ?? 0)),
    ),
  };
}
