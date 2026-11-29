import { useMemo } from "react";
import { Link } from "react-router";
import { evaluateDeposit, scenarios, sensitivityList, sensitivityMatrix, type DepositResult } from "../../../core/realreturn.ts";
import { addMonths } from "../../../core/accrual.ts";
import { Card, Field, ScorePill, Table } from "../../components/ui.tsx";
import { Chart } from "../../components/Chart.tsx";
import { num, pct, signed } from "../../lib/format.ts";
import { buildCase, n, today, type Config } from "./model.ts";
import { Methodology, money, Pct, Picker, StatusTag, tone } from "./parts.tsx";

const show = (d: any) => (d.value === null ? "—" : d.unit === "rate" ? pct(d.value) : d.unit === "percent" ? `${num(d.value, 2)}%` : num(d.value, 2));

export default function RealReturn({ config, set, ctx, dest }: { config: Config; set: (p: Partial<Config>) => void; ctx: any; dest: any }) {
  const built = useMemo(() => {
    try {
      const b = buildCase(config, ctx, dest, config.rate);
      if (!b.case) return { ...b, runs: [] as { id: string; label: string; move: number; result: DepositResult }[] };
      const base = evaluateDeposit(b.case);
      // With a past period, a hedge or one currency there is only one outcome.
      const list = b.endSpotKnown ? [{ id: "base" as const, label: b.case.forward !== undefined ? "Hedged" : "Outcome", move: 0 }] : scenarios(dest.stats?.volatility ?? null, base.years, n(config.customMove) / 100, dest.stats?.trend ?? null);
      const runs = list.map((s) => ({ ...s, result: b.endSpotKnown ? base : evaluateDeposit({ ...b.case!, spotEnd: b.case!.spotStart * (1 + s.move) }) }));
      return { ...b, runs };
    } catch (e) {
      return { case: null, problem: (e as Error).message, assumptions: [], warnings: [], endSpotKnown: false, runs: [] };
    }
  }, [config, ctx, dest]);

  const main = built.runs.find((r) => r.id === "base")?.result;
  const trend = built.runs.find((r) => r.id === "trend");
  const ccy = config.base;
  const same = dest.currency === ccy;

  return (
    <div className="min-w-0 space-y-3">
      <Card title="Where the money goes">
        <div className="flex flex-wrap items-end gap-3">
          <Picker label="Deposit in" kind="country" value={config.dest} onChange={(v) => set({ dest: v, rate: "", forwardQuote: "" })} />
          <Field label={`Deposit rate % a year (${dest.currency})`}><input type="number" step="any" className="w-32" value={config.rate} onChange={(e) => set({ rate: e.target.value })} placeholder="required" /></Field>
          {dest.depositRates.length > 0 && (
            <Field label="Use a published deposit rate">
              <select className="max-w-md" value="" onChange={(e) => { const r = dest.depositRates[Number(e.target.value)]; if (r) set({ rate: String(+(r.rate * 100).toFixed(4)) }); }}>
                <option value="">Choose…</option>
                {dest.depositRates.map((r: any, i: number) => <option key={i} value={i}>{pct(r.rate)} · {r.kind}: {r.label}{r.promotional ? " (promo)" : ""}</option>)}
              </select>
            </Field>
          )}
        </div>
        {!dest.depositRates.length && <p className="mt-2 text-accent">No published deposit rate is loaded for {dest.name}. Enter the rate your bank offers.</p>}
        {dest.depositRates.length > 0 && <p className="mt-2 text-[11px] text-muted">A national average or advertised offer may not be available to you. Policy rates are never used as deposit rates.</p>}
      </Card>

      {built.problem && <p role="status" className="rounded border border-accent/50 bg-accent/10 p-3">{built.problem}</p>}

      {main && (
        <>
          <section className="rounded-lg border-2 border-accent/60 bg-panel p-4" aria-live="polite">
            <div className="grid gap-4 md:grid-flow-col md:auto-cols-fr">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-muted">Real net profit (purchasing power){built.runs.length > 1 ? ", if the exchange rate does not move" : ""}</div>
                <div className={`num text-3xl font-semibold ${tone(main.realProfit)}`}>{money(main.realProfit, ccy)}</div>
                <div className="text-muted">{main.realReturn === null ? "Inflation unavailable" : <>real return <Pct v={main.realReturn} /> over {num(main.years * 12, 1)} months</>} <StatusTag status={built.case && built.endSpotKnown && config.maturity <= today() ? "Historical" : "Estimated"} /></div>
              </div>
              {trend && trend.move < 0 && <Metric label="If the recent trend continues" value={<span className={tone(trend.result.realProfit)}>{money(trend.result.realProfit, ccy)}</span>} sub={<>{dest.currency} {signed(trend.move)} over the term</>} />}
              <Metric label="Real, a year" value={<Pct v={main.annualizedReal} />} sub="annualised" />
              <Metric label="Nominal net profit" value={<span className={tone(main.nominalProfit)}>{money(main.nominalProfit, ccy)}</span>} sub={<>before inflation: <Pct v={main.nominalReturn} /></>} />
              <Metric label="Break-even rate move" value={same ? "—" : signed(main.breakEvenMove)} sub={same ? "no currency risk" : <>for real terms: {signed(main.realBreakEvenMove)}</>} />
            </div>
            {built.runs.length > 1 && (
              <div className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-5">
                {built.runs.map((r) => (
                  <div key={r.id} className="rounded border border-line px-2 py-1">
                    <div className="text-[10px] uppercase text-muted">{r.label}</div>
                    <div className={`num font-semibold ${tone(r.result.realProfit ?? r.result.nominalProfit)}`}>{money(r.result.realProfit, ccy)}</div>
                    <div className="text-[11px] text-muted">{dest.currency} {signed(r.move)} · nominal {pct(r.result.nominalReturn)}</div>
                  </div>
                ))}
              </div>
            )}
          </section>
          {built.warnings.length > 0 && <ul className="rounded border border-accent/40 p-2 pl-6 text-accent list-disc">{built.warnings.map((w) => <li key={w}>{w}</li>)}</ul>}
        </>
      )}

      {main && built.case && <Breakdown built={built} main={main} config={config} dest={dest} />}
      <CurrencyRisk config={config} dest={dest} ctx={ctx} main={main} />
      {main && built.case && <Sensitivity c={built.case} />}
      <CountryRisk dest={dest} />
      <Methodology />
    </div>
  );
}

const Metric = ({ label, value, sub }: { label: string; value: any; sub: any }) => (
  <div><div className="text-[11px] uppercase tracking-wider text-muted">{label}</div><div className="num text-xl font-semibold">{value}</div><div className="text-[11px] text-muted">{sub}</div></div>
);

function Breakdown({ built, main, config, dest }: { built: any; main: DepositResult; config: Config; dest: any }) {
  const ccy = config.base;
  const fx = dest.currency;
  const lines: [string, string][] = [
    ["Initial investment", money(main.initialCapital, ccy)],
    [`Conversion rate (${ccy} per ${fx})`, num(main.spotStart, 6)],
    ["Foreign principal after entry costs", money(main.foreignPrincipal, fx)],
    ["Gross interest", money(main.grossInterest, fx)],
    ["Tax withheld at source", money(-main.withholdingTax, fx)],
    ["Foreign fees", money(-main.foreignFees, fx)],
    ["Final foreign balance", money(main.foreignEndBalance, fx)],
    ["Ending exchange rate", `${num(main.spotEnd, 6)}${main.hedged ? " (forward)" : ""}`],
    ["Additional home tax", money(-main.additionalTax, ccy)],
    ["Final value", money(main.finalValue, ccy)],
    ["Nominal net profit", money(main.nominalProfit, ccy)],
    ["Your inflation over the term", main.baseInflation === null ? "unavailable" : pct(main.baseInflation)],
    ["Real net profit", money(main.realProfit, ccy)],
    ["Real return, annualised", pct(main.annualizedReal)],
    [`Local real return (in ${fx})`, pct(main.localRealReturn)],
    ["Break-even ending rate", main.breakEvenSpot === null ? "—" : num(main.breakEvenSpot, 6)],
    ["Rate needed to keep purchasing power", main.realBreakEvenSpot === null ? "—" : num(main.realBreakEvenSpot, 6)],
  ];
  const d = main.decomposition;
  const parts: [string, number][] = [["Interest", d.interest], ["Currency", d.currency], ["Taxes", d.taxes], ["Costs", d.costs], ["Nominal profit", main.nominalProfit], ...(main.realProfit === null ? [] : [["Inflation", main.realProfit - main.nominalProfit] as [string, number], ["Real profit", main.realProfit] as [string, number]])];

  const start = built.case.spotStart;
  const total = main.timeline.length - 1 || 1;
  // Illustrative path: the exchange rate moves steadily from start to end.
  const path = main.timeline.map((t, i) => [t.date, +(t.balance * (start + ((main.spotEnd - start) * i) / total)).toFixed(2)]);

  return (
    <>
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <Card title="Step by step">
          <table className="w-full"><tbody>{lines.map(([k, v]) => <tr key={k} className="border-b border-line/60"><td className="py-1 text-muted">{k}</td><td className="num py-1 text-right">{v}</td></tr>)}</tbody></table>
        </Card>
        <div className="min-w-0 space-y-3">
          <Card title={`Profit decomposition (${ccy})`} note="Interest and withholding are valued at the starting rate; Currency is the effect of the rate change on the final balance.">
            <Chart label="Profit decomposition" height={220} option={{ xAxis: { type: "category", data: parts.map((x) => x[0]), axisLabel: { color: "#8793aa", interval: 0, rotate: 30 } }, yAxis: { type: "value" }, series: [{ type: "bar", data: parts.map(([, v]) => ({ value: +v.toFixed(2), itemStyle: { color: v >= 0 ? "#3fbf8f" : "#e5685f" } })) }] }} />
          </Card>
          <Card title={`Value over time (${ccy}) · estimated path`} note="Deposit balance converted along a straight line between the starting and ending rates, before exit costs and home tax.">
            <Chart label="Investment value over time" height={180} option={{ xAxis: { type: "time" }, yAxis: { type: "value", scale: true }, series: [{ type: "line", showSymbol: false, data: path }] }} />
          </Card>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <Card title="Scenarios: nominal vs real return">
          <Chart label="Nominal and real return by scenario" height={220} option={{ legend: {}, xAxis: { type: "category", data: built.runs.map((r: any) => r.label), axisLabel: { color: "#8793aa", interval: 0, width: 90, overflow: "break" } }, yAxis: { type: "value", name: "%" }, series: [{ name: "Nominal", type: "bar", data: built.runs.map((r: any) => +(r.result.nominalReturn * 100).toFixed(2)) }, { name: "Real", type: "bar", data: built.runs.map((r: any) => (r.result.realReturn === null ? null : +(r.result.realReturn * 100).toFixed(2))) }] }} />
        </Card>
        <Card title="Assumptions used">
          <table className="w-full"><tbody>{built.assumptions.map((a: any) => (
            <tr key={a.label} className="border-b border-line/60 align-top"><td className="py-1 pr-2">{a.label}<div className="text-[11px] text-muted">{a.source}{a.date ? ` · ${a.date}` : ""}</div></td><td className="num py-1 text-right whitespace-nowrap">{a.value}<div><StatusTag status={a.status} /></div></td></tr>
          ))}</tbody></table>
        </Card>
      </div>
    </>
  );
}

function CurrencyRisk({ config, dest, ctx, main }: { config: Config; dest: any; ctx: any; main?: DepositResult }) {
  const s = dest.stats;
  const inflationSeries = [ctx.base.cpi, dest.cpi].map((c: any, i: number) => {
    const name = i ? dest.name : ctx.base.cpiArea;
    return [
      { name: `${name} (historical)`, type: "line", showSymbol: false, data: c.annual.slice(-60).map((x: any) => [x.period, +(x.value * 100).toFixed(2)]) },
      { name: `${name} (forecast)`, type: "line", lineStyle: { type: "dashed" }, data: c.forecasts.map((x: any) => [`${x.year}-12-31`, +(x.value * 100).toFixed(2)]) },
    ];
  }).flat();
  const diff = dest.cpi.latest && ctx.base.cpi.latest ? dest.cpi.latest.value - ctx.base.cpi.latest.value : null;
  return (
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
      <Card title={dest.currency === config.base ? "Currency risk" : `Currency risk: ${dest.currency} in ${config.base} · historical`}>
        {dest.currency === config.base ? <p className="text-muted">The deposit is in your own currency.</p> : !s ? <p className="text-accent">Not enough exchange-rate history.</p> : (
          <>
            <dl className="grid grid-cols-3 gap-2 md:grid-cols-6">
              {s.changes.map((c: any) => <div key={c.label} className="rounded border border-line px-2 py-1"><dt className="text-[10px] uppercase text-muted">{c.label}</dt><dd className={`num ${tone(c.change)}`}>{signed(c.change)}</dd></div>)}
            </dl>
            <p className="mt-2">Volatility <b>{pct(s.volatility, 1)}</b> a year · worst 12 months <b>{pct(s.worst12m, 1)}</b> · largest fall since 2016 <b>{pct(s.maxDrawdown, 1)}</b></p>
            <p className="text-muted">Correlation of monthly moves with USD {num(dest.correlation.usd, 2)} and EUR {num(dest.correlation.eur, 2)} (both measured in {config.base}). Inflation gap vs you: {diff === null ? "—" : `${signed(diff)} a year`}.{main?.breakEvenMove != null && ` This investment loses money if ${dest.currency} falls more than ${pct(-main.breakEvenMove, 1)}.`}</p>
            <Chart label="Exchange rate history" height={170} option={{ xAxis: { type: "time" }, yAxis: { type: "value", scale: true }, series: [{ type: "line", showSymbol: false, data: dest.history.map((x: any) => [x.date, +x.value.toPrecision(6)]) }] }} />
            <div className="text-[11px] uppercase text-muted">Fall from previous peak</div>
            <Chart label="Currency drawdown" height={120} option={{ xAxis: { type: "time" }, yAxis: { type: "value" }, series: [{ type: "line", showSymbol: false, areaStyle: {}, color: "#e5685f", data: s.drawdowns.map((x: any) => [x.date, +(x.value * 100).toFixed(2)]) }] }} />
          </>
        )}
      </Card>
      <Card title="Inflation, year on year" note={`Solid: published index (BIS; latest ${ctx.base.cpi.latest?.period.slice(0, 7) ?? "—"} for you, ${dest.cpi.latest?.period.slice(0, 7) ?? "—"} for ${dest.name}). Dashed: IMF forecasts.`}>
        <Chart label="Inflation comparison" height={300} option={{ legend: {}, xAxis: { type: "time" }, yAxis: { type: "value", name: "%" }, series: inflationSeries }} />
      </Card>
    </div>
  );
}

function Sensitivity({ c }: { c: Parameters<typeof evaluateDeposit>[0] }) {
  const MOVES = [-0.3, -0.2, -0.1, -0.05, 0, 0.05, 0.1];
  const SHIFTS = [-0.04, -0.02, 0, 0.02, 0.05, 0.1];
  const RATES = [-0.05, -0.02, 0, 0.02, 0.05];
  const data = useMemo(() => {
    const unhedged = { ...c, forward: undefined };
    const rates = RATES.map((d) => MOVES.map((m) => evaluateDeposit({ ...unhedged, spotEnd: c.spotStart * (1 + m), plan: { ...c.plan, annualRate: c.plan.annualRate + d } }).realReturn));
    const terms = c.plan.earlyWithdrawal ? [] : [3, 6, 12, 24, 36].map((months) => {
      const maturity = addMonths(c.plan.start, months);
      const years = months / 12;
      const annual = (f: number | null, was: number) => (f === null ? null : Math.pow(Math.pow(f, 1 / was), years));
      const was = evaluateDeposit(c).years;
      const r = evaluateDeposit({ ...c, forward: undefined, plan: { ...c.plan, maturity, rateChanges: [] }, baseInflation: annual(c.baseInflation, was), localInflation: annual(c.localInflation, was) });
      return { months, nominal: r.nominalReturn, real: r.realReturn, annual: r.annualizedReal };
    });
    return { matrix: sensitivityMatrix(unhedged, MOVES, SHIFTS), rates, list: sensitivityList(c), terms };
  }, [c]);

  const grid = (rows: (number | null)[][], rowLabels: string[], colLabels: string[], corner: string) => (
    <div className="overflow-x-auto">
      <table className="num w-full text-right">
        <thead><tr><th className="px-2 text-left text-[10px] uppercase text-muted">{corner}</th>{colLabels.map((l) => <th key={l} className="px-2 text-[11px]">{l}</th>)}</tr></thead>
        <tbody>{rows.map((row, i) => <tr key={rowLabels[i]}><th className="px-2 text-left text-[11px]">{rowLabels[i]}</th>{row.map((v, j) => <td key={j} className="px-2 py-1" style={{ background: v === null ? undefined : v >= 0 ? `rgba(63,191,143,${Math.min(0.5, 0.08 + v * 1.5)})` : `rgba(229,104,95,${Math.min(0.5, 0.08 - v * 1.5)})` }}>{pct(v, 1)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );

  return (
    <>
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <Card title="Real return: currency move × your inflation" note="Unhedged. Columns shift your annual inflation from the assumption used above.">
          {grid(data.matrix, MOVES.map((m) => signed(m)), SHIFTS.map((s) => `${s >= 0 ? "+" : ""}${(s * 100).toFixed(0)}pp`), "Currency ↓ / inflation →")}
        </Card>
        <Card title="Real return: deposit rate × currency move">
          {grid(data.rates, RATES.map((d) => pct(c.plan.annualRate + d, 1)), MOVES.map((m) => `${(m * 100).toFixed(0)}%`), "Rate ↓ / currency →")}
        </Card>
      </div>
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <Card title="One change at a time">
          <Table rows={data.list} rowKey={(r) => r.label} columns={[
            { key: "label", label: "Change" },
            { key: "real", label: "Real return", right: true, render: (r) => <Pct v={r.realReturn} /> },
            { key: "change", label: "Difference", right: true, render: (r) => signed(r.change) },
          ]} />
        </Card>
        <Card title="Different durations" note="Same rate, exchange rate unchanged, same annual inflation.">
          <Table rows={data.terms} rowKey={(r) => String(r.months)} empty="Not shown for early withdrawal." columns={[
            { key: "months", label: "Months", render: (r) => r.months },
            { key: "n", label: "Nominal", right: true, render: (r) => <Pct v={r.nominal} /> },
            { key: "r", label: "Real", right: true, render: (r) => <Pct v={r.real} /> },
            { key: "a", label: "Real a year", right: true, render: (r) => <Pct v={r.annual} /> },
          ]} />
        </Card>
      </div>
    </>
  );
}

function CountryRisk({ dest }: { dest: any }) {
  const r = dest.risk;
  return (
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-[1fr_2fr]">
      <Card title={`Country risk: ${dest.name}`} note="Score: internal research metric, 0–100, higher is safer. Weights and bounds are in the methodology document. Not a credit rating.">
        <p>Country score <ScorePill score={r.countryScore} /> <span className="text-muted">confidence {r.confidence}</span></p>
        <ul className="mt-1">{r.components.map((c: any) => <li key={c.label} className="flex justify-between border-b border-line/60 py-0.5"><span className="text-muted">{c.label} ({c.weight}%)</span><span className="num">{c.score ?? "no data"}{c.score !== null && c.partial && <span className="ml-1 text-[10px] text-accent">partial data</span>}</span></li>)}</ul>
        <p className="mt-2">Banks: {r.bankScore === null ? "none can be scored" : <>average stability <ScorePill score={r.bankScore} /> across {r.banksScored}</>}</p>
        <p>Exchange-rate regime: {r.regime ?? "not recorded"} <span className="text-[11px] text-muted">(descriptive, unverified)</span></p>
        <p className="mt-2">Deposit insurance: {r.insurance ? <>{r.insurance.scheme}, {r.insurance.limit ? <b>{num(r.insurance.limit, 0)} {r.insurance.currency}</b> : "limit not recorded"} <a className="underline" href={r.insurance.url} target="_blank" rel="noreferrer">official site</a>{r.insurance.checked && <span className="text-muted"> · checked {r.insurance.checked}</span>}</> : <span className="text-accent">no verified scheme recorded</span>}</p>
        <p className="mt-2 text-muted">Capital controls, convertibility, political and regulatory risk are <b>not measured</b>. Check the IMF's <a className="underline" href="https://www.elibrary-areaer.imf.org" target="_blank" rel="noreferrer">exchange-restrictions report (AREAER)</a> and the destination central bank.</p>
        <Link className="text-accent underline" to={`/countries/${dest.iso3}`}>Full country profile →</Link>
      </Card>
      <Card title="Indicators and data quality">
        <Table rows={dest.indicators} rowKey={(d: any) => d.label} columns={[
          { key: "label", label: "Indicator" },
          { key: "value", label: "Value", right: true, render: show },
          { key: "date", label: "Observed", render: (d: any) => d.date ?? "—" },
          { key: "frequency", label: "Frequency" },
          { key: "status", label: "Status", render: (d: any) => <StatusTag status={d.status} stale={d.stale} /> },
          { key: "source", label: "Source", render: (d: any) => (d.url ? <a className="underline" href={d.url} target="_blank" rel="noreferrer">{d.source}</a> : d.source) },
        ]} />
      </Card>
    </div>
  );
}
