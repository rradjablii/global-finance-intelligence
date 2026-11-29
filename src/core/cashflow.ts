/**
 * Borrow-and-deposit cash flows.
 *
 * Exchange rates are base currency per unit of the leg's currency. A "move" is
 * the total change of that rate over the horizon, applied smoothly month by month.
 * Every flow is converted at the rate of its own month and deflated to the start.
 */
import { accrue, addMonths, type Frequency } from "./accrual.ts";

export type Repayment = "amortizing" | "interest_only" | "bullet" | "balloon";

export interface LoanTerms {
  principal: number;
  annualRate: number;
  months: number;
  type: Repayment;
  /** Share of principal left for the final payment (balloon). */
  balloonShare?: number;
  rateChanges?: { month: number; rate: number }[];
}

export interface Payment { month: number; interest: number; principal: number; payment: number; balance: number }

export function loanSchedule(l: LoanTerms): Payment[] {
  if (!(l.principal > 0)) throw new RangeError("loan principal must be greater than zero");
  if (!Number.isInteger(l.months) || l.months < 1 || l.months > 600) throw new RangeError("loan term must be 1 to 600 months");
  if (!(l.annualRate >= 0)) throw new RangeError("loan rate must not be negative");
  const rateAt = (month: number) => (l.rateChanges ?? []).filter((c) => c.month <= month).sort((a, b) => a.month - b.month).at(-1)?.rate ?? l.annualRate;
  const target = l.type === "balloon" ? l.principal * (l.balloonShare ?? 0.5) : 0;
  const out: Payment[] = [];
  let balance = l.principal;
  let accrued = 0;
  let level = 0;
  let levelRate = NaN;
  for (let month = 1; month <= l.months; month++) {
    const rate = rateAt(month);
    const r = rate / 12;
    const interest = balance * r;
    const last = month === l.months;
    let principal = 0;
    let payment = 0;
    if (l.type === "bullet") {
      // Simple interest, everything due at maturity.
      accrued += interest;
      if (last) { principal = balance; payment = balance + accrued; }
    } else if (l.type === "interest_only") {
      principal = last ? balance : 0;
      payment = interest + principal;
    } else {
      if (rate !== levelRate) {
        const left = l.months - month + 1;
        level = r === 0 ? (balance - target) / left : ((balance - target / (1 + r) ** left) * r) / (1 - (1 + r) ** -left);
        levelRate = rate;
      }
      principal = last ? balance : level - interest;
      payment = interest + principal;
    }
    balance -= principal;
    out.push({ month, interest, principal, payment, balance: Math.abs(balance) < 1e-7 ? 0 : balance });
  }
  return out;
}

/** Annualised internal rate of return of monthly flows; null unless it is well defined. */
export function annualIrr(flows: number[]): number | null {
  let changes = 0;
  const signs = flows.filter((f) => Math.abs(f) > 1e-6).map(Math.sign);
  for (let i = 1; i < signs.length; i++) if (signs[i] !== signs[i - 1]) changes++;
  if (changes !== 1 || signs[0] > 0) return null;
  const npv = (r: number) => flows.reduce((a, f, k) => a + f / (1 + r) ** k, 0);
  let lo = -0.9;
  let hi = 1;
  if (npv(lo) < 0 || npv(hi) > 0) return null;
  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    if (npv(mid) > 0) lo = mid;
    else hi = mid;
  }
  return (1 + (lo + hi) / 2) ** 12 - 1;
}

export interface LeveragedCase {
  loan: LoanTerms & { originationRate?: number; originationFixed?: number; earlyFeeRate?: number };
  /** The deposit term, which is the investment horizon. */
  months: number;
  depositRate: number;
  compounding: Frequency;
  loanSpot: number;
  depositSpot: number;
  loanMove: number;
  depositMove: number;
  /** Conversion spread per conversion, fraction. */
  spread: number;
  loanCurrency: string;
  depositCurrency: string;
  baseCurrency: string;
  withholdingRate?: number;
  /** Fixed charges in base currency. */
  transferFees?: number;
  /** CPI_end / CPI_start over the horizon; null if unavailable. */
  inflation: number | null;
  start: string;
}

export function evaluateLeveraged(c: LeveragedCase) {
  if (!Number.isInteger(c.months) || c.months < 1 || c.months > 600) throw new RangeError("horizon must be 1 to 600 months");
  for (const [n, v] of [["loan exchange rate", c.loanSpot], ["deposit exchange rate", c.depositSpot], ["loan currency move", 1 + c.loanMove], ["deposit currency move", 1 + c.depositMove]] as const)
    if (!(v > 0)) throw new RangeError(`${n} must be positive`);
  const L = c.loan;
  const cross = c.loanCurrency !== c.depositCurrency;
  const loanFx = (m: number) => c.loanSpot * (1 + c.loanMove) ** (m / c.months);
  const depFx = (m: number) => c.depositSpot * (1 + c.depositMove) ** (m / c.months);
  // Converting to or from the base currency costs the spread once.
  const buyLoanCcy = c.loanCurrency === c.baseCurrency ? 0 : c.spread;

  const origination = L.principal * (L.originationRate ?? 0) + (L.originationFixed ?? 0);
  const net = L.principal - origination;
  if (!(net > 0)) throw new RangeError("fees consume the whole loan");
  const deposited = cross ? (net * c.loanSpot) / (c.depositSpot * (1 + c.spread)) : net;
  const deposit = accrue(deposited, {
    annualRate: c.depositRate, start: c.start, maturity: addMonths(c.start, c.months), compounding: c.compounding, withholdingRate: c.withholdingRate,
  });

  const schedule = loanSchedule(L);
  const flows = new Array<number>(c.months + 1).fill(0);
  const fees = c.transferFees ?? 0;
  flows[0] = -fees;
  let interestBase = 0;
  let spreadBase = cross ? net * c.loanSpot - deposited * c.depositSpot : 0;
  let repaidBase = 0;
  for (const p of schedule) {
    if (p.month > c.months) break;
    const value = p.payment * loanFx(p.month);
    flows[p.month] -= value * (1 + buyLoanCcy);
    spreadBase += value * buyLoanCcy;
    repaidBase += value;
    interestBase += (L.type === "bullet" ? 0 : p.interest) * loanFx(p.month);
  }
  // A loan that outlives the deposit is settled from the proceeds.
  let outstanding = 0;
  let earlyFee = 0;
  if (L.months > c.months) {
    const at = schedule[c.months - 1];
    const accrued = L.type === "bullet" ? schedule.slice(0, c.months).reduce((a, p) => a + p.interest, 0) : 0;
    outstanding = at.balance + accrued;
    earlyFee = at.balance * (L.earlyFeeRate ?? 0);
    const value = (outstanding + earlyFee) * loanFx(c.months);
    flows[c.months] -= value * (1 + buyLoanCcy);
    spreadBase += value * buyLoanCcy;
    repaidBase += value;
    interestBase += accrued * loanFx(c.months);
  } else if (L.type === "bullet") interestBase += schedule.reduce((a, p) => a + p.interest, 0) * loanFx(L.months);

  const sellSpread = c.depositCurrency === c.baseCurrency ? 0 : c.spread;
  const proceeds = deposit.balance * depFx(c.months);
  // Unconverted case: both legs in one foreign currency, netted before conversion.
  flows[c.months] += proceeds * (1 - sellSpread) - fees;
  spreadBase += proceeds * sellSpread;

  const nominal = flows.reduce((a, f) => a + f, 0);
  const deflate = (m: number) => (c.inflation === null ? 1 : c.inflation ** (m / c.months));
  const real = c.inflation === null ? null : flows.reduce((a, f, m) => a + f / deflate(m), 0);
  let running = 0;
  let outOfPocket = 0;
  for (const f of flows) {
    running += f;
    outOfPocket = Math.max(outOfPocket, -running);
  }
  const realFlows = flows.map((f, m) => f / deflate(m));
  return {
    flows,
    schedule: schedule.slice(0, Math.min(L.months, c.months)),
    borrowedBase: L.principal * c.loanSpot,
    deposited,
    depositEnd: deposit.balance,
    nominalProfit: nominal,
    realProfit: real,
    inflationEffect: real === null ? null : real - nominal,
    /** Money-weighted annual rate; null for flow patterns without a single meaning. */
    annualizedReal: c.inflation === null ? null : annualIrr(realFlows),
    /** Real profit per year relative to the amount borrowed. */
    returnOnBorrowed: real === null ? null : (real / (L.principal * c.loanSpot)) * (12 / c.months),
    outOfPocket,
    totalLoanRepayment: repaidBase,
    financingCost: interestBase + (origination + earlyFee) * c.loanSpot,
    depositIncome: deposit.grossInterest * depFx(c.months),
    taxes: deposit.withholding * depFx(c.months),
    transactionCosts: spreadBase + 2 * fees + (origination + earlyFee) * c.loanSpot,
    outstandingAtMaturity: outstanding,
    mismatch: L.months > c.months ? "loan_outlives_deposit" : L.months < c.months ? "loan_due_first" : "matched",
  };
}
