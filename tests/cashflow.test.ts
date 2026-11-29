/** Expected values are derived by hand in the comments. */
import { describe, expect, it } from "vitest";
import { annualIrr, evaluateLeveraged, loanSchedule, type LeveragedCase } from "../src/core/cashflow.ts";
import { classifyRisk } from "../src/core/risk.ts";

describe("loan schedules", () => {
  const terms = { principal: 100000, annualRate: 0.06, months: 60 };
  it("amortizes with a level payment (standard annuity 1,933.28)", () => {
    const s = loanSchedule({ ...terms, type: "amortizing" });
    expect(s[0].payment).toBeCloseTo(1933.280153, 5);
    expect(s[0].interest).toBeCloseTo(500, 8);
    expect(s.at(-1)!.balance).toBe(0);
    expect(s.reduce((a, p) => a + p.principal, 0)).toBeCloseTo(100000, 6);
  });
  it("handles interest-only, bullet and balloon", () => {
    const io = loanSchedule({ ...terms, months: 12, type: "interest_only" });
    expect(io.map((p) => p.payment).slice(0, 2)).toEqual([500, 500]);
    expect(io.at(-1)!.payment).toBeCloseTo(100500, 8);
    const bullet = loanSchedule({ ...terms, months: 12, type: "bullet" });
    expect(bullet[0].payment).toBe(0);
    expect(bullet.at(-1)!.payment).toBeCloseTo(106000, 8);
    const balloon = loanSchedule({ ...terms, type: "balloon", balloonShare: 0.4 });
    // Final payment = level payment plus the 40,000 balloon.
    expect(balloon.at(-1)!.payment - balloon[0].payment).toBeCloseTo(40000, 6);
  });
  it("recomputes the payment when a variable rate changes", () => {
    const s = loanSchedule({ ...terms, type: "amortizing", rateChanges: [{ month: 13, rate: 0.09 }] });
    expect(s[12].payment).toBeGreaterThan(s[11].payment);
    expect(s.at(-1)!.balance).toBe(0);
  });
});

const base = (over: Partial<LeveragedCase> = {}): LeveragedCase => ({
  loan: { principal: 10000, annualRate: 0.03, months: 12, type: "interest_only" }, months: 12, depositRate: 0.05, compounding: "annual",
  loanSpot: 1, depositSpot: 1, loanMove: 0, depositMove: 0, spread: 0, loanCurrency: "USD", depositCurrency: "USD", baseCurrency: "USD",
  inflation: 1, start: "2027-01-01", ...over,
});

describe("borrow and deposit", () => {
  it("same currency: only the spread between interest earned and paid is profit", () => {
    // Earn 500, pay 12 × 25 = 300. The borrowed 10,000 itself is not profit.
    const r = evaluateLeveraged(base());
    expect(r.nominalProfit).toBeCloseTo(200, 8);
    expect(r.depositIncome).toBeCloseTo(500, 8);
    expect(r.financingCost).toBeCloseTo(300, 8);
    expect(r.outOfPocket).toBeCloseTo(275, 8); // 11 × 25; the 12th payment comes out of the proceeds
  });
  it("amortizing loans cost less interest but need cash during the term", () => {
    const r = evaluateLeveraged(base({ loan: { principal: 10000, annualRate: 0.03, months: 12, type: "amortizing" } }));
    const payment = (10000 * 0.0025) / (1 - 1.0025 ** -12);
    expect(r.nominalProfit).toBeCloseTo(10500 - 12 * payment, 8); // +336.2
    expect(r.outOfPocket).toBeCloseTo(11 * payment, 6);
  });
  it("applies exchange moves to each flow and shows the loss", () => {
    // Borrow 10,000 CHF-like units, deposit another currency that falls 10%.
    const r = evaluateLeveraged(base({ loan: { principal: 10000, annualRate: 0.03, months: 12, type: "bullet" }, loanCurrency: "CHF", depositCurrency: "EUR", depositMove: -0.1 }));
    expect(r.nominalProfit).toBeCloseTo(10500 * 0.9 - 10300, 8); // -850
  });
  it("deflates every flow to the start", () => {
    const r = evaluateLeveraged(base({ inflation: 1.12, loan: { principal: 10000, annualRate: 0.03, months: 12, type: "bullet" } }));
    expect(r.realProfit).toBeCloseTo(200 / 1.12, 8);
    expect(r.inflationEffect).toBeCloseTo(200 / 1.12 - 200, 8);
    expect(evaluateLeveraged(base({ inflation: null })).realProfit).toBeNull();
  });
  it("repays the outstanding balance with a fee when the loan outlives the deposit", () => {
    const r = evaluateLeveraged(base({ loan: { principal: 10000, annualRate: 0.03, months: 24, type: "interest_only", earlyFeeRate: 0.01 } }));
    expect(r.mismatch).toBe("loan_outlives_deposit");
    expect(r.outstandingAtMaturity).toBeCloseTo(10000, 8);
    expect(r.nominalProfit).toBeCloseTo(500 - 300 - 100, 8);
  });
  it("flags a loan due before the deposit", () => {
    const r = evaluateLeveraged(base({ loan: { principal: 10000, annualRate: 0.03, months: 6, type: "bullet" } }));
    expect(r.mismatch).toBe("loan_due_first");
    expect(r.outOfPocket).toBeCloseTo(10150, 6); // full repayment before the deposit returns
  });
  it("charges spreads, origination and transfer fees once each", () => {
    const r = evaluateLeveraged(base({
      loanCurrency: "CHF", depositCurrency: "EUR", spread: 0.01, transferFees: 10, depositRate: 0,
      loan: { principal: 10000, annualRate: 0, months: 12, type: "bullet", originationRate: 0.02 },
    }));
    // Net 9,800 converts at 1.01, comes back at 0.99, repayment bought at 1.01, two 10 fees.
    expect(r.nominalProfit).toBeCloseTo((9800 / 1.01) * 0.99 - 10000 * 1.01 - 20, 6);
  });
  it("computes an annual rate only for a clear invest-then-receive pattern", () => {
    expect(annualIrr([-100, ...Array(11).fill(0), 110])).toBeCloseTo(0.1, 6);
    expect(annualIrr([100, -50])).toBeNull();
    expect(annualIrr([0, 5])).toBeNull();
  });
});

describe("risk classification", () => {
  const safe = { borrowed: false, currencyExposed: false, volatility: null, trend: null, countryScore: 80, insured: true, unusualRate: false, averageOnly: false };
  it("takes the worst factor and says why", () => {
    expect(classifyRisk(safe)).toMatchObject({ level: "Low", reasons: [] });
    expect(classifyRisk({ ...safe, currencyExposed: true, volatility: 0.07 }).level).toBe("Moderate");
    expect(classifyRisk({ ...safe, currencyExposed: true, volatility: 0.15, trend: -0.18 }).level).toBe("Very high");
    expect(classifyRisk({ ...safe, borrowed: true, currencyExposed: true, volatility: 0.03 }).level).toBe("High");
    expect(classifyRisk({ ...safe, currencyExposed: true, volatility: 0 }).reasons[0]).toContain("Pegged");
  });
});
