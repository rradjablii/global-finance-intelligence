import { z } from "zod";
import { DEFAULT_ASSUMPTIONS } from "../services/opportunities.ts";

const flag = z.enum(["true", "false", "1", "0"]).transform((v) => v === "true" || v === "1");
const num = (min: number, max: number) => z.coerce.number().min(min).max(max);
const code3 = z.string().regex(/^[A-Z]{3}$/);

export const assumptionsSchema = z.object({
  baseCurrency: code3.default(DEFAULT_ASSUMPTIONS.baseCurrency),
  residence: code3.default(DEFAULT_ASSUMPTIONS.residence),
  customerType: z.enum(["individual", "business"]).default("individual"),
  amount: num(1, 1e12).default(DEFAULT_ASSUMPTIONS.amount),
  taxRate: num(0, 0.99).default(0),
  fxCost: num(0, 0.2).default(DEFAULT_ASSUMPTIONS.fxCost),
  hedge: flag.default(false),
  eligibleOnly: flag.default(false),
  maxMaturityMonths: num(1, 600).default(DEFAULT_ASSUMPTIONS.maxMaturityMonths),
  fundingMargin: num(0, 0.5).default(DEFAULT_ASSUMPTIONS.fundingMargin),
});

export const scanQuery = z.object({
  base: code3.default("USD"),
  residence: code3.default("USA"),
  capital: num(100, 1e11).default(10_000),
  months: z.coerce.number().int().min(1).max(60).default(12),
  customer: z.enum(["individual", "business"]).default("individual"),
  risk: z.enum(["low", "moderate", "high", "very_high"]).default("moderate"),
  loanAmount: num(100, 1e11).default(10_000),
  maxLoanRate: num(0, 2).default(0.15),
  repayment: z.enum(["amortizing", "interest_only", "bullet", "balloon"]).default("amortizing"),
  spread: num(0, 0.1).default(0.005),
  taxRate: num(0, 0.9).default(0),
  accessibleOnly: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  ownLoanRate: num(0, 2).optional(),
  ownLoanCountry: code3.optional(),
});

export const contextQuery = z.object({
  base: code3,
  residence: code3,
  destinations: z.string().regex(/^[A-Z]{3}(,[A-Z]{3}){0,9}$/, "1 to 10 country codes"),
});

export const finderQuery = z.object({
  base: code3.default("USD"),
  basis: z.enum(["bank", "policy", "interbank"]).default("bank"),
  margin: num(0, 0.5).default(0.01),
  amount: num(1, 1e12).default(100_000),
  borrow: code3.optional(),
  deposit: code3.optional(),
});

export const productQuery = z.object({
  category: z.string().max(40).optional(),
  currency: code3.optional(),
  country: code3.optional(),
  bankId: z.string().max(80).optional(),
  search: z.string().max(100).optional(),
  sort: z.enum(["rate_desc", "rate_asc", "name", "maturity"]).default("name"),
  limit: num(1, 200).default(25),
  offset: num(0, 1e6).default(0),
});

export const observationQuery = z.object({
  country: code3.optional(),
  indicator: z.string().max(60).optional(),
  limit: num(1, 500).default(100),
  offset: num(0, 1e7).default(0),
});

const rate = z.number().min(-0.5).max(5);
const money = z.number().min(0).max(1e13);
const positive = z.number().positive().max(1e13);
const series = z.array(z.number().finite()).min(2).max(5000);
const compounding = z.enum(["simple", "annual", "semiannual", "quarterly", "monthly", "daily", "continuous"]);

export const calcSchemas = {
  deposit: z.object({ principal: positive, annualRate: rate, months: z.number().min(0).max(600), compounding, taxRate: z.number().min(0).max(1).optional(), fees: money.optional(), inflation: rate.optional() }),
  convertRate: z.object({ rate, compounding, from: z.enum(["apr", "apy"]) }),
  loan: z.object({ principal: positive, annualRate: z.number().min(0).max(2), months: z.int().min(1).max(600), upfrontFees: money.optional() }),
  spread: z.object({ principal: positive, depositRate: rate, borrowRate: rate, years: z.number().positive().max(50), otherCosts: money.optional(), taxRate: z.number().min(0).max(0.99).optional() }),
  carry: z.object({ investmentRate: rate, borrowingRate: rate, years: z.number().positive().max(30), spot: positive, endSpot: positive, otherCosts: z.number().min(0).max(1).optional(), taxRate: z.number().min(0).max(1).optional() }),
  forward: z.object({ spot: positive, domesticRate: rate, foreignRate: rate, years: z.number().positive().max(30) }),
  cip: z.object({
    spotBid: positive, spotAsk: positive, forwardBid: positive, forwardAsk: positive, domesticDepositRate: rate, domesticBorrowRate: rate,
    foreignDepositRate: rate, foreignBorrowRate: rate, years: z.number().positive().max(10), transactionCost: z.number().min(0).max(1).optional(),
  }),
  statistics: z.object({ prices: series, benchmark: series.optional(), periodsPerYear: z.number().positive().max(366), riskFree: rate.default(0) }),
  montecarlo: z.object({
    investmentRate: rate, borrowingRate: rate, years: z.number().positive().max(10), fxDrift: z.number().min(-1).max(1), fxVolatility: z.number().min(0).max(2),
    otherCosts: z.number().min(0).max(1).optional(), paths: z.int().min(100).max(25_000), seed: z.int().min(0).max(2 ** 31),
  }),
  sensitivity: z.object({
    investmentRate: rate, borrowingRate: rate, years: z.number().positive().max(30),
    fxMoves: z.array(z.number().min(-0.9).max(2)).min(1).max(15), rateShifts: z.array(z.number().min(-0.5).max(0.5)).min(1).max(15),
  }),
};

export const backtestSchema = z.object({ base: code3, foreign: code3, threshold: z.number().min(-0.2).max(0.5).default(0.01), switchCost: z.number().min(0).max(0.1).default(0.002) });
export const weightsSchema = z.record(z.string(), z.number().min(0).max(100));
export const stressSchema = z.object({ assumptions: z.record(z.string(), z.unknown()).default({}), scenarioIds: z.array(z.string()).min(1).max(20), opportunityIds: z.array(z.string()).max(20).optional() });
export const workspaceSchema = z.object({ name: z.string().trim().min(1).max(100), notes: z.string().max(5000).default("") });
export const itemSchema = z.object({
  type: z.enum(["country", "bank", "product", "opportunity", "scenario"]),
  id: z.string().min(1).max(200),
  label: z.string().min(1).max(300),
  snapshot: z.record(z.string(), z.unknown()).optional(),
});
export const reportSchema = z.object({ title: z.string().trim().min(1).max(150), workspaceId: z.string().max(80) });
export const settingsSchema = z.object({
  baseCurrency: code3, residence: code3, customerType: z.enum(["individual", "business"]), amount: z.number().min(1).max(1e12),
  taxRate: z.number().min(0).max(0.99),
}).partial();
