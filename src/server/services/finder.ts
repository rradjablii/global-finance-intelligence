/**
 * Carry finder: where money is cheap, where it pays, and what survives the
 * currency. National and policy rates, not offers a person can necessarily get.
 */
import type { Queryable } from "../db/client.ts";
import { loadMarket } from "./market.ts";
import { countrySummaries } from "./countries.ts";
import { listProducts } from "../repos/products.ts";
import { carryPair, inBaseTerms, theoreticalForward } from "../../core/fx.ts";

export type Basis = "bank" | "policy" | "interbank";
export interface FinderInput {
  base: string;
  basis: Basis;
  /** Added to the loan rate on policy/interbank bases, where no one borrows at the benchmark. */
  margin: number;
  amount: number;
  borrow?: string;
  deposit?: string;
  includeSimulated: boolean;
}

export async function rateFinder(q: Queryable, i: FinderInput) {
  const market = await loadMarket(q, i.includeSimulated);
  const countries = await countrySummaries(q, i.includeSimulated);
  const recent = `${new Date().getUTCFullYear() - 2}-01-01`;
  const basePolicy = market.latestRate(i.base, "policy");

  const rows = countries.map((c) => {
    const interbank = market.latestRate(c.currency_code, "interbank_3m");
    const pick = (o: { value: number; period: string; dataClass: string } | null | undefined) =>
      o && o.period >= recent ? { value: o.value, period: o.period, dataClass: o.dataClass } : null;
    const policy = pick(c.rates.policy);
    const bank = { deposit: pick(c.rates.deposit), loan: pick(c.rates.lending) };
    const benchmark = i.basis === "policy" ? policy : pick(interbank);
    const deposit = i.basis === "bank" ? bank.deposit : benchmark;
    const loan = i.basis === "bank" ? bank.loan : benchmark && { ...benchmark, value: benchmark.value + i.margin };
    const fx = market.fxStats(i.base, c.currency_code);
    // A steady adverse trend barely shows in volatility, so it is reported separately.
    const moves = fx ? { last12m: fx.change12m, trend: fx.trend, volatility: fx.volatility } : null;
    const forward = fx && policy && basePolicy ? theoreticalForward(1, basePolicy.value, policy.value, 1) - 1 : null;
    const terms = (r: { value: number } | null) =>
      r && moves
        ? { last12m: inBaseTerms(r.value, moves.last12m), hedged: forward === null ? null : inBaseTerms(r.value, forward) }
        : null;
    return {
      iso3: c.iso3, name: c.name, currency: c.currency_code, countryScore: c.score.score,
      deposit, loan, policy, fx: moves,
      depositInBase: terms(deposit), loanInBase: terms(loan),
    };
  });
  type Row = (typeof rows)[number];

  const usable = rows.filter((r) => r.fx);
  const pairOf = (from: Row, to: Row) => {
    if (!from.loan || !to.deposit || !from.fx || !to.fx) return null;
    const flat = carryPair(to.deposit.value, from.loan.value, 0, 0);
    const last = carryPair(to.deposit.value, from.loan.value, to.fx.last12m, from.fx.last12m);
    const relativeTrend = (1 + to.fx.trend) / (1 + from.fx.trend) - 1;
    const adverse = carryPair(to.deposit.value, from.loan.value, Math.min(0, relativeTrend), 0);
    const cross = from.currency === to.currency ? null : market.fxStats(from.currency, to.currency);
    return {
      borrow: { iso3: from.iso3, name: from.name, currency: from.currency, rate: from.loan.value, period: from.loan.period, policy: from.policy?.value ?? null },
      deposit: { iso3: to.iso3, name: to.name, currency: to.currency, rate: to.deposit.value, period: to.deposit.period, policy: to.policy?.value ?? null, countryScore: to.countryScore },
      spread: flat.net,
      breakEvenMove: flat.breakEvenMove,
      last12m: last.net,
      trendAdjusted: adverse.net,
      volatility: from.currency === to.currency ? 0 : (cross?.volatility ?? null),
      worst12m: from.currency === to.currency ? 0 : (cross?.worst12m ?? null),
      worstCase: cross ? carryPair(to.deposit.value, from.loan.value, cross.worst12m, 0).net : from.currency === to.currency ? flat.net : null,
      yearlyProfit: { flat: i.amount * flat.net, last12m: i.amount * last.net, trendAdjusted: i.amount * adverse.net },
    };
  };

  // One candidate per currency on each side: its cheapest lender and best payer.
  const best = (list: Row[], value: (r: Row) => number | undefined, sign: 1 | -1) => {
    const map = new Map<string, Row>();
    for (const r of list) {
      const v = value(r);
      const prior = map.get(r.currency);
      if (v !== undefined && (!prior || sign * v < sign * value(prior)!)) map.set(r.currency, r);
    }
    return [...map.values()];
  };
  const lenders = best(usable, (r) => r.loan?.value, 1);
  const payers = best(usable, (r) => r.deposit?.value, -1);
  const pairs = lenders
    .flatMap((from) => payers.map((to) => (from.iso3 === to.iso3 ? null : pairOf(from, to))))
    .filter((p) => p !== null && p.spread > 0)
    .map((p) => p!)
    .sort((a, b) => b.trendAdjusted - a.trendAdjusted);
  // At most three lenders per deposit market, so one high payer cannot fill the list.
  const shown = new Map<string, number>();
  const varied = pairs.filter((p) => {
    const n = (shown.get(p.deposit.iso3) ?? 0) + 1;
    shown.set(p.deposit.iso3, n);
    return n <= 3;
  });

  const from = rows.find((r) => r.iso3 === i.borrow);
  const to = rows.find((r) => r.iso3 === i.deposit);

  // Published bank products, converted the same way.
  const products = (await listProducts(q, { includeSimulated: i.includeSimulated, limit: 5000 })).items;
  const offers = (categories: string[], direction: 1 | -1) =>
    products
      .filter((p) => categories.includes(p.category) && p.interest_rate !== null && p.interest_rate > 0 && !p.is_promotional)
      .sort((a, b) => direction * (a.interest_rate! - b.interest_rate!))
      .slice(0, 15)
      .map((p) => {
        const fx = market.fxStats(i.base, p.currency_code);
        return {
          id: p.id, bank: p.issuer_name, name: p.name, country: p.country_name, currency: p.currency_code, category: p.category,
          rate: p.interest_rate!, months: p.maturity_months, inBase: fx ? inBaseTerms(p.interest_rate!, fx.change12m) : null, sourceUrl: p.source_url,
        };
      });

  return {
    base: i.base,
    basis: i.basis,
    margin: i.basis === "bank" ? 0 : i.margin,
    amount: i.amount,
    rows,
    pairs: varied.slice(0, 60),
    selected: from && to ? pairOf(from, to) : null,
    bankDeposits: offers(["term_deposit", "savings", "government_bond"], -1),
    bankLoans: offers(["personal_loan", "business_loan", "mortgage"], 1),
    containsSimulated: rows.some((r) => r.deposit?.dataClass === "simulated"),
  };
}
