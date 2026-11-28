/**
 * QUOTATION CONVENTION (used everywhere in this module):
 *   S = units of DOMESTIC currency per 1 unit of FOREIGN currency.
 * A rise in S means the foreign currency appreciated, which benefits a domestic
 * investor holding foreign assets.
 */
import { assertFinite, assertNonNegative, assertPositive, toRate } from "./money.ts";

/** Domestic Return = (1 + foreign return) × (S1 / S0) − 1 */
export function unhedgedDomesticReturn(foreignReturn: number, s0: number, s1: number): number {
  assertFinite("foreignReturn", foreignReturn);
  assertPositive("initial FX rate", s0);
  assertPositive("ending FX rate", s1);
  return toRate((1 + foreignReturn) * (s1 / s0) - 1);
}

export interface CarryInput {
  /** Annual rate earned in the foreign (investment) currency. */
  investmentRate: number;
  /** Annual rate paid in the domestic (funding) currency. */
  borrowingRate: number;
  years: number;
  spot: number;
  /** Assumed spot at maturity, same convention. */
  endSpot: number;
  /** Other costs as a fraction of principal for the whole period. */
  otherCosts?: number;
  taxRate?: number;
}

export function carryTrade(i: CarryInput) {
  assertPositive("years", i.years);
  const costs = i.otherCosts ?? 0;
  assertNonNegative("otherCosts", costs);
  const foreignReturn = i.investmentRate * i.years;
  const borrowCost = i.borrowingRate * i.years;
  const afterTax = foreignReturn > 0 ? foreignReturn * (1 - (i.taxRate ?? 0)) : foreignReturn;
  const domestic = unhedgedDomesticReturn(afterTax, i.spot, i.endSpot);
  const net = domestic - borrowCost - costs;
  // Solve (1 + afterTax) * S1/S0 - 1 - borrowCost - costs = 0 for S1.
  const breakEvenSpot = (i.spot * (1 + borrowCost + costs)) / (1 + afterTax);
  return {
    interestDifferential: toRate(i.investmentRate - i.borrowingRate),
    domesticReturn: domestic,
    netReturn: toRate(net),
    annualizedNetReturn: toRate(net / i.years),
    breakEvenSpot: toRate(breakEvenSpot),
    /** Foreign-currency move that wipes out the carry (negative = depreciation). */
    breakEvenMove: toRate(breakEvenSpot / i.spot - 1),
  };
}

/** F = S × (1 + r_d·t) / (1 + r_f·t), simple money-market compounding. */
export function theoreticalForward(spot: number, domesticRate: number, foreignRate: number, years: number): number {
  assertPositive("spot", spot);
  assertPositive("years", years);
  const den = 1 + foreignRate * years;
  const num = 1 + domesticRate * years;
  if (den <= 0 || num <= 0) throw new RangeError("rate/tenor combination is not meaningful");
  return toRate((spot * num) / den);
}

export interface CipQuotes {
  spotBid: number;
  spotAsk: number;
  forwardBid: number;
  forwardAsk: number;
  domesticDepositRate: number;
  domesticBorrowRate: number;
  foreignDepositRate: number;
  foreignBorrowRate: number;
  years: number;
  /** Transaction costs as a fraction of notional. */
  transactionCost?: number;
}

/**
 * Round-trip deviation from covered interest parity using bid/ask quotes.
 * Positive values are theoretical only: they ignore collateral, credit lines,
 * counterparty risk and market access.
 */
export function coveredInterestParity(q: CipQuotes) {
  for (const k of ["spotBid", "spotAsk", "forwardBid", "forwardAsk", "years"] as const) assertPositive(k, q[k]);
  if (q.spotBid > q.spotAsk || q.forwardBid > q.forwardAsk) throw new RangeError("bid must not exceed ask");
  const t = q.years;
  const cost = q.transactionCost ?? 0;
  // Borrow domestic, buy foreign spot (ask), deposit foreign, sell forward (bid).
  const intoForeign =
    (1 / q.spotAsk) * (1 + q.foreignDepositRate * t) * q.forwardBid - (1 + q.domesticBorrowRate * t) - cost;
  // Borrow foreign, sell spot (bid), deposit domestic, buy forward (ask).
  const intoDomestic =
    q.spotBid * (1 + q.domesticDepositRate * t) * (1 / q.forwardAsk) - (1 + q.foreignBorrowRate * t) - cost;
  const spotMid = (q.spotBid + q.spotAsk) / 2;
  const forwardMid = (q.forwardBid + q.forwardAsk) / 2;
  const rdMid = (q.domesticDepositRate + q.domesticBorrowRate) / 2;
  const rfMid = (q.foreignDepositRate + q.foreignBorrowRate) / 2;
  const parityForward = theoreticalForward(spotMid, rdMid, rfMid, t);
  return {
    parityForward,
    quotedForwardMid: toRate(forwardMid),
    forwardDeviation: toRate(forwardMid / parityForward - 1),
    returnBorrowDomestic: toRate(intoForeign),
    returnBorrowForeign: toRate(intoDomestic),
    direction:
      intoForeign > 0 && intoForeign >= intoDomestic
        ? ("borrow-domestic" as const)
        : intoDomestic > 0
          ? ("borrow-foreign" as const)
          : ("none" as const),
  };
}

/** Return of a foreign deposit hedged back with a forward sale of maturity value. */
export function hedgedReturn(foreignPeriodReturn: number, spot: number, forward: number): number {
  assertPositive("spot", spot);
  assertPositive("forward", forward);
  return toRate((1 + foreignPeriodReturn) * (forward / spot) - 1);
}

export function convert(amount: number, domesticPerForeign: number): number {
  assertFinite("amount", amount);
  assertPositive("rate", domesticPerForeign);
  return toRate(amount * domesticPerForeign);
}

/**
 * An interest rate re-expressed in a base currency after the exchange rate of
 * the rate's currency (measured in base units) changed by `move`.
 */
export function inBaseTerms(rate: number, move: number): number {
  assertFinite("rate", rate);
  assertFinite("move", move);
  return toRate((1 + rate) * (1 + move) - 1);
}

/**
 * Borrow in one currency, deposit in another, for one year. Both moves are the
 * change of each currency measured in a common base currency.
 */
export function carryPair(depositRate: number, loanRate: number, depositMove: number, loanMove: number) {
  // Change of the deposit currency measured in the funding currency.
  const relative = (1 + depositMove) / (1 + loanMove) - 1;
  const net = carryTrade({ investmentRate: depositRate, borrowingRate: loanRate, years: 1, spot: 1, endSpot: 1 + relative });
  return { net: net.netReturn, breakEvenMove: net.breakEvenMove, relativeMove: toRate(relative) };
}
