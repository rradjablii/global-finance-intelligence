/**
 * Opportunity discovery: finds deposit and loan sources, matches them, runs the
 * cash flows and ranks the results. Sources are bank-published offers or
 * published averages; policy and market rates are never used as either.
 */
import type { Queryable } from "../db/client.ts";
import { loadMarket, type Market } from "./market.ts";
import { countrySummaries, type CountrySummary } from "./countries.ts";
import { listProducts, type ProductRow } from "../repos/products.ts";
import { realReturnContext } from "./realreturn.ts";
import type { DailyRates } from "./spot.ts";
import { addMonths, parseDate, type Frequency } from "../../core/accrual.ts";
import { evaluateDeposit, estimatedForward } from "../../core/realreturn.ts";
import { evaluateLeveraged, type LeveragedCase, type Repayment } from "../../core/cashflow.ts";
import { constantFactor, forecastFactor } from "../../core/inflation.ts";
import { currencyStats } from "../../core/fxstats.ts";
import { classifyRisk, RISK_LEVELS, type RiskLevel } from "../../core/risk.ts";

export interface ScanInput {
  base: string;
  residence: string;
  capital: number;
  months: number;
  customer: "individual" | "business";
  risk: "low" | "moderate" | "high" | "very_high";
  loanAmount: number;
  maxLoanRate: number;
  repayment: Repayment;
  /** One-way conversion spread: an assumption, since bid/ask is not published. */
  spread: number;
  taxRate: number;
  accessibleOnly: boolean;
  /** An offer the user holds, matched like any other. */
  ownLoan?: { rate: number; country: string };
  includeSimulated: boolean;
  daily: DailyRates | null;
  today?: string;
}

export type Kind = "Bank offer" | "Government security" | "Published average" | "Your offer";
export interface Leg {
  kind: Kind;
  provider: string;
  product: string;
  country: string;
  countryName: string;
  currency: string;
  rate: number;
  comparisonRate: number | null;
  date: string;
  stale: boolean;
  source: string | null;
  insured: boolean;
  min: number | null;
  max: number | null;
  termMonths: number | null;
  compounding: Frequency;
  variable: boolean;
  conditions: string | null;
  restrictions: string | null;
  eligibility: { status: "Check with bank" | "Access unverified" | "Not eligible"; text: string };
}

/** True when a bank's published conditions restrict the product to residents or citizens. */
export const requiresResidency = (conditions: string | null | undefined) => /RESIDENCY_STATUS|CITIZENSHIP|\bresidents?\b|\bresidency\b|\bcitizens?\b/i.test(conditions ?? "");

// Loans tied to a purchase cannot be placed on deposit.
const PURPOSE = /car\b|auto|vehicle|green|student|educat|solar|sustainab|boat|motor|veteran|bridg|home|equipment|lease|premium funding|insurance|agri|farm/i;
const AGE_LIMIT_DAYS = 800;

function eligibilityFor(country: string, countryName: string, residence: string, kind: Kind, side: "loan" | "deposit"): Leg["eligibility"] {
  if (kind === "Your offer") return { status: "Check with bank", text: "Your own offer; you know its conditions." };
  if (country === residence)
    return { status: "Check with bank", text: kind === "Published average" ? `A ${countryName} average, not an offer. Ask local banks for their actual terms.` : "In your country of residence. Approval and conditions still apply." };
  return {
    status: "Access unverified",
    text: side === "loan"
      ? `Lenders in ${countryName} commonly require residency, local income or collateral. Nothing here shows you can borrow there.`
      : `Opening a deposit in ${countryName} as a non-resident has not been verified.`,
  };
}

function legs(i: ScanInput, market: Market, countries: CountrySummary[], products: ProductRow[], today: string) {
  const byIso = new Map(countries.map((c) => [c.iso3, c]));
  const age = (d: string) => (Date.parse(today) - Date.parse(d)) / 86_400_000;
  const deposits: Leg[] = [];
  const loans: Leg[] = [];
  let residencyExcluded = 0;

  for (const c of countries) {
    const average = (type: string, side: "deposit" | "loan", wbOnly: boolean, label: string): Leg | null => {
      const o = market.latestRate(c.currency_code, type, c.iso3);
      if (!o || age(o.period) > AGE_LIMIT_DAYS || (wbOnly && o.sourceId !== "worldbank_wdi") || o.value <= 0) return null;
      return {
        kind: "Published average", provider: `${c.name} average`, product: label, country: c.iso3, countryName: c.name, currency: c.currency_code,
        rate: o.value, comparisonRate: null, date: o.period, stale: age(o.period) > (o.sourceId === "worldbank_wdi" ? 365 : 120), source: o.sourceUrl,
        insured: false, min: null, max: null, termMonths: null, compounding: "annual", variable: false, conditions: null, restrictions: null,
        eligibility: eligibilityFor(c.iso3, c.name, i.residence, "Published average", side),
      };
    };
    const dep = average("deposit_avg", "deposit", false, "Average deposit rate");
    if (dep) deposits.push(dep);
    // Consumer credit where published; otherwise the World Bank's national lending
    // rate. Euro-area and US "lending_avg" are mortgages and are never used.
    const loan = average("consumer_loan", "loan", false, "Average consumer loan rate") ?? average("lending_avg", "loan", true, "Average lending rate (annual)");
    if (loan) loans.push(loan);
  }

  for (const p of products) {
    const c = byIso.get(p.country_iso3);
    if (!c || p.interest_rate === null || p.interest_rate <= 0 || p.is_promotional) continue;
    const residency = p.country_iso3 === i.residence ? "resident" : "non_resident";
    const flag = p.eligibility.find((e) => e.residency === residency && e.customerType === i.customer);
    // Products published for the other customer type are not matched.
    if (p.eligibility.length && !flag && p.category !== "government_bond") continue;
    const government = p.category === "government_bond";
    // `undefined` means the database predates migration 007, so residency rules
    // are unknown: a foreign bank product is then left out rather than guessed at.
    const unloaded = p.conditions === undefined && !government;
    if (p.country_iso3 !== i.residence && (unloaded || requiresResidency(p.conditions))) { residencyExcluded++; continue; }
    const leg = (side: "deposit" | "loan"): Leg => ({
      kind: government ? "Government security" : "Bank offer", provider: p.issuer_name, product: p.name, country: p.country_iso3, countryName: c.name,
      currency: p.currency_code, rate: p.interest_rate!, comparisonRate: p.comparison_rate ?? null, date: p.last_verified_at ?? p.effective_date ?? today,
      stale: age(p.last_verified_at ?? p.effective_date ?? today) > 30, source: p.source_url, insured: government || p.deposit_insured === "yes",
      min: p.min_amount, max: p.max_amount, termMonths: p.maturity_months,
      compounding: (p.rate_basis === "APY" ? "annual" : p.compounding) as Frequency, variable: p.rate_type === "floating",
      conditions: p.conditions ?? null, restrictions: p.withdrawal_restrictions,
      eligibility: flag?.status === "not_eligible" ? { status: "Not eligible", text: "The published conditions exclude you." } : eligibilityFor(p.country_iso3, c.name, i.residence, "Bank offer", side),
    });
    if (["term_deposit", "government_bond", "corporate_deposit"].includes(p.category)) {
      // A fixed term must match the horizon; anything else means breaking it or reinvesting.
      if (p.maturity_months === i.months && (p.category !== "corporate_deposit" || i.customer === "business")) deposits.push(leg("deposit"));
    } else if (p.category === "savings") deposits.push(leg("deposit"));
    else if ((p.category === "personal_loan" && i.customer === "individual") || (p.category === "business_loan" && i.customer === "business")) {
      if (!PURPOSE.test(p.name) && (p.maturity_months === null || p.maturity_months >= i.months)) loans.push(leg("loan"));
    }
  }

  if (i.ownLoan) {
    const c = byIso.get(i.ownLoan.country);
    if (c) loans.push({
      kind: "Your offer", provider: "Your loan offer", product: "Entered by you", country: c.iso3, countryName: c.name, currency: c.currency_code,
      rate: i.ownLoan.rate, comparisonRate: null, date: today, stale: false, source: null, insured: false, min: null, max: null, termMonths: i.months,
      compounding: "annual", variable: false, conditions: null, restrictions: null, eligibility: eligibilityFor(c.iso3, c.name, i.residence, "Your offer", "loan"),
    });
  }

  // One entry per provider and currency: the highest deposit rate, the cheapest loan.
  const best = (list: Leg[], better: (a: Leg, b: Leg) => boolean) => {
    const map = new Map<string, Leg>();
    for (const l of list) {
      const key = `${l.provider}|${l.currency}|${l.kind}`;
      const prior = map.get(key);
      if (!prior || better(l, prior)) map.set(key, l);
    }
    return [...map.values()].filter((l) => l.eligibility.status !== "Not eligible" && (!i.accessibleOnly || l.eligibility.status !== "Access unverified"));
  };
  const cost = (l: Leg) => l.comparisonRate ?? l.rate;
  return {
    residencyExcluded,
    deposits: best(deposits, (a, b) => a.rate > b.rate),
    loans: best(loans.filter((l) => cost(l) <= i.maxLoanRate), (a, b) => cost(a) < cost(b)),
  };
}

const MOVES = [0.05, -0.05, -0.1, -0.2];
/** Assumed devaluation for pegged currencies, whose history shows no risk. */
const PEG_STRESS = -0.2;

/** Largest fall of the deposit currency (against the loan side) that still breaks even. */
function breakEven(profit: (move: number) => number): number | null {
  let lo = -0.99;
  let hi = 3;
  if (profit(lo) > 0 || profit(hi) < 0) return null;
  for (let n = 0; n < 60; n++) {
    const mid = (lo + hi) / 2;
    if (profit(mid) > 0) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

export async function scanOpportunitiesGlobal(q: Queryable, i: ScanInput) {
  const today = i.today ?? new Date().toISOString().slice(0, 10);
  const market = await loadMarket(q, i.includeSimulated);
  const countries = await countrySummaries(q, i.includeSimulated);
  const products = (await listProducts(q, { includeSimulated: i.includeSimulated, limit: 5000 })).items;
  const { deposits, loans, residencyExcluded } = legs(i, market, countries, products, today);
  const involved = [...new Set([...deposits, ...loans].map((l) => l.country).concat(i.residence))];
  // Spot, history, inflation and risk for every country involved, reusing the calculator's service.
  const context = await realReturnContext(q, { base: i.base, residence: i.residence, destinations: involved, includeSimulated: i.includeSimulated, daily: i.daily });
  const info = new Map(context.destinations.map((d) => [d.iso3, d]));

  const end = addMonths(today, i.months);
  const years = (parseDate(end).getTime() - parseDate(today).getTime()) / (365 * 86_400_000);
  const cpi = context.base.cpi;
  const forecast = forecastFactor(cpi.forecasts, today, end);
  const inflation = forecast !== null
    ? { factor: forecast, kind: "Forecast", note: "IMF forecast" }
    : cpi.latest
      ? { factor: constantFactor(cpi.latest.value, years), kind: "Estimate", note: `Latest published ${(cpi.latest.value * 100).toFixed(1)}% (${cpi.latest.period.slice(0, 7)}) held constant` }
      : { factor: null, kind: "Missing", note: `No inflation data for ${context.base.cpiArea}` };

  const stats = (currency: string, against: string) => {
    if (currency === against) return { volatility: 0, trend: 0 };
    const a = [...info.values()].find((d) => d.currency === currency);
    const b = against === i.base ? null : [...info.values()].find((d) => d.currency === against);
    const toBase = (d: typeof a) => (!d || d.currency === i.base ? null : new Map(d.history.map((x) => [x.date.slice(0, 7), x.value])));
    const am = toBase(a);
    const bm = toBase(b ?? undefined);
    const months = [...(am ?? bm)?.keys() ?? []];
    const series = months.flatMap((m) => {
      const x = am ? am.get(m) : 1;
      const y = bm ? bm.get(m) : 1;
      return x && y ? [{ date: `${m}-28`, value: x / y }] : [];
    });
    if (series.length < 26) return null;
    const s = currencyStats(series);
    return s.volatility === null || s.trend === null ? null : { volatility: s.volatility, trend: s.trend };
  };
  const over = (annual: number) => (1 + annual) ** years - 1;
  const memo = new Map<string, ReturnType<typeof stats>>();
  const fx = (currency: string, against: string) => {
    const key = `${currency}/${against}`;
    if (!memo.has(key)) memo.set(key, stats(currency, against));
    return memo.get(key)!;
  };

  const common = (deposit: Leg, funding: string, loan: Leg | null) => {
    const d = info.get(deposit.country)!;
    const s = fx(deposit.currency, funding);
    const money = d.moneyRate?.value;
    return {
      s,
      risk: classifyRisk({
        borrowed: !!loan, currencyExposed: deposit.currency !== funding || (!!loan && loan.currency !== i.base),
        volatility: s?.volatility ?? null, trend: s?.trend ?? null, countryScore: d.risk.countryScore, insured: deposit.insured,
        unusualRate: money !== undefined && deposit.rate - money > 0.05, averageOnly: deposit.kind === "Published average" || loan?.kind === "Published average",
      }),
      countryScore: d.risk.countryScore,
      bankScore: d.risk.bankScore,
    };
  };

  // ---- Own money ----
  const ownCases = deposits.flatMap((deposit) => {
    const d = info.get(deposit.country);
    const spot = d?.spot?.value;
    const s = fx(deposit.currency, i.base);
    if (!d || !spot || !s) return [];
    const local = i.capital / spot;
    if ((deposit.min !== null && local < deposit.min) || (deposit.max !== null && local > deposit.max)) return [];
    const spread = deposit.currency === i.base ? 0 : i.spread;
    const run = (move: number) =>
      evaluateDeposit({
        capital: i.capital, spotStart: spot, spotEnd: spot * (1 + move),
        plan: { annualRate: deposit.rate, start: today, maturity: end, compounding: deposit.compounding },
        costs: { entrySpread: spread, exitSpread: spread }, taxes: { residenceRate: i.taxRate },
        baseInflation: inflation.factor, localInflation: null,
      });
    const trendMove = over(Math.min(0, s.trend));
    const cautious = run(trendMove);
    return [{ deposit, s, spot, run, trendMove, cautious, value: cautious.realProfit ?? cautious.nominalProfit }];
  });

  // ---- Borrowed money ----
  const leveragedCases = loans.flatMap((loan) => {
    const l = info.get(loan.country);
    const loanSpot = l?.spot?.value;
    if (!l || !loanSpot) return [];
    // The requested amount, kept inside the lender's published limits.
    let principal = i.loanAmount / loanSpot;
    if (loan.min !== null) principal = Math.max(principal, loan.min);
    if (loan.max !== null) principal = Math.min(principal, loan.max);
    if (principal * loanSpot > i.loanAmount * 1.001) return [];
    const termMonths = loan.termMonths ?? i.months;
    return deposits.flatMap((deposit) => {
      // The same bank would not pay more than it charges; averages from one country are not a trade.
      if (loan.provider === deposit.provider) return [];
      const d = info.get(deposit.country);
      const depositSpot = d?.spot?.value;
      const dep = fx(deposit.currency, i.base);
      const lend = fx(loan.currency, i.base);
      const rel = fx(deposit.currency, loan.currency);
      if (!d || !depositSpot || !dep || !lend || !rel) return [];
      const amount = (principal * loanSpot) / depositSpot;
      if ((deposit.min !== null && amount < deposit.min) || (deposit.max !== null && amount > deposit.max)) return [];
      const input: LeveragedCase = {
        // The comparison rate includes standard fees, so it is the better cost estimate.
        loan: { principal, annualRate: loan.comparisonRate ?? loan.rate, months: termMonths, type: i.repayment },
        months: i.months, depositRate: deposit.rate, compounding: deposit.compounding, loanSpot, depositSpot, loanMove: 0, depositMove: 0,
        spread: i.spread, loanCurrency: loan.currency, depositCurrency: deposit.currency, baseCurrency: i.base,
        withholdingRate: i.taxRate, inflation: inflation.factor, start: today,
      };
      // Cautious: adverse trends repeat (deposit currency falls, loan currency rises); favourable ones are ignored.
      const same = deposit.currency === loan.currency;
      const depositMove = same ? over(dep.trend) : over(Math.min(0, dep.trend));
      const loanMove = same ? over(dep.trend) : over(Math.max(0, lend.trend));
      const moves = deposit.currency === i.base ? { depositMove: 0, loanMove: loan.currency === i.base ? 0 : loanMove } : { depositMove, loanMove: loan.currency === i.base ? 0 : loanMove };
      const cautious = evaluateLeveraged({ ...input, ...moves });
      return [{ loan, deposit, input, moves, rel, cautious, value: cautious.realProfit ?? cautious.nominalProfit }];
    });
  });

  const allowed = RISK_LEVELS.indexOf(({ low: "Low", moderate: "Moderate", high: "High", very_high: "Very high" } as Record<string, RiskLevel>)[i.risk]);
  const ORDER = { "Check with bank": 0, "Access unverified": 1, "Not eligible": 2 };

  const pegged = (c: { volatility: number }, currency: string, against: string) => currency !== against && c.volatility < 0.01;
  const words = (p: number) => `${(p * 100).toFixed(1)}%`;

  const finishOwn = (x: (typeof ownCases)[number]) => {
    const { deposit, s, run, cautious, trendMove, spot } = x;
    const base = common(deposit, i.base, null);
    const foreign = deposit.currency !== i.base;
    const band = s.volatility * Math.sqrt(years);
    const scenario = (label: string, move: number) => {
      const r = run(move);
      return { label, move, realProfit: r.realProfit, nominalProfit: r.nominalProfit };
    };
    const unchanged = run(0);
    const isPegged = pegged(s, deposit.currency, i.base);
    const pessimistic = isPegged
      ? scenario("Stress: peg breaks (−20%)", PEG_STRESS)
      : scenario("Pessimistic", foreign ? Math.min(Math.exp(-band) - 1, trendMove) : 0);
    const scenarios = foreign
      ? [scenario("Optimistic", Math.exp(band) - 1), scenario("Base (rate unchanged)", 0), pessimistic, ...MOVES.map((m) => scenario(`Currency ${m > 0 ? "+" : ""}${m * 100}%`, m))]
      : [scenario("Outcome", 0)];
    const be = foreign && inflation.factor !== null ? cautious.realBreakEvenMove : null;
    const money = info.get(deposit.country)!.moneyRate?.value;
    const baseMoney = context.base.moneyRate;
    const hedged = foreign && money !== undefined && baseMoney !== null
      ? run(estimatedForward(spot, baseMoney, money, years) / spot - 1).realProfit : null;
    const why = [
      `${words(deposit.rate)} a year from ${deposit.provider}.`,
      !foreign && "No currency risk: the deposit is in your own currency.",
      foreign && s.volatility < 0.05 && "The currency has been comparatively stable.",
      deposit.insured && (deposit.kind === "Government security" ? "Issued by a government." : "The product is covered by deposit protection."),
      deposit.kind === "Bank offer" && "A rate the bank itself publishes.",
    ];
    const wrong = [
      foreign && `${deposit.currency} could fall against ${i.base}.`,
      isPegged && "The exchange rate is pegged or managed; a devaluation would be sudden. The pessimistic figure assumes a 20% break, which is an assumption.",
      deposit.kind === "Published average" && "No bank is offering exactly this rate; yours may be much lower.",
      deposit.eligibility.status !== "Check with bank" && deposit.eligibility.text,
      i.taxRate === 0 && "Tax is not included and would reduce the return.",
      deposit.restrictions ?? (deposit.termMonths && "Money is locked for the term."),
      deposit.variable && "The rate can change at any time.",
    ];
    return {
      id: `own|${deposit.provider}|${deposit.currency}|${deposit.product}`, strategy: "own" as const, deposit, loan: null, months: i.months,
      amount: i.capital, realProfit: cautious.realProfit, nominalProfit: cautious.nominalProfit, realReturn: cautious.realReturn,
      annualizedReal: cautious.annualizedReal, unchangedRealProfit: unchanged.realProfit,
      versusCash: inflation.factor === null ? null : cautious.nominalProfit / inflation.factor,
      outOfPocket: i.capital, scenarios, pessimisticRealProfit: pessimistic.realProfit, breakEvenMove: be,
      hedgedRealProfit: hedged, volatility: foreign ? s.volatility : 0, trend: foreign ? s.trend : 0,
      risk: base.risk, countryScore: base.countryScore, bankScore: base.bankScore,
      breakdown: {
        invested: i.capital, loanRepayment: 0, interestIncome: unchanged.decomposition.interest, financingCost: 0, taxes: cautious.totalTaxes,
        transactionCosts: cautious.totalCosts, currencyEffect: cautious.nominalProfit - unchanged.nominalProfit,
        nominalProfit: cautious.nominalProfit, inflationEffect: cautious.realProfit === null ? null : cautious.realProfit - cautious.nominalProfit, realProfit: cautious.realProfit,
      },
      flows: null as number[] | null, mismatch: "matched", why: why.filter(Boolean) as string[], wrong: wrong.filter(Boolean) as string[],
    };
  };

  const finishBorrowed = (x: (typeof leveragedCases)[number]) => {
    const { loan, deposit, input, moves, rel, cautious } = x;
    const base = common(deposit, loan.currency, loan);
    const cross = deposit.currency !== loan.currency;
    const run = (extra: Partial<LeveragedCase>) => evaluateLeveraged({ ...input, ...extra });
    // Scenario moves are of the deposit currency; the loan currency stays unchanged.
    const at = (label: string, move: number) => {
      const same = !cross && deposit.currency !== i.base;
      const r = run(deposit.currency === i.base ? { loanMove: -move / (1 + move) } : { depositMove: move, loanMove: same ? move : 0 });
      return { label, move, realProfit: r.realProfit, nominalProfit: r.nominalProfit };
    };
    const band = rel.volatility * Math.sqrt(years);
    const adverse = Math.min(Math.exp(-band) - 1, over(Math.min(0, rel.trend)));
    const exposed = cross || deposit.currency !== i.base;
    const isPegged = cross && rel.volatility < 0.01;
    const pessimistic = isPegged ? at("Stress: peg breaks (−20%)", PEG_STRESS) : at("Pessimistic", exposed ? adverse : 0);
    const scenarios = exposed
      ? [at("Optimistic", Math.exp(band) - 1), at("Base (rates unchanged)", 0), pessimistic, ...MOVES.map((m) => at(`Deposit currency ${m > 0 ? "+" : ""}${m * 100}%`, m))]
      : [at("Outcome", 0)];
    const unchanged = run({ loanMove: 0, depositMove: 0 });
    const be = cross ? breakEven((m) => { const r = at("", m); return r.realProfit ?? r.nominalProfit; }) : null;
    const lm = info.get(loan.country)!.moneyRate?.value;
    const dm = info.get(deposit.country)!.moneyRate?.value;
    // Hedging the proceeds at parity removes the rate gap between the money markets.
    const hedged = cross && lm !== undefined && dm !== undefined && loan.currency === i.base
      ? run({ depositMove: estimatedForward(input.depositSpot, lm, dm, years) / input.depositSpot - 1 }).realProfit : null;
    const gap = deposit.rate - (loan.comparisonRate ?? loan.rate);
    const rates = `Borrow at ${words(loan.comparisonRate ?? loan.rate)}${loan.comparisonRate === null ? "" : " including standard fees"}, deposit at ${words(deposit.rate)}`;
    const why = [
      gap > 0 ? `${rates}: a ${words(gap)} gap before currency and costs.` : cautious.nominalProfit > 0 ? `${rates}: the gain comes from the currency or repayment pattern, not the rates.` : null,
      !cross && "Both sides are in one currency.",
      cross && rel.volatility < 0.05 && "The two currencies have moved little against each other.",
      cautious.mismatch === "matched" && "Loan and deposit run for the same period.",
    ];
    const wrong = [
      gap <= 0 && `${rates}: borrowing costs more than the deposit pays.`,
      cross && `${deposit.currency} could fall against ${loan.currency}.`,
      isPegged && "The two currencies are held together by a peg. The pessimistic figure assumes a 20% break, which is an assumption.",
      loan.eligibility.text,
      deposit.eligibility.status !== "Check with bank" && deposit.eligibility.text,
      "Loan terms often forbid using the money for investment, and may need collateral.",
      cautious.outOfPocket > 0 && "You must fund repayments from other money before the deposit matures.",
      cautious.mismatch === "loan_outlives_deposit" && "Debt remains when the deposit ends; early-repayment charges are not known.",
      i.taxRate === 0 && "Tax is not included.",
      loan.variable && "The loan rate can rise.",
      loan.comparisonRate === null && "Loan fees are not included.",
      loan.comparisonRate !== null && "The comparison rate is based on a standard example loan; your fees may differ.",
    ];
    return {
      id: `loan|${loan.provider}|${loan.currency}|${deposit.provider}|${deposit.currency}`, strategy: "borrowed" as const, deposit, loan, months: i.months,
      amount: cautious.borrowedBase, realProfit: cautious.realProfit, nominalProfit: cautious.nominalProfit,
      realReturn: cautious.realProfit === null ? null : cautious.realProfit / cautious.borrowedBase,
      annualizedReal: cautious.returnOnBorrowed, unchangedRealProfit: unchanged.realProfit, versusCash: null,
      outOfPocket: cautious.outOfPocket, scenarios, pessimisticRealProfit: pessimistic.realProfit, breakEvenMove: be,
      hedgedRealProfit: hedged, volatility: cross ? rel.volatility : 0, trend: cross ? rel.trend : 0,
      risk: base.risk, countryScore: base.countryScore, bankScore: base.bankScore,
      breakdown: {
        invested: cautious.borrowedBase, loanRepayment: cautious.totalLoanRepayment, interestIncome: unchanged.depositIncome, financingCost: cautious.financingCost,
        taxes: cautious.taxes, transactionCosts: cautious.transactionCosts, currencyEffect: cautious.nominalProfit - unchanged.nominalProfit,
        nominalProfit: cautious.nominalProfit, inflationEffect: cautious.inflationEffect, realProfit: cautious.realProfit,
      },
      flows: cautious.flows, mismatch: cautious.mismatch, why: why.filter(Boolean) as string[], wrong: wrong.filter(Boolean) as string[],
      moves,
    };
  };

  type Result = ReturnType<typeof finishOwn> | ReturnType<typeof finishBorrowed>;
  const verdict = (o: Result) => {
    const legsOf = [o.deposit, o.loan].filter(Boolean) as Leg[];
    if (o.realProfit === null) return "Cannot judge: inflation data is missing, so only nominal figures exist.";
    if (o.realProfit <= 0) return "Not worth it on these figures: it loses purchasing power once costs, inflation and currency are counted.";
    if ((o.pessimisticRealProfit ?? 0) < 0) return "Fragile: a bad but ordinary currency year turns this into a loss.";
    if (legsOf.some((l) => l.kind === "Published average")) return "A research lead only: at least one side is an average, not an offer you can accept.";
    return "Worth checking with the providers. Confirm eligibility, tax and terms before acting.";
  };

  /** An opportunity needs terms a provider actually publishes on every side. */
  const actionable = (x: { deposit: Leg; loan?: Leg | null }) => x.deposit.kind !== "Published average" && x.loan?.kind !== "Published average";

  /** Rank within the chosen risk tolerance: cautious real profit, your country first on ties. */
  const rank = <T extends { value: number; deposit: Leg; loan?: Leg | null }>(cases: T[], finish: (x: T) => Result, take: number, onlyProfitable: boolean) => {
    const sorted = [...cases].sort((a, b) => b.value - a.value || ORDER[a.deposit.eligibility.status] - ORDER[b.deposit.eligibility.status]);
    const out: (Result & { verdict: string })[] = [];
    let excludedByRisk = 0;
    const seen = new Map<string, number>();
    for (const x of sorted) {
      if (out.length >= take) break;
      if (onlyProfitable && x.value <= 0) break;
      // At most two rows for the same currency pair, so the list shows alternatives.
      const pair = `${x.loan?.currency ?? ""}>${x.deposit.currency}`;
      if ((seen.get(pair) ?? 0) >= 2) continue;
      const o = finish(x);
      if (o.risk.index > allowed) { excludedByRisk++; continue; }
      seen.set(pair, (seen.get(pair) ?? 0) + 1);
      out.push({ ...o, verdict: verdict(o) });
    }
    return { out, excludedByRisk };
  };

  const split = <T extends { value: number; deposit: Leg; loan?: Leg | null }>(cases: T[], finish: (x: T) => Result, onlyProfitable: boolean) => {
    const offers = rank(cases.filter(actionable), finish, 8, onlyProfitable);
    const leads = rank(cases.filter((x) => !actionable(x)), finish, 8, onlyProfitable);
    return { offers: offers.out, leads: leads.out, excludedByRisk: offers.excludedByRisk + leads.excludedByRisk };
  };

  const own = split(ownCases, finishOwn, false);
  const borrowed = split(leveragedCases, finishBorrowed, true);
  // When no real-offer match survives, show the nearest ones so the answer is explained.
  const misses = borrowed.offers.length
    ? []
    : [...leveragedCases.filter(actionable)].sort((a, b) => b.value - a.value).slice(0, 3).map((x) => {
        const o = finishBorrowed(x);
        return { ...o, verdict: verdict(o) };
      });
  const rated = (list: Leg[]) => [...list].sort((a, b) => (a.comparisonRate ?? a.rate) - (b.comparisonRate ?? b.rate));

  return {
    asOf: today,
    inputs: { ...i, daily: undefined, includeSimulated: undefined },
    inflation: { ...inflation, area: context.base.cpiArea },
    spotDate: i.daily ? [...i.daily.values()][0]?.date ?? null : null,
    coverage: {
      residencyExcluded,
      depositSources: deposits.length,
      depositOffers: deposits.filter((d) => d.kind !== "Published average").length,
      depositCountries: new Set(deposits.map((d) => d.country)).size,
      loanSources: loans.length,
      loanOffers: loans.filter((d) => d.kind === "Bank offer").length,
      loanCountries: new Set(loans.map((d) => d.country)).size,
      offerCountries: [...new Set([...deposits, ...loans].filter((l) => l.kind === "Bank offer").map((l) => l.countryName))],
      totalCountries: countries.length,
      combinationsChecked: ownCases.length + leveragedCases.length,
      profitableBorrowed: leveragedCases.filter((x) => x.value > 0).length,
      offerCombinations: leveragedCases.filter(actionable).length,
      profitableOfferCombinations: leveragedCases.filter((x) => actionable(x) && x.value > 0).length,
    },
    own,
    borrowed,
    misses,
    cheapestLoans: {
      offers: rated(loans.filter((l) => l.kind !== "Published average")).slice(0, 8),
      averages: rated(loans.filter((l) => l.kind === "Published average")).slice(0, 8),
    },
    bestDeposits: {
      offers: rated(deposits.filter((l) => l.kind !== "Published average")).reverse().slice(0, 8),
      averages: rated(deposits.filter((l) => l.kind === "Published average")).reverse().slice(0, 8),
    },
  };
}
export type Scan = Awaited<ReturnType<typeof scanOpportunitiesGlobal>>;
