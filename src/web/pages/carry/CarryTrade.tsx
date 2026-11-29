import { useMemo, useState } from "react";
import { estimatedForward, evaluateCarry, scenarios } from "../../../core/realreturn.ts";
import { currencyStats } from "../../../core/fxstats.ts";
import { yearFraction } from "../../../core/interest.ts";
import { Card, Field, State, Table } from "../../components/ui.tsx";
import { useData } from "../../lib/api.ts";
import { num, pct, signed } from "../../lib/format.ts";
import { buildPlan, inflation, n, spots, type Config } from "./model.ts";
import { money, Pct, Picker, StatusTag, tone } from "./parts.tsx";

export default function CarryTrade({ config, set }: { config: Config; set: (p: Partial<Config>) => void }) {
  const [t, setT] = useState({ funding: config.dest === "CHE" ? "JPN" : "CHE", borrowRate: "", equity: "0", taxRate: "0", spread: "0.2", fees: "0", mode: "uncovered", quote: "" });
  const change = (patch: Partial<typeof t>) => setT({ ...t, ...patch });
  const ids = t.funding === config.dest ? config.dest : `${t.funding},${config.dest}`;
  const ctx = useData(`/real-return/context?base=${config.base}&residence=${config.residence}&destinations=${ids}`);
  const rates = useData(`/rate-finder?base=${config.base}`);
  const fund = ctx.data?.destinations.find((d: any) => d.iso3 === t.funding);
  const invest = ctx.data?.destinations.find((d: any) => d.iso3 === config.dest);
  const row = rates.data?.rows.find((r: any) => r.iso3 === t.funding);

  const out = useMemo(() => {
    if (!fund || !invest) return null;
    try {
      if (config.maturity <= new Date().toISOString().slice(0, 10)) return { problem: "Choose a future maturity. For past performance use the historical backtest in the Research lab." };
      if (config.rate === "") return { problem: "Enter the rate the investment deposit pays." };
      if (t.borrowRate === "") return { problem: "Enter the rate at which you can actually borrow." };
      const fs = spots(config, fund).start;
      const is = spots(config, invest).start;
      if (!fs || !is) return { problem: "No exchange rate for these currencies on the start date." };
      const plan = buildPlan(config, n(config.rate) / 100);
      const years = yearFraction(new Date(`${plan.start}T00:00:00Z`), new Date(`${plan.earlyWithdrawal?.date ?? plan.maturity}T00:00:00Z`), "ACT/365");
      const cpi = inflation(config, ctx.data.base.cpi, config.baseInflation, plan.earlyWithdrawal?.date ?? plan.maturity);
      const crossStart = is.value / fs.value;
      // Funding currency per unit of investment currency, month by month.
      const own = new Map<string, number>(fund.currency === config.base ? [] : fund.history.map((x: any) => [x.date.slice(0, 7), x.value]));
      const history = (invest.currency === config.base ? fund.history.map((x: any) => ({ date: x.date, value: 1 / x.value })) : invest.history.flatMap((x: any) => {
        const f = fund.currency === config.base ? 1 : own.get(x.date.slice(0, 7));
        return f ? [{ date: x.date, value: x.value / f }] : [];
      })) as { date: string; value: number }[];
      const stats = invest.currency === fund.currency || history.length < 3 ? null : currencyStats(history);

      let forward: number | undefined;
      let forwardStatus = "";
      if (t.mode === "covered") {
        if (invest.currency === fund.currency) return { problem: "Nothing to hedge: both sides use the same currency." };
        if (t.quote !== "") { forward = n(t.quote); forwardStatus = "User input"; }
        else if (fund.moneyRate && invest.moneyRate) {
          // Bid side: parity estimate less half the assumed spread.
          forward = estimatedForward(crossStart, fund.moneyRate.value, invest.moneyRate.value, years) * (1 - n(t.spread) / 200);
          forwardStatus = "Estimated";
        } else return { problem: "No money-market rates to estimate a forward. Enter a quote." };
      }
      const base = {
        notional: n(config.capital), equity: n(t.equity), fundingStart: fs.value, fundingEnd: fs.value, investStart: is.value, investEnd: is.value,
        borrowRate: n(t.borrowRate) / 100, plan, spread: n(t.spread) / 100, fees: n(t.fees), taxRate: n(t.taxRate) / 100, forward, baseInflation: cpi.factor,
      };
      const list = forward !== undefined ? [{ id: "base" as const, label: "Covered", move: 0 }] : invest.currency === fund.currency ? [{ id: "base" as const, label: "Same currency", move: 0 }] : scenarios(stats?.volatility ?? null, years, n(config.customMove) / 100, stats?.trend ?? null);
      const runs = list.map((s) => ({ ...s, r: evaluateCarry({ ...base, investEnd: is.value * (1 + s.move) }) }));
      const main = runs.find((r) => r.id === "base")!.r;
      return { runs, main, stats, forward, forwardStatus, crossStart, cpi, theoretical: fund.moneyRate && invest.moneyRate ? estimatedForward(crossStart, fund.moneyRate.value, invest.moneyRate.value, years) : null };
    } catch (e) {
      return { problem: (e as Error).message };
    }
  }, [config, t, fund, invest, ctx.data]);

  const ccy = config.base;
  const main = out && "main" in out ? out.main! : null;
  return (
    <div className="space-y-3">
      <Card title="Borrow here, deposit there">
        <div className="flex flex-wrap items-end gap-3">
          <Picker label="Borrow in" kind="country" value={t.funding} onChange={(v) => change({ funding: v, borrowRate: "", quote: "" })} />
          <Field label="Borrowing rate % a year"><input type="number" step="any" className="w-28" placeholder="required" value={t.borrowRate} onChange={(e) => change({ borrowRate: e.target.value })} /></Field>
          {row?.loan && <button className="btn" onClick={() => change({ borrowRate: String(+(row.loan.value * 100).toFixed(4)) })}>Use national loan average {pct(row.loan.value)} ({row.loan.period.slice(0, 7)})</button>}
          {row?.policy && <button className="btn" onClick={() => change({ borrowRate: String(+(row.policy.value * 100 + 1).toFixed(4)) })}>Use policy rate {pct(row.policy.value)} + 1%</button>}
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <Picker label="Deposit in" kind="country" value={config.dest} onChange={(v) => { set({ dest: v, rate: "" }); change({ quote: "" }); }} />
          <Field label="Deposit rate % a year"><input type="number" step="any" className="w-28" placeholder="required" value={config.rate} onChange={(e) => set({ rate: e.target.value })} /></Field>
          {invest?.depositRates[0] && <button className="btn" onClick={() => set({ rate: String(+(invest.depositRates[0].rate * 100).toFixed(4)) })}>Use {invest.depositRates[0].kind.toLowerCase()} {pct(invest.depositRates[0].rate)}</button>}
          <Field label={`Amount borrowed (${ccy} value)`}><input type="number" className="w-36" value={config.capital} onChange={(e) => set({ capital: e.target.value })} /></Field>
          <Field label={`My own margin (${config.base}), optional`}><input type="number" className="w-28" value={t.equity} onChange={(e) => change({ equity: e.target.value })} /></Field>
        </div>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <Field label="Mode"><select value={t.mode} onChange={(e) => change({ mode: e.target.value })}><option value="uncovered">Uncovered (exposed to FX)</option><option value="covered">Covered with a forward</option></select></Field>
          {t.mode === "covered" && <Field label={`Forward quote, ${fund?.currency ?? ""} per ${invest?.currency ?? ""} (optional)`}><input type="number" step="any" value={t.quote} onChange={(e) => change({ quote: e.target.value })} /></Field>}
          <Field label="Conversion spread %"><input type="number" step="any" className="w-24" value={t.spread} onChange={(e) => change({ spread: e.target.value })} /></Field>
          <Field label={`Other fees (${ccy})`}><input type="number" className="w-24" value={t.fees} onChange={(e) => change({ fees: e.target.value })} /></Field>
          <Field label="Tax on profit %"><input type="number" className="w-24" value={t.taxRate} onChange={(e) => change({ taxRate: e.target.value })} /></Field>
        </div>
      </Card>

      <State loading={ctx.loading} error={ctx.error} />
      {out && "runs" in out && out.runs!.some((r) => r.id === "trend" && r.r.profit < out.main!.profit) && <p className="rounded border border-accent/40 p-2 text-accent">The headline below holds the exchange rate still. If the recent 3-year trend continues instead, real profit is {money(out.runs!.find((r) => r.id === "trend")!.r.realProfit, ccy)}.</p>}
      {out && "problem" in out && <p role="status" className="rounded border border-accent/50 bg-accent/10 p-3">{out.problem}</p>}
      {main && out && "runs" in out && (
        <>
          <section className="rounded-lg border-2 border-accent/60 bg-panel p-4">
            <div className="grid gap-4 md:grid-cols-4">
              <div className="md:col-span-1">
                <div className="text-[11px] uppercase text-muted">Real net profit</div>
                <div className={`num text-3xl font-semibold ${tone(main.realProfit)}`}>{money(main.realProfit, ccy)}</div>
                <StatusTag status="Estimated" />
              </div>
              <div><div className="text-[11px] uppercase text-muted">Nominal net profit</div><div className={`num text-xl ${tone(main.profit)}`}>{money(main.profit, ccy)}</div></div>
              <div><div className="text-[11px] uppercase text-muted">Return on {main.returnOn === "equity" ? `my margin · ${num(n(config.capital) / n(t.equity), 1)}× leverage` : "amount borrowed"}</div><div className="num text-xl">nominal <Pct v={main.nominalReturn} /></div><div className="num">real <Pct v={main.realReturn} /></div></div>
              <div><div className="text-[11px] uppercase text-muted">Break-even move</div><div className="num text-xl">{signed(main.breakEvenMove)}</div><div className="text-[11px] text-muted">{invest.currency} vs {fund.currency}</div></div>
            </div>
          </section>
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            <Card title="The trade">
              <table className="w-full"><tbody>
                {([
                  ["Borrowed", money(main.borrowed, fund.currency)], ["Spot rate (funding per investment)", num(main.crossStart, 6)], ["Converted and deposited", money(main.principal, invest.currency)],
                  ["Investment interest", money(main.interestIncome, ccy)], ["Funding interest", money(-main.fundingCost, ccy)], ["Gross carry (no FX move)", money(main.grossCarry, ccy)],
                  ...(out.forward !== undefined ? [["Forward rate used", `${num(out.forward, 6)} (${out.forwardStatus})`], ["Forward points", num(out.forward - main.crossStart, 6)], [main.hedgeCost! >= 0 ? "Forward discount (cost of hedge)" : "Forward premium", pct(Math.abs(main.hedgeCost!))]] : [["Ending rate (base scenario)", num(main.crossEnd, 6)]]),
                  ["Repayment", money(main.repayment, fund.currency)], ["Withholding tax", money(-main.withholdingTax, ccy)], ["Tax on profit", money(-main.tax, ccy)], ["Net carry (profit)", money(main.profit, ccy)],
                ] as [string, string][]).map(([k, v]) => <tr key={k} className="border-b border-line/60"><td className="py-1 text-muted">{k}</td><td className="num py-1 text-right">{v}</td></tr>)}
              </tbody></table>
              {out.forwardStatus === "Estimated" && <p className="mt-2 text-accent">Theoretical covered-interest-parity estimate, not an executable quote. A market quote will differ, and a hedge needs a credit line or collateral.</p>}
              {out.forward === undefined && out.theoretical !== null && <p className="mt-2 text-muted">For reference, the parity-implied rate at maturity is {num(out.theoretical, 6)}: hedging at that level would remove most of the rate gap.</p>}
            </Card>
            <Card title={out.forward !== undefined ? "Outcome" : "Currency risk of the trade"}>
              <Table rows={out.runs!} rowKey={(r) => r.id} columns={[
                { key: "label", label: "Scenario" },
                { key: "move", label: "FX move", right: true, render: (r) => signed(r.move) },
                { key: "p", label: "Nominal profit", right: true, render: (r) => <span className={tone(r.r.profit)}>{money(r.r.profit, ccy)}</span> },
                { key: "rp", label: "Real profit", right: true, render: (r) => <span className={tone(r.r.realProfit)}>{money(r.r.realProfit, ccy)}</span> },
              ]} />
              {out.stats && <p className="mt-2 text-muted">{invest.currency} against {fund.currency}, historical: volatility {pct(out.stats.volatility, 1)} a year, worst 12 months {pct(out.stats.worst12m, 1)}, largest fall {pct(out.stats.maxDrawdown, 1)}.</p>}
              <p className="mt-2 text-accent">Borrowed money magnifies losses: they can exceed your margin, and lenders can demand more collateral. Margin calls are not modelled.</p>
              <p className="text-[11px] text-muted">Funding interest is simple over the term. Inflation: {out.cpi!.note} ({out.cpi!.status}).</p>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
