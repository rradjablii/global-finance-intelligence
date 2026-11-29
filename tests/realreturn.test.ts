/** Expected values are worked by hand in the comments, independently of the code. */
import { describe, expect, it } from "vitest";
import { accrue, addMonths, type DepositPlan } from "../src/core/accrual.ts";
import { estimatedForward, evaluateCarry, evaluateDeposit, scenarios, sensitivityList, sensitivityMatrix, type DepositCase } from "../src/core/realreturn.ts";
import { constantFactor, forecastFactor, historicalFactor, yearOnYear } from "../src/core/inflation.ts";
import { currencyStats, returnCorrelation } from "../src/core/fxstats.ts";

// 2025-01-01 to 2026-01-01 is exactly 365 days, so ACT/365 gives one year.
const plan = (over: Partial<DepositPlan> = {}): DepositPlan => ({ annualRate: 0.1, start: "2025-01-01", maturity: "2026-01-01", compounding: "annual", ...over });
const usd = (over: Partial<DepositCase> = {}): DepositCase => ({ capital: 10000, spotStart: 1, spotEnd: 1, plan: plan({ annualRate: 0.05 }), baseInflation: 1.03, localInflation: 1.03, ...over });

describe("deposit schedules", () => {
  it("compounds monthly, quarterly, daily and simply", () => {
    expect(accrue(1000, plan({ annualRate: 0.12, compounding: "monthly" })).balance).toBeCloseTo(1000 * 1.01 ** 12, 8); // 1126.825
    expect(accrue(1000, plan({ annualRate: 0.08, compounding: "quarterly" })).balance).toBeCloseTo(1082.43216, 8);
    expect(accrue(1000, plan({ annualRate: 0.0365, compounding: "daily" })).balance).toBeCloseTo(1000 * 1.0001 ** 365, 6);
    expect(accrue(1000, plan({ compounding: "simple" })).balance).toBeCloseTo(1100, 10);
  });
  it("handles different durations, including stubs", () => {
    expect(accrue(1000, plan({ annualRate: 0.05, maturity: "2027-01-01" })).balance).toBeCloseTo(1102.5, 8);
    // 6 months simple: 181 days / 365.
    expect(accrue(1000, plan({ compounding: "simple", maturity: "2025-07-01" })).grossInterest).toBeCloseTo((100 * 181) / 365, 8);
    expect(accrue(1000, plan({ compounding: "simple", dayCount: "30/360", maturity: "2025-07-01" })).grossInterest).toBeCloseTo(50, 8);
    expect(addMonths("2025-01-31", 1)).toBe("2025-02-28");
  });
  it("takes withholding when interest is credited", () => {
    // Monthly: each month earns 1%, 20% withheld, so the balance grows 0.8% a month.
    const a = accrue(1000, plan({ annualRate: 0.12, compounding: "monthly", withholdingRate: 0.2 }));
    expect(a.balance).toBeCloseTo(1000 * 1.008 ** 12, 8);
    expect(a.withholding).toBeCloseTo(a.grossInterest * 0.2, 8);
  });
  it("pays out interest and models reinvestment", () => {
    const flat = accrue(1000, plan({ compounding: "simple", payoutMonths: 3 }));
    expect(flat.balance).toBeCloseTo(1100, 8);
    const again = accrue(1000, plan({ compounding: "simple", payoutMonths: 6, reinvestRate: 0.1 }));
    // First 50 earns 10% for 184 days (1 Jul to 1 Jan).
    expect(again.balance).toBeCloseTo(1100 + (50 * 0.1 * 184) / 365, 8);
  });
  it("applies variable rates and custom schedules", () => {
    const v = accrue(1000, plan({ compounding: "simple", rateChanges: [{ date: "2025-07-01", rate: 0.04 }] }));
    expect(v.grossInterest).toBeCloseTo((1000 * (0.1 * 181 + 0.04 * 184)) / 365, 8);
    const c = accrue(1000, plan({ compounding: "custom", customDates: ["2025-07-01"] }));
    expect(c.balance).toBeCloseTo(1000 * (1 + (0.1 * 181) / 365) * (1 + (0.1 * 184) / 365), 8);
  });
  it("penalises early withdrawal", () => {
    const early = { date: "2025-07-01" };
    expect(accrue(1000, plan({ compounding: "simple", earlyWithdrawal: { ...early, penaltyRate: 0.02 } })).grossInterest).toBeCloseTo((20 * 181) / 365, 8);
    expect(accrue(1000, plan({ compounding: "simple", earlyWithdrawal: { ...early, forfeitShare: 1 } })).balance).toBeCloseTo(1000, 10);
    expect(() => accrue(1000, plan({ earlyWithdrawal: { date: "2026-06-01" } }))).toThrow(RangeError);
    expect(() => accrue(1000, plan({ maturity: "2024-01-01" }))).toThrow(RangeError);
    expect(() => accrue(1000, plan({ start: "2025-02-30" }))).toThrow(RangeError);
  });
});

describe("real return on deposits", () => {
  it("1. USD deposit for a USD investor", () => {
    const r = evaluateDeposit(usd());
    expect(r.finalValue).toBeCloseTo(10500, 8);
    expect(r.realReturn).toBeCloseTo(1.05 / 1.03 - 1, 12); // 1.9417%
    expect(r.realProfit).toBeCloseTo(10500 / 1.03 - 10000, 8); // 194.17
  });
  it("2. and 5. EUR deposit for a USD investor with appreciation", () => {
    // 10,000 USD at 1.25 = 8,000 EUR; 4% = 8,320 EUR; at 1.30 = 10,816 USD.
    const r = evaluateDeposit(usd({ spotStart: 1.25, spotEnd: 1.3, plan: plan({ annualRate: 0.04 }), localInflation: 1.02 }));
    expect(r.foreignPrincipal).toBeCloseTo(8000, 8);
    expect(r.finalValue).toBeCloseTo(10816, 8);
    expect(r.decomposition.interest).toBeCloseTo(400, 8); // 320 EUR at 1.25
    expect(r.decomposition.currency).toBeCloseTo(416, 8); // 8,320 × 0.05
    expect(r.localRealReturn).toBeCloseTo(1.04 / 1.02 - 1, 12);
    expect(r.realReturn).toBeCloseTo(1.0816 / 1.03 - 1, 12);
  });
  it("3. and 18. AZN deposit with no currency movement", () => {
    const r = evaluateDeposit(usd({ spotStart: 1 / 1.7, spotEnd: 1 / 1.7, plan: plan({ annualRate: 0.08 }) }));
    expect(r.foreignPrincipal).toBeCloseTo(17000, 6);
    expect(r.finalValue).toBeCloseTo(10800, 6);
    expect(r.decomposition.currency).toBeCloseTo(0, 8);
  });
  it("4., 6., 7. and 8. TRY deposit: high rate, depreciation and a real loss", () => {
    // EUR investor: 10,000 EUR at 0.02 = 500,000 TRY; 45% = 725,000; at 0.015 = 10,875 EUR.
    const r = evaluateDeposit(usd({ spotStart: 0.02, spotEnd: 0.015, plan: plan({ annualRate: 0.45 }), baseInflation: 1.1, localInflation: 1.4 }));
    expect(r.finalValue).toBeCloseTo(10875, 6);
    expect(r.nominalReturn).toBeCloseTo(0.0875, 10);
    expect(r.realReturn).toBeCloseTo(1.0875 / 1.1 - 1, 10); // negative despite nominal gain
    expect(r.realReturn!).toBeLessThan(0);
    expect(r.localRealReturn).toBeCloseTo(1.45 / 1.4 - 1, 10);
  });
  it("9. withholding and home tax without double counting", () => {
    const base = { plan: plan({ annualRate: 0.05, withholdingRate: 0.1 }) };
    // Interest 500, withheld 50, home rate 30% = 150; credit leaves 100 extra.
    const credited = evaluateDeposit(usd({ ...base, taxes: { residenceRate: 0.3, creditForeignTax: true } }));
    expect([credited.withholdingTax, credited.additionalTax, credited.totalTaxes].map((v) => +v.toFixed(8))).toEqual([50, 100, 150]);
    expect(credited.finalValue).toBeCloseTo(10350, 8);
    const stacked = evaluateDeposit(usd({ ...base, taxes: { residenceRate: 0.3 } }));
    expect(stacked.finalValue).toBeCloseTo(10300, 8);
    // Home rate below withholding: no refund is assumed.
    expect(evaluateDeposit(usd({ ...base, taxes: { residenceRate: 0.05, creditForeignTax: true } })).additionalTax).toBe(0);
  });
  it("10. multiple fees, with an exact profit decomposition", () => {
    // (10,000 − 50) / (1.00 × 1.01) = 9,851.485148...; ×1.05 = 10,344.059; − 20 − 2×12 = 10,300.059
    // ×1.1 spot × 0.99 − 30 exit fee.
    const c = usd({ spotEnd: 1.1, costs: { entrySpread: 0.01, exitSpread: 0.01, entryFees: 50, exitFees: 30, foreignFees: 20, monthlyFee: 2 }, taxes: { residenceRate: 0.2, fxGainRate: 0.1 } });
    const r = evaluateDeposit(c);
    const principal = 9950 / 1.01;
    const end = principal * 1.05 - 20 - 24;
    const tax = principal * 0.05 * 1.1 * 0.2 + principal * 0.1 * 0.1;
    expect(r.finalValue).toBeCloseTo(end * 1.1 * 0.99 - 30 - tax, 6);
    const d = r.decomposition;
    expect(d.interest + d.currency + d.taxes + d.costs).toBeCloseTo(r.nominalProfit, 8);
  });
  it("11. monthly compounding flows through", () => {
    expect(evaluateDeposit(usd({ plan: plan({ annualRate: 0.12, compounding: "monthly" }) })).finalValue).toBeCloseTo(10000 * 1.01 ** 12, 8);
  });
  it("12. early withdrawal drops the hedge and charges the penalty", () => {
    const r = evaluateDeposit(usd({ forward: 1.2, plan: plan({ compounding: "simple", earlyWithdrawal: { date: "2025-07-01", forfeitShare: 1 } }), costs: { earlyFee: 25 } }));
    expect([r.early, r.hedged]).toEqual([true, false]);
    expect(r.finalValue).toBeCloseTo(9975, 8);
  });
  it("16. missing inflation gives no real figure, not zero", () => {
    const r = evaluateDeposit(usd({ baseInflation: null, localInflation: null }));
    expect([r.realReturn, r.realProfit, r.localRealReturn, r.realBreakEvenSpot]).toEqual([null, null, null, null]);
    expect(r.nominalProfit).toBeCloseTo(500, 8);
  });
  it("19. break-even exchange rates", () => {
    const c = usd({ spotStart: 2, spotEnd: 2, plan: plan({ annualRate: 0.25 }) });
    const r = evaluateDeposit(c);
    expect(r.breakEvenSpot).toBeCloseTo(1.6, 9); // 2 / 1.25
    expect(r.breakEvenMove).toBeCloseTo(-0.2, 9);
    expect(r.realBreakEvenSpot).toBeCloseTo((2 * 1.03) / 1.25, 9);
    expect(evaluateDeposit({ ...c, spotEnd: r.breakEvenSpot! }).nominalProfit).toBeCloseTo(0, 6);
    expect(evaluateDeposit({ ...c, spotEnd: r.realBreakEvenSpot! }).realProfit).toBeCloseTo(0, 6);
  });
  it("20. scenarios and sensitivity", () => {
    const s = scenarios(0.1, 1, -0.3);
    expect(s.map((x) => x.id)).toEqual(["optimistic", "base", "pessimistic", "custom"]);
    expect(s[0].move).toBeCloseTo(Math.exp(0.1) - 1, 12);
    expect(scenarios(null, 1, 0).map((x) => x.id)).toEqual(["base", "custom"]);
    expect(scenarios(0.1, 2, 0, -0.2).find((x) => x.id === "trend")!.move).toBeCloseTo(0.8 ** 2 - 1, 12);
    const c = usd();
    const grid = sensitivityMatrix(c, [-0.1, 0, 0.1], [-0.01, 0, 0.01]);
    expect(grid[1][1]).toBeCloseTo(evaluateDeposit(c).realReturn!, 12);
    expect(grid[0][1]).toBeCloseTo((1.05 * 0.9) / 1.03 - 1, 10);
    expect(grid[1][2]).toBeCloseTo(1.05 / 1.04 - 1, 10);
    const list = sensitivityList(c);
    expect(list.find((x) => x.label === "Inflation +2pp")!.change!).toBeLessThan(0);
    expect(list.find((x) => x.label === "Currency rises 10%")!.change!).toBeGreaterThan(0);
  });
  it("rejects impossible inputs", () => {
    expect(() => evaluateDeposit(usd({ spotEnd: 0 }))).toThrow(RangeError);
    expect(() => evaluateDeposit(usd({ costs: { entryFees: 10000 } }))).toThrow(RangeError);
    expect(() => evaluateDeposit(usd({ costs: { exitFees: -1 } }))).toThrow(RangeError);
  });
});

describe("carry trades", () => {
  const base = {
    notional: 100000, equity: 20000, fundingStart: 1, fundingEnd: 1, investStart: 0.5, investEnd: 0.45,
    borrowRate: 0.03, plan: plan({ annualRate: 0.12 }), baseInflation: 1.02,
  };
  it("13. uncovered: carry less the currency loss", () => {
    // 200,000 invested units → 224,000; at 0.45 = 100,800; repay 103,000: loss 2,200.
    const r = evaluateCarry(base);
    expect(r.profit).toBeCloseTo(-2200, 6);
    expect(r.grossCarry).toBeCloseTo(9000, 6); // 24,000 × 0.5 − 3,000
    expect(r.nominalReturn).toBeCloseTo(-0.11, 10);
    expect(r.realReturn).toBeCloseTo(0.89 / 1.02 - 1, 10);
    expect(r.breakEvenCross).toBeCloseTo(103000 / 224000, 10);
    expect(evaluateCarry({ ...base, investEnd: r.breakEvenCross }).profit).toBeCloseTo(0, 6);
  });
  it("14. covered: the forward replaces the spot assumption", () => {
    const r = evaluateCarry({ ...base, forward: 0.47 });
    expect(r.covered).toBe(true);
    expect(r.profit).toBeCloseTo(224000 * 0.47 - 103000, 6);
    expect(r.hedgeCost).toBeCloseTo(0.06, 10);
    expect(evaluateCarry({ ...base, forward: 0.47, investEnd: 0.1 }).profit).toBeCloseTo(r.profit, 6);
    // At parity the hedged carry earns nothing beyond rounding.
    const f = estimatedForward(0.5, 0.03, 0.12, 1);
    expect(f).toBeCloseTo((0.5 * 1.03) / 1.12, 10);
    expect(evaluateCarry({ ...base, forward: f }).profit).toBeCloseTo(0, 4);
  });
  it("taxes only gains and reports return on notional without equity", () => {
    const r = evaluateCarry({ ...base, investEnd: 0.5, equity: 0, taxRate: 0.2, fees: 100 });
    expect(r.tax).toBeCloseTo((9000 - 100) * 0.2, 6);
    expect(r.returnOn).toBe("notional");
    expect(evaluateCarry({ ...base, taxRate: 0.2 }).tax).toBe(0);
  });
});

describe("inflation and currency history", () => {
  const index = [{ period: "2024-01-31", value: 100 }, { period: "2025-01-31", value: 104 }, { period: "2025-02-28", value: 105 }];
  it("uses actual index levels and never fills gaps", () => {
    expect(historicalFactor(index, "2024-01-15", "2025-01-10")).toBeCloseTo(1.04, 12);
    expect(historicalFactor(index, "2024-02-15", "2025-01-10")).toBeNull();
    expect(yearOnYear(index)).toEqual([{ period: "2025-01-31", value: expect.closeTo(0.04, 10) }]);
  });
  it("compounds assumptions and forecasts", () => {
    expect(constantFactor(0.03, 2)).toBeCloseTo(1.0609, 10);
    expect(forecastFactor([{ year: 2027, value: 0.02 }, { year: 2028, value: 0.05 }], "2027-01-01", "2029-01-01")).toBeCloseTo(1.02 * 1.05, 10);
    expect(forecastFactor([{ year: 2027, value: 0.02 }], "2027-06-01", "2028-06-01")).toBeNull();
  });
  it("15. reports unavailable horizons when exchange history is short", () => {
    const series = [10, 11, 12, 11].map((value, i) => ({ date: `2025-0${i + 1}-28`, value }));
    const s = currencyStats(series);
    expect(s.changes.find((c) => c.label === "1M")!.change).toBeCloseTo(11 / 12 - 1, 12);
    expect(s.changes.find((c) => c.label === "1Y")!.change).toBeNull();
    expect([s.volatility, s.worst12m]).toEqual([null, null]);
    expect(s.maxDrawdown).toBeCloseTo(1 / 12, 12);
    expect(returnCorrelation(series, series)).toBeCloseTo(1, 10);
    expect(returnCorrelation(series, series.map((p) => ({ ...p, value: 1 })))).toBeNull();
  });
});
