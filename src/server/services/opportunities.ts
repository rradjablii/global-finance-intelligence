/**
 * Opportunity research. Everything here is an estimate under stated assumptions,
 * never an executable offer or guaranteed arbitrage.
 */
import type { Queryable } from "../db/client.ts";
import { loadMarket } from "./market.ts";
import { countryInputs, listCountryRows } from "./countries.ts";
import { bankSummaries } from "./banks.ts";
import { listProducts, type ProductRow } from "../repos/products.ts";
import { computeScore, COUNTRY_MODEL, CLASS_CONFIDENCE } from "../../core/scoring.ts";
import { amortize, aprToApy, depositReturn, type Compounding } from "../../core/interest.ts";
import { carryTrade, coveredInterestParity, hedgedReturn, theoreticalForward, unhedgedDomesticReturn } from "../../core/fx.ts";

export interface Assumptions {
  baseCurrency: string;
  /** Investor / borrower country of residence. */
  residence: string;
  customerType: "individual" | "business";
  amount: number;
  taxRate: number;
  /** One-way currency conversion cost, fraction. */
  fxCost: number;
  hedge: boolean;
  eligibleOnly: boolean;
  maxMaturityMonths: number;
  fundingMargin: number;
  includeSimulated: boolean;
}

export const DEFAULT_ASSUMPTIONS: Assumptions = {
  baseCurrency: "USD", residence: "USA", customerType: "individual", amount: 50_000, taxRate: 0, fxCost: 0.002, hedge: false,
  eligibleOnly: false, maxMaturityMonths: 24, fundingMargin: 0.01, includeSimulated: true,
};

/** Penalty weights for the risk-penalised return. A research heuristic. */
export const PENALTIES = { fxVolatility: 0.5, bankWeakness: 0.03, countryRisk: 0.02, uninsured: 0.0025, unknownEligibility: 0 };

const DEPOSIT_CATEGORIES = ["savings", "term_deposit", "money_market", "government_bond", "corporate_deposit"];
const LOAN_CATEGORIES = ["personal_loan", "business_loan", "mortgage"];

const pct = (v: number) => `${(v * 100).toFixed(2)}%`;
const hasSim = (...classes: (string | undefined)[]) => classes.includes("simulated");
const lowest = (classes: (string | undefined)[]) => Math.min(...classes.map((c) => CLASS_CONFIDENCE[c ?? "missing"] ?? 0));

async function context(q: Queryable, a: Assumptions) {
  const market = await loadMarket(q, a.includeSimulated);
  const countries = await listCountryRows(q);
  const countryScores = new Map(countries.map((c) => [c.iso3, computeScore(COUNTRY_MODEL, countryInputs(market, c))]));
  const banks = new Map((await bankSummaries(q, a.includeSimulated)).map((b) => [b.id, b]));
  const products = (await listProducts(q, { includeSimulated: a.includeSimulated, limit: 5000 })).items;
  return { market, countries, countryScores, banks, products };
}
type Context = Awaited<ReturnType<typeof context>>;

function eligibilityOf(p: ProductRow, a: Assumptions): "eligible" | "not_eligible" | "unknown" {
  const residency = p.country_iso3 === a.residence ? "resident" : "non_resident";
  const row = p.eligibility.find((e) => e.residency === residency && e.customerType === a.customerType);
  return (row?.status as any) ?? "unknown";
}

/** Forward implied by policy rates; theoretical, not a dealable quote. */
function impliedForward(ctx: Context, a: Assumptions, ccy: string, spot: number, years: number) {
  const rd = ctx.market.latestRate(a.baseCurrency, "policy");
  const rf = ctx.market.latestRate(ccy, "policy");
  return rd && rf ? { value: theoreticalForward(spot, rd.value, rf.value, years), dataClasses: [rd.dataClass, rf.dataClass] } : null;
}

export interface Excluded { productId: string; name: string; reason: string }

function deposits(ctx: Context, a: Assumptions) {
  const out: any[] = [];
  const excluded: Excluded[] = [];
  for (const p of ctx.products) {
    if (!DEPOSIT_CATEGORIES.includes(p.category)) continue;
    const skip = (reason: string) => excluded.push({ productId: p.id, name: `${p.issuer_name} · ${p.name}`, reason });
    if (p.category === "corporate_deposit" && a.customerType !== "business") { skip("Business customers only"); continue; }
    if (p.interest_rate === null) { skip("Interest rate missing"); continue; }
    if ((p.maturity_months ?? 0) > a.maxMaturityMonths) { skip("Maturity exceeds your limit"); continue; }
    const eligibility = eligibilityOf(p, a);
    if (eligibility === "not_eligible") { skip("Not eligible for your residency / customer type"); continue; }
    if (a.eligibleOnly && eligibility !== "eligible") { skip("Eligibility not verified"); continue; }

    const foreign = p.currency_code !== a.baseCurrency;
    const spot = ctx.market.spot(a.baseCurrency, p.currency_code);
    const fx = ctx.market.fxStats(a.baseCurrency, p.currency_code);
    if (!spot || !fx) { skip("No exchange-rate history for this currency"); continue; }
    const localAmount = a.amount / spot.value;
    if (p.min_amount !== null && localAmount < p.min_amount) { skip(`Amount below minimum of ${p.min_amount} ${p.currency_code}`); continue; }
    const principal = p.max_amount !== null ? Math.min(localAmount, p.max_amount) : localAmount;
    // Promotional rates are only assumed for the promotional window.
    const months = p.maturity_months ?? 12;
    const years = months / 12;
    const compounding = (p.rate_basis === "APY" ? "annual" : p.compounding) as Compounding;
    const r = depositReturn({
      principal, annualRate: p.interest_rate, months, compounding, taxRate: a.taxRate,
      fees: (p.upfront_fee ?? 0) + (p.annual_fee ?? 0) * years,
    });

    let periodReturn = r.periodReturn;
    let hedgeNote: string | null = null;
    const classes: (string | undefined)[] = [p.data_class];
    if (foreign) {
      periodReturn = (1 + periodReturn) * (1 - a.fxCost) ** 2 - 1;
      classes.push(fx.dataClass);
      if (a.hedge) {
        const f = impliedForward(ctx, a, p.currency_code, spot.value, years);
        if (!f) { skip("Cannot estimate hedge: policy rate missing"); continue; }
        periodReturn = hedgedReturn(periodReturn, spot.value, f.value);
        classes.push(...f.dataClasses);
        hedgeNote = "Hedged with a theoretical forward from policy rates (not a dealable quote)";
      }
    }
    const netReturn = Math.pow(1 + periodReturn, 1 / years) - 1;

    const bank = p.bank_id ? ctx.banks.get(p.bank_id) : null;
    const bankScore = bank?.score.score ?? null;
    const country = ctx.countryScores.get(p.country_iso3);
    const countryScore = country?.score ?? null;
    if (bank?.score.containsSimulated || country?.containsSimulated) classes.push("simulated");
    const fxExposed = foreign && !a.hedge;
    const complete = countryScore !== null && (!p.bank_id || bankScore !== null);
    const penalties = complete
      ? {
          currency: fxExposed ? PENALTIES.fxVolatility * fx.volatility : 0,
          bank: p.bank_id ? (PENALTIES.bankWeakness * (100 - bankScore!)) / 100 : 0,
          country: (PENALTIES.countryRisk * (100 - countryScore!)) / 100,
          protection: p.deposit_insured === "yes" || p.category === "government_bond" ? 0 : PENALTIES.uninsured,
        }
      : null;
    const riskPenalty = penalties ? Object.values(penalties).reduce((x, y) => x + y, 0) : null;

    const warnings = [
      eligibility === "unknown" && "Eligibility not verified",
      p.is_promotional && "Promotional rate; may revert after the offer window",
      p.rate_type === "floating" && "Floating rate can change at any time",
      p.deposit_insured !== "yes" && p.category !== "government_bond" && `Deposit protection: ${p.deposit_insured.replace("_", " ")}`,
      p.max_amount !== null && localAmount > p.max_amount && `Only ${p.max_amount} ${p.currency_code} earns this rate`,
      fxExposed && "Unhedged currency exposure; exchange moves can exceed the interest earned",
      a.taxRate === 0 && "No tax rate supplied: returns are pre-tax",
      !complete && "Risk cannot be assessed: insufficient bank or country data",
    ].filter(Boolean) as string[];

    out.push({
      id: `deposit:${p.id}`, kind: "deposit", title: `${p.issuer_name} · ${p.name}`, productId: p.id, bankId: p.bank_id,
      country: p.country_iso3, countryName: p.country_name, currency: p.currency_code, category: p.category, months,
      rateType: p.rate_type ?? "fixed", headlineRate: p.interest_rate, apy: aprToApy(p.interest_rate, compounding), netReturn,
      riskPenalty, penalties, riskAdjusted: riskPenalty === null ? null : netReturn - riskPenalty, bankScore, countryScore,
      fxVolatility: foreign ? fx.volatility : 0, fxExposed, depositInsured: p.deposit_insured, eligibility,
      promotional: p.is_promotional, confidence: lowest(classes), containsSimulated: hasSim(...classes), warnings,
      why: [
        `Headline ${pct(p.interest_rate)} ${p.rate_basis} over ${months} months gives ${pct(netReturn)} a year after fees${a.taxRate ? ", tax" : ""}${foreign ? " and conversion costs" : ""}, in ${a.baseCurrency} terms${fxExposed ? " assuming an unchanged exchange rate" : ""}.`,
        hedgeNote,
        penalties
          ? `Risk penalty ${pct(riskPenalty!)} = currency ${pct(penalties.currency)} + bank ${pct(penalties.bank)} + country ${pct(penalties.country)} + protection ${pct(penalties.protection)}.`
          : null,
        `Bank stability ${bankScore ?? (p.bank_id ? "not scorable" : "n/a (sovereign issuer)")}; country score ${countryScore ?? "not scorable"}.`,
      ].filter(Boolean),
    });
  }
  return { items: out, excluded };
}

function borrowing(ctx: Context, a: Assumptions) {
  const out: any[] = [];
  const excluded: Excluded[] = [];
  for (const p of ctx.products) {
    if (!LOAN_CATEGORIES.includes(p.category)) continue;
    const skip = (reason: string) => excluded.push({ productId: p.id, name: `${p.issuer_name} · ${p.name}`, reason });
    if (p.interest_rate === null) { skip("Rate missing"); continue; }
    if ((p.category === "business_loan") !== (a.customerType === "business")) { skip("Different customer type"); continue; }
    const eligibility = eligibilityOf(p, a);
    if (eligibility === "not_eligible") { skip("Not eligible"); continue; }
    if (a.eligibleOnly && eligibility !== "eligible") { skip("Eligibility not verified"); continue; }
    const foreign = p.currency_code !== a.baseCurrency;
    const spot = ctx.market.spot(a.baseCurrency, p.currency_code);
    const fx = ctx.market.fxStats(a.baseCurrency, p.currency_code);
    if (!spot || !fx) { skip("No exchange-rate history for this currency"); continue; }
    const principal = Math.max(p.min_amount ?? 0, Math.min(a.amount / spot.value, p.max_amount ?? Infinity));
    // Without a published term only the rate's effective annual equivalent can be stated.
    const loan = p.maturity_months ? amortize({ principal, annualRate: p.interest_rate, months: p.maturity_months, upfrontFees: p.upfront_fee ?? 0 }) : null;
    const base = loan ? loan.effectiveAnnualCost : aprToApy(p.interest_rate, "monthly");
    if (base === null) { skip("Effective cost cannot be computed"); continue; }
    let cost = base;
    const classes: (string | undefined)[] = [p.data_class];
    if (foreign) {
      classes.push(fx.dataClass);
      cost += a.fxCost / ((p.maturity_months ?? 12) / 12);
      if (a.hedge) {
        const f = impliedForward(ctx, a, p.currency_code, spot.value, 1);
        if (!f) { skip("Cannot estimate hedge: policy rate missing"); continue; }
        cost = hedgedReturn(cost, spot.value, f.value);
        classes.push(...f.dataClasses);
      }
    }
    const fxExposed = foreign && !a.hedge;
    const riskAdjustedCost = cost + (fxExposed ? PENALTIES.fxVolatility * fx.volatility : 0);
    out.push({
      id: `borrow:${p.id}`, kind: "borrow", title: `${p.issuer_name} · ${p.name}`, productId: p.id, country: p.country_iso3,
      countryName: p.country_name, currency: p.currency_code, category: p.category, months: p.maturity_months, rateType: p.rate_type,
      headlineRate: p.interest_rate, effectiveCost: cost, riskAdjustedCost, eligibility, fxExposed, fxVolatility: foreign ? fx.volatility : 0,
      monthlyPayment: loan?.monthlyPayment ?? null, confidence: lowest(classes), containsSimulated: hasSim(...classes),
      warnings: [
        eligibility === "unknown" && "Eligibility not verified",
        "Credit approval, collateral and permitted use of funds are not modelled",
        !loan && "Loan term and fees are not published: cost reflects the advertised rate only",
        fxExposed && "Debt in a foreign currency can grow in your base currency",
        p.rate_type === "floating" && "Floating rate",
      ].filter(Boolean),
      why: [
        `Headline ${pct(p.interest_rate)}; effective annual cost${loan ? " including fees" : ""}${foreign ? " and conversion" : ""} is ${pct(cost)}${loan ? ` over ${p.maturity_months} months` : ""}.`,
        p.repayment_terms ?? "Repayment terms not stated.",
        fxExposed ? `Adding half of ${pct(fx.volatility)} FX volatility gives a risk-adjusted cost of ${pct(riskAdjustedCost)}.` : "No currency penalty applied.",
      ],
    });
  }
  return { items: out.sort((x, y) => x.riskAdjustedCost - y.riskAdjustedCost), excluded };
}

function spreads(deps: any[], loans: any[]) {
  // Home loans are tied to a property purchase and cannot fund a deposit.
  const cheap = loans.filter((l) => l.category !== "mortgage").slice(0, 15);
  const rich = [...deps].sort((x, y) => y.netReturn - x.netReturn).slice(0, 15);
  const out: any[] = [];
  for (const l of cheap)
    for (const d of rich) {
      const spread = d.netReturn - l.effectiveCost;
      if (spread <= 0) continue;
      out.push({
        id: `spread:${l.productId}:${d.productId}`, kind: "spread", title: `Borrow ${l.currency} ${l.title} → deposit ${d.currency} ${d.title}`,
        borrow: l.title, deposit: d.title, spread, depositReturn: d.netReturn, borrowCost: l.effectiveCost,
        containsSimulated: l.containsSimulated || d.containsSimulated, confidence: Math.min(l.confidence, d.confidence),
        warnings: [
          "Theoretical spread, not guaranteed profit",
          l.months && l.months !== d.months && `Maturity mismatch: loan ${l.months}M vs deposit ${d.months}M`,
          (l.fxExposed || d.fxExposed) && "Unhedged currency risk",
          l.category !== "business_loan" && "Consumer loan terms commonly restrict using proceeds for investment",
          (l.eligibility === "unknown" || d.eligibility === "unknown") && "Eligibility not verified",
          "Capital controls, transfer limits and early-withdrawal terms must be checked",
        ].filter(Boolean),
        why: [`Net deposit return ${pct(d.netReturn)} minus effective borrowing cost ${pct(l.effectiveCost)} = ${pct(spread)} a year.`],
      });
    }
  return out.sort((x, y) => y.spread - x.spread).slice(0, 25);
}

function carries(ctx: Context, a: Assumptions) {
  const fundRate = ctx.market.latestRate(a.baseCurrency, "policy");
  if (!fundRate) return [];
  const out: any[] = [];
  for (const ccy of new Set(ctx.countries.map((c) => c.currency_code))) {
    if (ccy === a.baseCurrency) continue;
    const inv = ctx.market.latestRate(ccy, "policy");
    const spot = ctx.market.spot(a.baseCurrency, ccy);
    const fx = ctx.market.fxStats(a.baseCurrency, ccy);
    if (!inv || !spot || !fx) continue;
    const borrowingRate = fundRate.value + a.fundingMargin;
    const input = { investmentRate: inv.value, borrowingRate, years: 1, spot: spot.value, endSpot: spot.value, otherCosts: 2 * a.fxCost, taxRate: a.taxRate };
    const base = carryTrade(input);
    if (base.netReturn <= 0) continue;
    const stress = (move: number) => carryTrade({ ...input, endSpot: spot.value * (1 + move) }).netReturn;
    const classes = [inv.dataClass, fundRate.dataClass, fx.dataClass];
    // A steady depreciation barely shows in volatility, so repeat the recent
    // trend when it is adverse. A favourable trend is not credited.
    const trendAdjusted = carryTrade({ ...input, endSpot: spot.value * (1 + Math.min(0, fx.trend)) }).netReturn;
    const carryToRisk = fx.volatility > 0 ? trendAdjusted / fx.volatility : null;
    out.push({
      id: `carry:${a.baseCurrency}:${ccy}`, kind: "carry", title: `Fund in ${a.baseCurrency}, invest in ${ccy}`, currency: ccy,
      interestDifferential: base.interestDifferential, netReturn: base.netReturn, fxTrend: fx.trend, trendAdjusted, volatility: fx.volatility, maxDrawdown: fx.maxDrawdown,
      worst12m: fx.worst12m, breakEvenSpot: base.breakEvenSpot, breakEvenMove: base.breakEvenMove, spot: spot.value,
      quotation: `${a.baseCurrency} per 1 ${ccy}`, carryToRisk,
      stress: { down5: stress(-0.05), down10: stress(-0.1), down20: stress(-0.2), worstHistorical: unhedgedDomesticReturn(inv.value, 1, 1 + fx.worst12m) - borrowingRate - 2 * a.fxCost },
      confidence: lowest(classes), containsSimulated: hasSim(...classes),
      warnings: [
        "Unhedged: a currency fall can exceed the entire carry",
        "Policy rates are proxies; achievable deposit and funding rates differ",
        trendAdjusted <= 0 && "Repeating the recent exchange-rate trend would turn this into a loss",
      ].filter(Boolean),
      why: [
        `Earn ${pct(inv.value)} in ${ccy}, fund at ${pct(borrowingRate)} in ${a.baseCurrency} (policy + ${pct(a.fundingMargin)} margin).`,
        `A move of ${pct(base.breakEvenMove)} in ${ccy} erases the gain; annualised volatility is ${pct(fx.volatility)}.`,
        `${ccy} changed ${pct(fx.trend)} a year over the last 36 months; if an adverse trend repeats, the net return is ${pct(trendAdjusted)}.`,
      ],
    });
  }
  return out.sort((x, y) => (y.carryToRisk ?? -Infinity) - (x.carryToRisk ?? -Infinity));
}

async function cip(q: Queryable, ctx: Context, a: Assumptions) {
  const quotes = await q.query<any>(
    `SELECT DISTINCT ON (base_currency, quote_currency, tenor_months) * FROM forward_rates WHERE ($1 OR data_class <> 'simulated')
     ORDER BY base_currency, quote_currency, tenor_months, (data_class = 'simulated'), quote_date DESC`,
    [a.includeSimulated],
  );
  const out: any[] = [];
  const HALF_SPREAD = 0.0015;
  for (const f of quotes) {
    // Money-market rates must match the forward tenor; only 3M rates are held.
    if (f.tenor_months !== 3) continue;
    const rd = ctx.market.latestRate(f.quote_currency, "interbank_3m");
    const rf = ctx.market.latestRate(f.base_currency, "interbank_3m");
    if (!rd || !rf) continue;
    const r = coveredInterestParity({
      spotBid: f.spot_bid, spotAsk: f.spot_ask, forwardBid: f.forward_bid, forwardAsk: f.forward_ask,
      domesticDepositRate: rd.value - HALF_SPREAD, domesticBorrowRate: rd.value + HALF_SPREAD,
      foreignDepositRate: rf.value - HALF_SPREAD, foreignBorrowRate: rf.value + HALF_SPREAD, years: 0.25, transactionCost: 0.0002,
    });
    const best = Math.max(r.returnBorrowDomestic, r.returnBorrowForeign);
    const classes = [f.data_class, rd.dataClass, rf.dataClass];
    out.push({
      id: `cip:${f.base_currency}:${f.quote_currency}`, kind: "cip", title: `${f.base_currency}/${f.quote_currency} 3-month parity`,
      currency: f.base_currency, quoteDate: f.quote_date, ...r, annualizedReturn: best * 4, hasDeviation: r.direction !== "none",
      confidence: lowest(classes), containsSimulated: hasSim(...classes),
      warnings: ["Theoretical parity calculation — NOT an executable arbitrage opportunity", "Ignores collateral, credit lines, counterparty risk and market access", "3M money-market bid/ask assumed at ±15bp around mid"],
      why: [
        r.direction === "none"
          ? "Quoted forward is consistent with parity once spreads and costs are included."
          : `Deviation after spreads and costs of ${pct(best)} over 3 months (${r.direction.replace("-", " ")}). Quoted forward mid ${r.quotedForwardMid.toFixed(5)} vs parity ${r.parityForward.toFixed(5)}.`,
      ],
    });
  }
  return out.sort((x, y) => y.annualizedReturn - x.annualizedReturn);
}

export async function scanOpportunities(q: Queryable, a: Assumptions) {
  const ctx = await context(q, a);
  const dep = deposits(ctx, a);
  const loans = borrowing(ctx, a);
  const scored = dep.items.filter((d) => d.riskAdjusted !== null);
  const top = (list: any[], by: (x: any) => number) => [...list].sort((x, y) => by(y) - by(x)).slice(0, 25);
  const carry = carries(ctx, a);
  const parity = await cip(q, ctx, a);
  return {
    assumptions: a,
    penalties: PENALTIES,
    disclaimer: "Research estimates under stated assumptions. Not investment advice, not offers, not guaranteed returns.",
    containsSimulated: [...dep.items, ...loans.items, ...carry, ...parity].some((x) => x.containsSimulated),
    rankings: {
      highestReturn: top(dep.items, (d) => d.netReturn),
      lowestRisk: top(scored, (d) => -d.riskPenalty),
      riskAdjusted: top(scored, (d) => d.riskAdjusted),
      deposits: top(
        scored.filter((d) => d.depositInsured === "yes" && !d.promotional && (d.bankScore ?? 0) >= 50),
        (d) => d.riskAdjusted,
      ),
      borrowing: loans.items.slice(0, 25),
      spreads: spreads(dep.items, loans.items),
      carry: carry.slice(0, 25),
      cip: parity.filter((p) => p.hasDeviation),
    },
    cipChecked: parity,
    excluded: [...dep.excluded, ...loans.excluded],
  };
}
