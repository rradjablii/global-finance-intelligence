/** Turns the form and the sourced data into calculation inputs, recording every assumption. */
import { addMonths, type DepositPlan, type Frequency } from "../../../core/accrual.ts";
import { constantFactor, forecastFactor, historicalFactor } from "../../../core/inflation.ts";
import { estimatedForward, type DepositCase } from "../../../core/realreturn.ts";
import { yearFraction, type DayCount } from "../../../core/interest.ts";
import { num, pct } from "../../lib/format.ts";

export const today = () => new Date().toISOString().slice(0, 10);

export interface Config {
  base: string; residence: string; dest: string; capital: string;
  rate: string; start: string; maturity: string; depositType: "fixed" | "variable"; rateChanges: string;
  compounding: Frequency; customDates: string; dayCount: DayCount; payoutMonths: string; reinvestRate: string;
  withholding: string; residenceTax: string; creditForeignTax: boolean; fxGainTax: string;
  entrySpread: string; exitSpread: string; entryFees: string; exitFees: string; foreignFees: string; monthlyFee: string;
  earlyDate: string; penaltyRate: string; forfeit: string; earlyFee: string;
  inflationMode: "forecast" | "latest" | "user"; baseInflation: string; localInflation: string;
  customMove: string; hedge: "none" | "forward"; forwardQuote: string;
}

export const defaultConfig = (base: string, residence: string): Config => ({
  base, residence, dest: base === "USD" ? "AZE" : "USA", capital: "10000",
  rate: "", start: today(), maturity: addMonths(today(), 12), depositType: "fixed", rateChanges: "",
  compounding: "annual", customDates: "", dayCount: "ACT/365", payoutMonths: "0", reinvestRate: "0",
  withholding: "0", residenceTax: "0", creditForeignTax: true, fxGainTax: "0",
  // An editable assumption for retail conversion costs, not a quoted spread.
  entrySpread: "0.5", exitSpread: "0.5", entryFees: "0", exitFees: "0", foreignFees: "0", monthlyFee: "0",
  earlyDate: "", penaltyRate: "", forfeit: "", earlyFee: "0",
  inflationMode: "forecast", baseInflation: "", localInflation: "", customMove: "-10", hedge: "none", forwardQuote: "",
});

export const n = (s: string) => (s.trim() === "" ? 0 : Number(s));
const p = (s: string) => n(s) / 100;

export interface Assumption { label: string; value: string; status: string; date?: string | null; source: string }

export function buildPlan(c: Config, rate: number): DepositPlan {
  const rateChanges =
    c.depositType === "variable"
      ? c.rateChanges.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean).map((line) => {
          const [date, value] = line.split(/[\s=:]+/);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Number(value))) throw new RangeError(`Rate change must look like 2027-03-01 7.5 (got "${line}")`);
          return { date, rate: Number(value) / 100 };
        })
      : [];
  return {
    annualRate: rate, start: c.start, maturity: c.maturity, dayCount: c.dayCount, compounding: c.compounding,
    customDates: c.customDates.split(/[\s,;]+/).filter(Boolean), payoutMonths: n(c.payoutMonths), reinvestRate: p(c.reinvestRate),
    rateChanges, withholdingRate: p(c.withholding),
    earlyWithdrawal: c.earlyDate ? { date: c.earlyDate, penaltyRate: c.penaltyRate === "" ? undefined : p(c.penaltyRate), forfeitShare: p(c.forfeit) } : undefined,
  };
}

const monthRate = (history: { date: string; value: number }[], date: string) => history.find((x) => x.date.slice(0, 7) === date.slice(0, 7));

/** Spot at the start and, for a period already over, at the end. */
export function spots(c: Config, dest: any) {
  if (dest.currency === c.base) return { start: { value: 1, status: "Latest available", date: null, source: "Same currency" }, end: null };
  const history = (date: string) => {
    const x = monthRate(dest.history, date);
    return x ? { value: x.value, status: "Historical", date: x.date, source: "Month-end rate for that month" } : null;
  };
  const recent = c.start >= new Date(Date.now() - 10 * 86_400_000).toISOString().slice(0, 10);
  return { start: recent ? dest.spot : history(c.start), end: c.maturity <= today() ? history(c.maturity) : undefined };
}

export function inflation(c: Config, cpi: any, user: string, end: string): { factor: number | null; status: string; note: string } {
  const actual = historicalFactor(cpi.index, c.start, end);
  if (end <= today()) return { factor: actual, status: actual ? "Historical" : "Unavailable", note: actual ? "Actual price index, start to end month" : "Price index not published for these months" };
  const years = yearFraction(new Date(`${c.start}T00:00:00Z`), new Date(`${end}T00:00:00Z`), "ACT/365");
  if (c.inflationMode === "user")
    return user === "" ? { factor: null, status: "Unavailable", note: "Enter an inflation assumption" } : { factor: constantFactor(p(user), years), status: "User input", note: `${user}% a year` };
  if (c.inflationMode === "latest")
    return cpi.latest
      ? { factor: constantFactor(cpi.latest.value, years), status: "Estimated", note: `Latest published ${pct(cpi.latest.value)} (${cpi.latest.period.slice(0, 7)}) held constant` }
      : { factor: null, status: "Unavailable", note: "No recent price index" };
  const f = forecastFactor(cpi.forecasts, c.start, end);
  return f
    ? { factor: f, status: "Forecast", note: `IMF forecast: ${cpi.forecasts.filter((x: any) => x.year >= +c.start.slice(0, 4) && x.year <= +end.slice(0, 4)).map((x: any) => `${x.year} ${pct(x.value, 1)}`).join(", ")}` }
    : { factor: null, status: "Unavailable", note: "No forecast covers the whole term" };
}

export function buildCase(c: Config, ctx: any, dest: any, rateText: string, withholding?: string) {
  const assumptions: Assumption[] = [];
  const warnings: string[] = [];
  const fail = (problem: string) => ({ case: null, problem, assumptions, warnings, endSpotKnown: false });
  if (rateText.trim() === "") return fail("Enter the deposit rate you can actually get. Policy rates and bond yields are not deposit rates.");
  if (!(n(c.capital) > 0)) return fail("Enter the amount to invest.");
  const s = spots(c, dest);
  if (!s.start) return fail(`No ${dest.currency} exchange rate for ${c.start.slice(0, 7)}.`);
  if (s.end === null && dest.currency !== c.base) return fail(`No ${dest.currency} exchange rate for ${c.maturity.slice(0, 7)}: a past period needs actual rates.`);
  const config = withholding === undefined ? c : { ...c, withholding };
  const plan = buildPlan(config, n(rateText) / 100);
  const end = plan.earlyWithdrawal?.date ?? plan.maturity;
  const years = yearFraction(new Date(`${c.start}T00:00:00Z`), new Date(`${end}T00:00:00Z`), "ACT/365");
  const same = dest.currency === c.base;
  const spotStart = s.start.value;
  const historical = !same && !!s.end;
  const spotEnd = historical ? s.end!.value : spotStart;
  const base = inflation(c, ctx.base.cpi, c.baseInflation, end);
  const local = inflation(c, dest.cpi, c.localInflation, end);

  assumptions.push({ label: `Starting rate (${c.base} per 1 ${dest.currency})`, value: num(spotStart, 6), status: s.start.status, date: s.start.date, source: s.start.source });
  if (!same)
    assumptions.push(historical
      ? { label: "Ending rate", value: num(spotEnd, 6), status: "Historical", date: s.end!.date, source: "Month-end rate for that month" }
      : { label: "Ending rate", value: "set by scenario", status: "Estimated", source: "Base scenario keeps the starting rate; not a forecast" });
  assumptions.push({ label: `Inflation, ${ctx.base.cpiArea}`, value: base.factor === null ? "—" : `${pct(base.factor - 1)} over term`, status: base.status, source: base.note });
  assumptions.push({ label: `Inflation, ${dest.name}`, value: local.factor === null ? "—" : `${pct(local.factor - 1)} over term`, status: local.status, source: local.note });
  assumptions.push({ label: "Deposit rate", value: `${rateText}%`, status: "User input", source: "Your entry or the source you picked" });

  let forward: number | undefined;
  if (c.hedge === "forward" && !same && !historical) {
    if (c.forwardQuote !== "") {
      forward = n(c.forwardQuote);
      assumptions.push({ label: "Forward rate", value: num(forward, 6), status: "User input", source: "Your market quote" });
    } else if (ctx.base.moneyRate !== null && dest.moneyRate) {
      forward = estimatedForward(spotStart, ctx.base.moneyRate, dest.moneyRate.value, years);
      assumptions.push({ label: "Forward rate", value: num(forward, 6), status: "Estimated", source: `Covered interest parity from money-market rates (${dest.moneyRate.kind}). Not a dealable quote` });
    } else warnings.push("Cannot estimate a forward: money-market rates are missing. The result is unhedged.");
  }
  if (n(c.withholding) === 0 && n(c.residenceTax) === 0) warnings.push("No tax entered. Tax depends on you and the destination, so none is assumed.");
  if (!n(c.entryFees) && !n(c.exitFees) && !n(c.foreignFees)) warnings.push("No bank or transfer fees entered.");
  if (base.factor === null) warnings.push("Real return unavailable: no inflation figure for your country over this term.");
  if (!same && dest.stats?.volatility != null && dest.stats.volatility < 0.01)
    warnings.push(`${dest.currency} has barely moved against ${c.base}, as pegged currencies do. A peg can break suddenly; history and the volatility scenarios do not show that risk. Try your own currency-move scenario.`);
  if (dest.moneyRate && n(rateText) / 100 - dest.moneyRate.value > 0.05)
    warnings.push(`${rateText}% is far above ${dest.name}'s current ${dest.moneyRate.kind} of ${pct(dest.moneyRate.value)}. Check that a bank really offers it today.`);
  if (s.start.stale) warnings.push("The starting exchange rate is stale.");
  if (c.base !== ctx.base.residence.currency) warnings.push(`Real figures use ${ctx.base.cpiArea} prices while you measure money in ${c.base}.`);

  const dc: DepositCase = {
    capital: n(c.capital), spotStart, spotEnd, plan,
    costs: {
      entrySpread: same ? 0 : p(c.entrySpread), exitSpread: same ? 0 : p(c.exitSpread), entryFees: n(c.entryFees), exitFees: n(c.exitFees),
      foreignFees: n(c.foreignFees), monthlyFee: n(c.monthlyFee), earlyFee: n(c.earlyFee),
    },
    taxes: { residenceRate: p(c.residenceTax), creditForeignTax: c.creditForeignTax, fxGainRate: p(c.fxGainTax) },
    baseInflation: base.factor, localInflation: local.factor, forward,
  };
  return { case: dc, problem: null as string | null, assumptions, warnings, endSpotKnown: historical || same || forward !== undefined };
}
