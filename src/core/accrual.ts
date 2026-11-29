/**
 * Deposit interest schedule in the deposit's own currency, with withholding tax
 * taken when each amount of interest is credited.
 */
import { D } from "./money.ts";
import { yearFraction, type DayCount } from "./interest.ts";

export type Frequency = "simple" | "annual" | "semiannual" | "quarterly" | "monthly" | "daily" | "custom";
const PER_YEAR = { annual: 1, semiannual: 2, quarterly: 4, monthly: 12, daily: 365 } as const;

export interface DepositPlan {
  annualRate: number;
  start: string;
  maturity: string;
  dayCount?: DayCount;
  compounding: Frequency;
  /** Capitalisation dates for a custom contractual schedule. */
  customDates?: string[];
  /** Interest paid out every N months instead of staying in the deposit. */
  payoutMonths?: number;
  /** Annual simple rate earned on paid-out interest (reinvestment assumption). */
  reinvestRate?: number;
  /** Variable-rate deposits: the rate applying from each date. */
  rateChanges?: { date: string; rate: number }[];
  withholdingRate?: number;
  earlyWithdrawal?: {
    date: string;
    /** Rate paid for the whole holding period instead of the contract rate. */
    penaltyRate?: number;
    /** Share of earned interest lost, 0-1. */
    forfeitShare?: number;
  };
}

export const parseDate = (s: string): Date => {
  const d = new Date(`${s}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s) throw new RangeError(`invalid date: ${s}`);
  return d;
};

/** Add months, clamping to the end of shorter months. */
export function addMonths(date: string, months: number): string {
  const d = parseDate(date);
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, last));
  return target.toISOString().slice(0, 10);
}

export const addDays = (date: string, days: number) => new Date(parseDate(date).getTime() + days * 86_400_000).toISOString().slice(0, 10);
const days = (a: string, b: string) => Math.round((parseDate(b).getTime() - parseDate(a).getTime()) / 86_400_000);

export interface Accrual {
  /** All amounts are per the principal supplied, in the deposit currency. */
  grossInterest: number;
  withholding: number;
  balance: number;
  end: string;
  years: number;
  early: boolean;
  timeline: { date: string; balance: number }[];
}

export function accrue(principal: number, plan: DepositPlan): Accrual {
  if (!(principal > 0) || !Number.isFinite(principal)) throw new RangeError("principal must be greater than zero");
  const w = plan.withholdingRate ?? 0;
  if (w < 0 || w > 1) throw new RangeError("withholding rate must be between 0 and 1");
  const dayCount = plan.dayCount ?? "ACT/365";
  const { start, maturity } = plan;
  if (days(start, maturity) <= 0) throw new RangeError("maturity must be after the start date");
  const early = plan.earlyWithdrawal;
  if (early && (days(start, early.date) <= 0 || days(early.date, maturity) <= 0)) throw new RangeError("early withdrawal must fall between start and maturity");
  const end = early?.date ?? maturity;
  if (days(start, end) > 366 * 50) throw new RangeError("term is limited to 50 years");
  const yf = (a: string, b: string) => yearFraction(parseDate(a), parseDate(b), dayCount);

  const changes = [...(plan.rateChanges ?? [])].sort((a, b) => a.date.localeCompare(b.date));
  const rateAt = (date: string) => {
    if (early?.penaltyRate !== undefined) return early.penaltyRate;
    let r = plan.annualRate;
    for (const c of changes) if (c.date <= date) r = c.rate;
    return r;
  };

  const payout = plan.payoutMonths ?? 0;
  const m = plan.compounding in PER_YEAR ? PER_YEAR[plan.compounding as keyof typeof PER_YEAR] : 0;

  // Dates on which interest is credited, each with the contractual length in years.
  const events: { date: string; length: number | null }[] = [];
  const regular = (step: (i: number) => string, length: number) => {
    let previous = start;
    for (let i = 1; ; i++) {
      const next = step(i);
      if (next > end) break;
      events.push({ date: next, length });
      previous = next;
    }
    if (previous < end) events.push({ date: end, length: null });
  };
  if (payout) regular((i) => addMonths(start, i * payout), payout / 12);
  else if (plan.compounding === "daily") regular((i) => addDays(start, i), 1 / 365);
  else if (m) regular((i) => addMonths(start, i * (12 / m)), 1 / m);
  else if (plan.compounding === "custom") {
    for (const date of [...(plan.customDates ?? [])].sort()) if (date > start && date < end) events.push({ date, length: null });
    events.push({ date: end, length: null });
  } else events.push({ date: end, length: null });

  let balance = new D(principal);
  let paidOut = new D(0);
  let gross = new D(0);
  let tax = new D(0);
  const payments: { date: string; amount: InstanceType<typeof D> }[] = [];
  const timeline = [{ date: start, balance: principal }];
  let from = start;
  for (const e of events) {
    const span = days(from, e.date);
    // A scheduled period has its contractual length; a stub is measured by day count.
    const length = e.length ?? yf(from, e.date);
    const cuts = [from, ...changes.map((c) => c.date).filter((d) => d > from && d < e.date), e.date];
    let factor = new D(1);
    let simple = new D(0);
    for (let k = 0; k + 1 < cuts.length; k++) {
      const part = (length * days(cuts[k], cuts[k + 1])) / span;
      const r = rateAt(cuts[k]);
      if (m && !payout) {
        const base = new D(1).plus(new D(r).div(m));
        const exponent = m * part;
        factor = factor.times(Math.abs(exponent - 1) < 1e-12 ? base : base.pow(exponent));
      } else simple = simple.plus(new D(r).times(part));
    }
    const interest = m && !payout ? balance.times(factor.minus(1)) : balance.times(simple);
    const withheld = interest.gt(0) ? interest.times(w) : new D(0);
    gross = gross.plus(interest);
    tax = tax.plus(withheld);
    if (payout) {
      paidOut = paidOut.plus(interest.minus(withheld));
      payments.push({ date: e.date, amount: interest.minus(withheld) });
    } else balance = balance.plus(interest).minus(withheld);
    from = e.date;
    if (plan.compounding !== "daily" || payout || e.date === end || days(start, e.date) % 30 === 0)
      timeline.push({ date: e.date, balance: balance.plus(paidOut).toNumber() });
  }
  // Reinvestment of paid-out interest, simple, to the end date.
  let extra = new D(0);
  for (const p of payments) {
    const earned = p.amount.times(plan.reinvestRate ?? 0).times(yf(p.date, end));
    const withheld = earned.gt(0) ? earned.times(w) : new D(0);
    gross = gross.plus(earned);
    tax = tax.plus(withheld);
    extra = extra.plus(earned).minus(withheld);
  }
  let final = balance.plus(paidOut).plus(extra);
  const forfeit = early?.forfeitShare ?? 0;
  if (forfeit) {
    if (forfeit < 0 || forfeit > 1) throw new RangeError("forfeited share must be between 0 and 1");
    gross = gross.times(1 - forfeit);
    tax = tax.times(1 - forfeit);
    final = new D(principal).plus(gross).minus(tax);
  }
  timeline[timeline.length - 1] = { date: end, balance: final.toNumber() };
  return { grossInterest: gross.toNumber(), withholding: tax.toNumber(), balance: final.toNumber(), end, years: yf(start, end), early: !!early, timeline };
}
