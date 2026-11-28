/** Reference values below are derived by hand or from closed-form identities. */
import { describe, expect, it } from "vitest";
import { amortize, aprToApy, apyToApr, depositReturn, growthFactor, interestSpread, yearFraction } from "../src/core/interest.ts";
import { carryPair, carryTrade, coveredInterestParity, hedgedReturn, inBaseTerms, theoreticalForward, unhedgedDomesticReturn } from "../src/core/fx.ts";
import * as s from "../src/core/stats.ts";
import { MAX_STEPS_TOTAL, simulateCarry } from "../src/core/montecarlo.ts";
import { computeRatios, type Statement } from "../src/core/ratios.ts";
import { BANK_MODEL, computeScore, COUNTRY_MODEL, coverageTier, type ScoreModel } from "../src/core/scoring.ts";
import { applyShock, SCENARIOS } from "../src/core/stress.ts";
import { backtestCarry, knownAt, type Dated } from "../src/core/backtest.ts";

describe("interest", () => {
  it("compounds at each frequency", () => {
    expect(growthFactor(0.05, 2, "annual")).toBeCloseTo(1.1025, 12);
    expect(growthFactor(0.12, 1, "monthly")).toBeCloseTo(1.126825030131969, 12);
    expect(growthFactor(0.08, 1, "quarterly")).toBeCloseTo(1.08243216, 12);
    expect(growthFactor(0.05, 1, "continuous")).toBeCloseTo(1.0512710963760241, 12);
    expect(growthFactor(0.05, 0.5, "simple")).toBeCloseTo(1.025, 12);
  });
  it("converts APR and APY both ways", () => {
    expect(aprToApy(0.12, "monthly")).toBeCloseTo(0.1268250301, 9);
    for (const c of ["annual", "semiannual", "quarterly", "monthly", "daily", "continuous", "simple"] as const)
      expect(apyToApr(aprToApy(0.0735, c), c)).toBeCloseTo(0.0735, 8);
  });
  it("handles zero and negative rates and different maturities", () => {
    expect(depositReturn({ principal: 10000, annualRate: 0, months: 12, compounding: "annual" }).netInterest).toBe(0);
    const negative = depositReturn({ principal: 10000, annualRate: -0.005, months: 12, compounding: "annual", taxRate: 0.3 });
    expect(negative.netInterest).toBe(-50);
    expect(negative.tax).toBe(0);
    expect(depositReturn({ principal: 10000, annualRate: 0.04, months: 6, compounding: "simple" }).grossInterest).toBe(200);
    expect(depositReturn({ principal: 10000, annualRate: 0.05, months: 24, compounding: "annual" }).maturityValue).toBe(11025);
  });
  it("applies tax, fees and inflation", () => {
    const r = depositReturn({ principal: 10000, annualRate: 0.05, months: 12, compounding: "annual", taxRate: 0.2, fees: 25, inflation: 0.02 });
    expect([r.grossInterest, r.tax, r.netInterest]).toEqual([500, 100, 375]);
    expect(r.realAnnualReturn).toBeCloseTo(1.0375 / 1.02 - 1, 9);
  });
  it("shows a loss when costs are high", () => {
    expect(depositReturn({ principal: 1000, annualRate: 0.03, months: 12, compounding: "annual", fees: 100 }).netInterest).toBe(-70);
  });
  it("amortizes a loan to the cent", () => {
    // 100,000 at 6% over 60 months: standard annuity payment 1,933.28.
    const l = amortize({ principal: 100000, annualRate: 0.06, months: 60 });
    expect(l.monthlyPayment).toBe(1933.28);
    expect(l.schedule[0]).toMatchObject({ interest: 500, principal: 1433.28, balance: 98566.72 });
    expect(l.schedule.at(-1)!.balance).toBe(0);
    expect(l.schedule.reduce((a, x) => a + x.principal, 0)).toBeCloseTo(100000, 6);
    expect(l.effectiveAnnualCost).toBeCloseTo(Math.pow(1.005, 12) - 1, 5);
  });
  it("amortizes at zero interest and raises effective cost with fees", () => {
    const z = amortize({ principal: 1200, annualRate: 0, months: 12 });
    expect([z.monthlyPayment, z.totalInterest]).toEqual([100, 0]);
    expect(amortize({ principal: 1200, annualRate: 0, months: 12, upfrontFees: 60 }).effectiveAnnualCost!).toBeGreaterThan(0.09);
  });
  it("computes a spread with costs and tax", () => {
    const r = interestSpread({ principal: 100000, depositRate: 0.05, borrowRate: 0.03, years: 1, otherCosts: 500, taxRate: 0.2 });
    expect([r.grossProfit, r.tax, r.netProfit]).toEqual([2000, 1000, 500]);
    const atBreakEven = interestSpread({ principal: 100000, depositRate: r.breakEvenDepositRate, borrowRate: 0.03, years: 1, otherCosts: 500, taxRate: 0.2 });
    expect(atBreakEven.netProfit).toBeCloseTo(0, 1);
  });
  it("applies day-count conventions", () => {
    const d = (x: string) => new Date(`${x}T00:00:00Z`);
    expect(yearFraction(d("2025-01-01"), d("2025-07-01"), "ACT/360")).toBeCloseTo(181 / 360, 12);
    expect(yearFraction(d("2025-01-01"), d("2026-01-01"), "ACT/365")).toBe(1);
    expect(yearFraction(d("2025-01-31"), d("2025-02-28"), "30/360")).toBeCloseTo(28 / 360, 12);
  });
  it("rejects invalid input", () => {
    expect(() => depositReturn({ principal: -1, annualRate: 0.01, months: 1, compounding: "annual" })).toThrow(RangeError);
    expect(() => depositReturn({ principal: 1, annualRate: NaN, months: 1, compounding: "annual" })).toThrow(RangeError);
    expect(() => amortize({ principal: 1, annualRate: 0.01, months: 1.5 })).toThrow(RangeError);
  });
});

describe("fx, carry and parity", () => {
  it("combines asset return with currency moves (S = domestic per foreign)", () => {
    expect(unhedgedDomesticReturn(0.05, 1.1, 0.99)).toBeCloseTo(-0.055, 10); // foreign currency -10%
    expect(unhedgedDomesticReturn(0.05, 1.0, 1.1)).toBeCloseTo(0.155, 10); // +10%
  });
  it("finds a break-even spot that zeroes the net carry", () => {
    const input = { investmentRate: 0.08, borrowingRate: 0.03, years: 1, spot: 2, endSpot: 2 };
    const r = carryTrade(input);
    expect(r.netReturn).toBeCloseTo(0.05, 10);
    expect(r.breakEvenSpot).toBeCloseTo((2 * 1.03) / 1.08, 10);
    expect(carryTrade({ ...input, endSpot: r.breakEvenSpot }).netReturn).toBeCloseTo(0, 8);
    expect(carryTrade({ ...input, otherCosts: 0.2 }).netReturn).toBeLessThan(0);
    expect(carryTrade({ ...input, endSpot: 1 }).netReturn).toBeLessThan(-0.45);
  });
  it("prices the parity forward", () => {
    expect(theoreticalForward(1.1, 0.05, 0.03, 1)).toBeCloseTo((1.1 * 1.05) / 1.03, 10);
    expect(theoreticalForward(1.1, 0.02, 0.02, 0.5)).toBeCloseTo(1.1, 10);
    expect(hedgedReturn(0.03, 1.1, theoreticalForward(1.1, 0.05, 0.03, 1))).toBeCloseTo(0.05, 8);
  });
  const quotes = { spotBid: 1.1, spotAsk: 1.1, domesticDepositRate: 0.05, domesticBorrowRate: 0.05, foreignDepositRate: 0.03, foreignBorrowRate: 0.03, years: 1 };
  it("finds no deviation at parity", () => {
    const f = theoreticalForward(1.1, 0.05, 0.03, 1);
    const r = coveredInterestParity({ ...quotes, forwardBid: f, forwardAsk: f });
    expect(r.returnBorrowDomestic).toBeCloseTo(0, 8);
    expect(r.returnBorrowForeign).toBeCloseTo(0, 8);
  });
  it("detects direction, and bid/ask plus costs remove it", () => {
    const high = coveredInterestParity({ ...quotes, forwardBid: 1.14, forwardAsk: 1.14 });
    expect(high.direction).toBe("borrow-domestic");
    expect(high.returnBorrowDomestic).toBeCloseTo((1.03 * 1.14) / 1.1 - 1.05, 8);
    expect(coveredInterestParity({ ...quotes, forwardBid: 1.09, forwardAsk: 1.09 }).direction).toBe("borrow-foreign");
    expect(coveredInterestParity({ ...quotes, forwardBid: 1.14, forwardAsk: 1.14, transactionCost: 0.05 }).direction).toBe("none");
  });
  it("rejects crossed quotes", () => {
    expect(() => coveredInterestParity({ ...quotes, forwardBid: 2, forwardAsk: 1 })).toThrow(RangeError);
  });
});

describe("base-currency terms", () => {
  it("restates a rate after the currency moves", () => {
    expect(inBaseTerms(0.1, -0.2)).toBeCloseTo(-0.12, 10);
    expect(inBaseTerms(0.05, 0)).toBe(0.05);
  });
  it("nets a deposit against a loan in another currency", () => {
    expect(carryPair(0.08, 0.03, 0, 0)).toMatchObject({ net: 0.05, relativeMove: 0 });
    // Both currencies fall equally against the base: the cross is unchanged.
    expect(carryPair(0.08, 0.03, -0.1, -0.1).net).toBeCloseTo(0.05, 10);
    expect(carryPair(0.08, 0.03, -0.1, 0).net).toBeCloseTo(1.08 * 0.9 - 1 - 0.03, 10);
  });
});

describe("statistics", () => {
  it("matches reference values", () => {
    expect(s.stdev([2, 4, 4, 4, 5, 5, 7, 9])).toBeCloseTo(Math.sqrt(32 / 7), 12);
    expect(s.maxDrawdown([100, 120, 90, 110, 80])).toBeCloseTo(1 - 80 / 120, 12);
    const r = Array.from({ length: 20 }, (_, i) => (i - 10) / 100);
    expect(s.valueAtRisk(r)).toBeCloseTo(0.0905, 10);
    expect(s.expectedShortfall(r)).toBeCloseTo(0.1, 10);
    const x = [1, 2, 3, 4];
    const fit = s.linearRegression(x, x.map((v) => 2 * v + 1))!;
    expect([fit.alpha, fit.beta, fit.rSquared].map((v) => +v.toFixed(10))).toEqual([1, 2, 1]);
    expect(s.correlation(x, [4, 3, 2, 1])).toBeCloseTo(-1, 12);
    // mean 0.02, sample sd 0.01, monthly -> 2 * sqrt(12)
    expect(s.sharpe([0.01, 0.02, 0.03], 0, 12)).toBeCloseTo(2 * Math.sqrt(12), 10);
    // downside deviation sqrt(0.01^2/4) = 0.005, mean 0.005
    expect(s.sortino([0.01, -0.01, 0.02, 0], 0, 1)).toBeCloseTo(1, 10);
  });
  it("returns null on insufficient or degenerate data", () => {
    expect(s.stdev([1])).toBeNull();
    expect(s.valueAtRisk([0.1, 0.2])).toBeNull();
    expect(s.sharpe([0.01, 0.01, 0.01], 0, 12)).toBeNull();
    expect(s.sortino([0.01, 0.02], 0, 12)).toBeNull();
    expect(s.correlation([1, 1, 1], [1, 2, 3])).toBeNull();
  });
  it("runs reproducible, bounded Monte Carlo with extreme volatility", () => {
    const base = { investmentRate: 0.06, borrowingRate: 0.03, years: 1, fxDrift: 0, fxVolatility: 0.1, paths: 5000, seed: 7 };
    expect(simulateCarry(base)).toEqual(simulateCarry(base));
    expect(simulateCarry({ ...base, fxVolatility: 0 }).p5).toBeCloseTo(0.03, 10);
    const wild = simulateCarry({ ...base, fxVolatility: 1.5 });
    expect(Number.isFinite(wild.mean)).toBe(true);
    expect(wild.valueAtRisk95).toBeGreaterThan(0.7);
    expect(wild.expectedShortfall95).toBeGreaterThanOrEqual(wild.valueAtRisk95);
    expect(() => simulateCarry({ ...base, paths: MAX_STEPS_TOTAL })).toThrow(RangeError);
  });
});

const statement = (over: Partial<Statement> = {}): Statement => ({
  fiscalYear: 2025, totalAssets: 1000, totalLiabilities: 900, totalEquity: 100, totalDeposits: 600, totalLoans: 480, netInterestIncome: 27,
  netProfit: 11, operatingIncome: 40, operatingExpenses: 22, cashAndEquivalents: 90, riskWeightedAssets: 500, cet1Capital: 70, tier1Capital: 80,
  totalCapital: 90, nonPerformingLoans: 12, loanLossReserves: 9, loanLossProvisions: 2.4, interestEarningAssets: 900, hqla: 150,
  netCashOutflows30d: 100, availableStableFunding: 660, requiredStableFunding: 600, leverageExposure: 1100, top20Deposits: 60, ...over,
});

describe("bank ratios", () => {
  it("computes from statements using average balances", () => {
    const r = computeRatios(statement(), statement({ fiscalYear: 2024, totalAssets: 900, totalEquity: 120 }));
    expect(r.cet1).toBeCloseTo(0.14, 12);
    expect(r.npl).toBeCloseTo(0.025, 12);
    expect(r.coverage).toBeCloseTo(0.75, 12);
    expect(r.roa).toBeCloseTo(11 / 950, 12);
    expect(r.roe).toBeCloseTo(0.1, 12);
    expect(r.loanToDeposit).toBeCloseTo(0.8, 12);
    expect(r.costToIncome).toBeCloseTo(0.55, 12);
    expect(r.lcr).toBeCloseTo(1.5, 12);
  });
  it("leaves ratios empty when inputs are missing", () => {
    const r = computeRatios(statement({ hqla: null, riskWeightedAssets: 0 }));
    expect([r.lcr, r.cet1, r.roa, r.roe]).toEqual([null, null, null, null]);
    expect(computeRatios(statement(), statement({ fiscalYear: 2022 })).roa).toBeNull();
  });
});

describe("scores", () => {
  const all = (model: ScoreModel, pick: "best" | "worst", dataClass = "verified_official") =>
    Object.fromEntries(model.components.flatMap((c) => c.metrics.map((m) => [m.key, { value: m[pick], dataClass }])));

  it.each([BANK_MODEL, COUNTRY_MODEL])("$name spans 0 to 100 with the specified weights", (model) => {
    expect(model.components.reduce((a, c) => a + c.weight, 0)).toBe(100);
    // A metric shared by two components must use identical bounds.
    expect(computeScore(model, all(model, "best")).score).toBe(100);
    expect(computeScore(model, all(model, "worst")).score).toBe(0);
    expect(computeScore(model, all(model, "best")).confidence).toBeCloseTo(1, 10);
  });
  it("refuses to score insufficient data", () => {
    const r = computeScore(BANK_MODEL, { cet1: { value: 0.15, dataClass: "verified_official" } });
    expect(r.score).toBeNull();
    expect(r.confidenceLabel).toBe("insufficient");
    expect(r.missing).toContain("NPL ratio");
  });
  it("weights components and reports simulated inputs and custom weights", () => {
    const inputs = all(BANK_MODEL, "worst", "simulated");
    inputs.cet1.value = 0.18;
    inputs.leverage.value = 0.08;
    const r = computeScore(BANK_MODEL, inputs);
    expect(r.score).toBe(25);
    expect(r.containsSimulated).toBe(true);
    expect(r.confidence).toBeCloseTo(0.3, 10);
    const custom = computeScore(BANK_MODEL, inputs, { capital: 100, asset: 0, liquidity: 0, profit: 0, funding: 0, external: 0 });
    expect([custom.score, custom.customWeights]).toEqual([100, true]);
    expect(() => computeScore(BANK_MODEL, inputs, { capital: -1 })).toThrow(RangeError);
  });
  it("tiers on real coverage only", () => {
    expect([13, 10, 6, 0].map((n) => coverageTier(n, 13))).toEqual(["A", "B", "C", "D"]);
  });
});

describe("stress", () => {
  const position = { netReturn: 0.05, rateType: "fixed" as const, years: 1, fxExposed: true, inflation: 0.02, bankScore: 70, countryScore: 80 };
  const shock = (id: string) => SCENARIOS.find((x) => x.id === id)!.shock;
  it("applies currency, rate and score shocks", () => {
    expect(applyShock(position, shock("fx_down_10")).stressedReturn).toBeCloseTo(1.05 * 0.9 - 1, 12);
    expect(applyShock({ ...position, fxExposed: false }, shock("fx_down_10")).change).toBeCloseTo(0, 12);
    expect(applyShock(position, shock("rates_up")).change).toBeCloseTo(0, 12);
    expect(applyShock({ ...position, rateType: "floating" }, shock("rates_up")).change).toBeCloseTo(0.01, 12);
    expect(applyShock(position, shock("inflation_up_3")).realReturn).toBeCloseTo(0, 12);
    expect(applyShock({ ...position, bankScore: null }, shock("twin_crisis"))).toMatchObject({ bankScore: null, countryScore: 60 });
  });
});

describe("point-in-time backtest", () => {
  const series: Dated[] = [
    { date: "2024-01-31", publishedAt: "2024-02-15", value: 0.02 },
    { date: "2024-01-31", publishedAt: "2024-06-01", value: 0.09 }, // later revision
    { date: "2024-02-29", publishedAt: "2024-03-15", value: 0.03 },
  ];
  it("sees only what was published by the decision date", () => {
    expect(knownAt(series, "2024-02-01")).toBeNull();
    expect(knownAt(series, "2024-02-29")!.value).toBe(0.02);
    expect(knownAt(series.slice(0, 2), "2024-05-31")!.value).toBe(0.02);
    expect(knownAt(series.slice(0, 2), "2024-06-30")!.value).toBe(0.09);
  });
  it("is unchanged by information from the future", () => {
    const dates = ["2024-01-31", "2024-02-29", "2024-03-31", "2024-04-30", "2024-05-31"];
    const input = {
      spot: dates.map((date, i) => ({ date, value: 1 + i * 0.01 })),
      domesticRate: [{ date: "2023-12-31", publishedAt: "2024-01-01", value: 0.01 }],
      foreignRate: series.filter((x) => x.publishedAt < "2024-04-01"),
      threshold: 0.005,
      switchCost: 0.001,
    };
    const before = backtestCarry(input);
    const after = backtestCarry({ ...input, foreignRate: [...series, { date: "2024-05-31", publishedAt: "2024-09-01", value: -0.5 }] });
    expect(after.path).toEqual(before.path);
    expect(before.path[0].inPosition).toBe(false); // nothing published yet on 31 January
    expect(before.path[1].inPosition).toBe(true);
    expect(before.path[1].periodReturn).toBeCloseTo((1 + 0.02 / 12) * (1.02 / 1.01) - 1 - 0.01 / 12 - 0.001, 12);
  });
});
