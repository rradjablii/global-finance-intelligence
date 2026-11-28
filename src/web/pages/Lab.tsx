import { useState } from "react";
import { api, useApp, useData, withSim } from "../lib/api.ts";
import { num, pct } from "../lib/format.ts";
import { Card, ClassBadge, Field, Page, Select, SimTag, State, Table, Tabs } from "../components/ui.tsx";
import { Chart, lineOption } from "../components/Chart.tsx";

/** `pct` fields are typed in percent and sent as fractions. */
interface F { name: string; label: string; value: string; type?: "pct" | "num" | "select" | "list" | "ccy"; options?: [string, string][]; optional?: boolean }
interface Calc { id: string; label: string; path: string; note: string; fields: F[] }

const pctF = (name: string, label: string, value: string): F => ({ name, label, value, type: "pct" });
const numF = (name: string, label: string, value: string): F => ({ name, label, value, type: "num" });
const COMPOUNDING: [string, string][] = ["simple", "annual", "semiannual", "quarterly", "monthly", "daily", "continuous"].map((x) => [x, x]);
const comp: F = { name: "compounding", label: "Compounding", value: "annual", type: "select", options: COMPOUNDING };
const carryFields = [pctF("investmentRate", "Investment rate % (foreign)", "6"), pctF("borrowingRate", "Borrowing rate % (domestic)", "3"), numF("years", "Years", "1")];

const CALCS: Calc[] = [
  { id: "deposit", label: "Deposit return", path: "deposit", note: "Net of tax and one-off fees; real return uses (1+n)/(1+i)−1.", fields: [numF("principal", "Principal", "10000"), pctF("annualRate", "Nominal rate %", "4"), numF("months", "Months", "12"), comp, pctF("taxRate", "Tax %", "0"), numF("fees", "Fees", "0"), pctF("inflation", "Inflation %", "2")] },
  { id: "convert", label: "APR / APY", path: "convertRate", note: "Converts between nominal annual rate and effective annual yield.", fields: [pctF("rate", "Rate %", "5"), comp, { name: "from", label: "Input is", value: "apr", type: "select", options: [["apr", "APR (nominal)"], ["apy", "APY (effective)"]] }] },
  { id: "loan", label: "Loan repayment", path: "loan", note: "Level monthly payments, cent rounding, final payment absorbs the residual.", fields: [numF("principal", "Principal", "100000"), pctF("annualRate", "Rate %", "6"), numF("months", "Months", "60"), numF("upfrontFees", "Upfront fees", "500")] },
  { id: "spread", label: "Rate spread", path: "spread", note: "Simplified gross spread. Not a guaranteed or arbitrage profit.", fields: [numF("principal", "Principal", "100000"), pctF("depositRate", "Deposit rate %", "5"), pctF("borrowRate", "Borrow rate %", "3"), numF("years", "Years", "1"), numF("otherCosts", "Other costs", "500"), pctF("taxRate", "Tax %", "0")] },
  { id: "fx", label: "FX exposure", path: "carry", note: "S = domestic units per 1 foreign unit. Shows the domestic return of a foreign holding when the rate moves. Domestic value = foreign amount × S.", fields: [pctF("investmentRate", "Foreign return %", "4"), numF("spot", "Spot S0", "1.10"), numF("endSpot", "End spot S1", "1.00"), { ...pctF("borrowingRate", "Funding cost % (0 = exposure only)", "0") }, numF("years", "Years", "1")] },
  { id: "carry", label: "Carry trade & break-even", path: "carry", note: "Domestic return = (1+foreign return)×(S1/S0)−1; net = domestic − borrowing − costs. S = domestic per foreign.", fields: [...carryFields, numF("spot", "Spot S0", "1.00"), numF("endSpot", "Assumed S1", "1.00"), pctF("otherCosts", "Other costs %", "0.4"), pctF("taxRate", "Tax %", "0")] },
  { id: "forward", label: "Parity forward", path: "forward", note: "F = S×(1+r_d·t)/(1+r_f·t). Theoretical, not a quote.", fields: [numF("spot", "Spot S", "1.10"), pctF("domesticRate", "Domestic rate %", "4"), pctF("foreignRate", "Foreign rate %", "2"), numF("years", "Years", "0.25")] },
  { id: "cip", label: "Covered interest parity", path: "cip", note: "Round trips using bid/ask. A positive figure is a theoretical deviation, not an executable arbitrage.", fields: [numF("spotBid", "Spot bid", "1.0999"), numF("spotAsk", "Spot ask", "1.1001"), numF("forwardBid", "Forward bid", "1.1050"), numF("forwardAsk", "Forward ask", "1.1054"), pctF("domesticDepositRate", "Dom. deposit %", "3.8"), pctF("domesticBorrowRate", "Dom. borrow %", "4.1"), pctF("foreignDepositRate", "For. deposit %", "2.0"), pctF("foreignBorrowRate", "For. borrow %", "2.3"), numF("years", "Years", "0.25"), pctF("transactionCost", "Transaction cost %", "0.02")] },
  { id: "statistics", label: "Risk & return statistics", path: "statistics", note: "Paste a price series (comma or newline separated), oldest first. VaR/ES need at least 20 returns. Optional benchmark of equal length adds correlation and regression.", fields: [{ name: "prices", label: "Prices", type: "list", value: "100,101,99,102,104,103,105,101,98,100,103,106,107,105,108,110,109,111,108,112,115,114,117,116" }, { name: "benchmark", label: "Benchmark (optional)", type: "list", value: "", optional: true }, numF("periodsPerYear", "Periods per year", "12"), pctF("riskFree", "Risk-free %", "3")] },
  { id: "montecarlo", label: "Monte Carlo (carry)", path: "montecarlo", note: "FX follows geometric Brownian motion (no jumps), seeded and reproducible. Capped at 25,000 paths.", fields: [...carryFields, pctF("fxDrift", "FX drift % p.a.", "0"), pctF("fxVolatility", "FX volatility %", "10"), pctF("otherCosts", "Other costs %", "0.4"), numF("paths", "Paths", "10000"), numF("seed", "Seed", "42")] },
  { id: "sensitivity", label: "Sensitivity & scenarios", path: "sensitivity", note: "Net carry return for combinations of FX move and investment-rate shift.", fields: [...carryFields, { name: "fxMoves", label: "FX moves %", type: "list", value: "-20,-10,-5,0,5,10" }, { name: "rateShifts", label: "Rate shifts %", type: "list", value: "-2,-1,0,1,2" }] },
];

const PERCENT_KEYS = /return|rate|volatility|spread|apy|apr|drawdown|valueatrisk|shortfall|p5|p50|p95|^mean$|probability|move|differential|deviation|cost$|result|meanreturn|alpha/i;
const PLAIN_KEYS = /spot|forward$|forwardmid|parityforward|sharpe|sortino|correlation|beta|rsquared|observations|paths|seed|totalcost|totalinterest|totalpaid|payment|^n$/i;
const human = (k: string) => k.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase());
const display = (k: string, v: any) => (v === null ? "insufficient data" : typeof v !== "number" ? String(v) : PERCENT_KEYS.test(k) && !PLAIN_KEYS.test(k) ? pct(v, 3) : num(v, 6));

export default function Lab() {
  const [tab, setTab] = useState("converter");
  const calc = CALCS.find((c) => c.id === tab);
  return (
    <Page title="Quantitative research lab" subtitle="All calculations run in the same tested engine used by the scanner.">
      <Tabs tabs={[["converter", "Currency converter"], ...CALCS.map((c) => [c.id, c.label] as [string, string]), ["backtest", "Historical backtest"]]} value={tab} onChange={setTab} />
      {calc ? <Calculator key={calc.id} calc={calc} /> : tab === "converter" ? <Converter /> : <Backtest />}
    </Page>
  );
}

function Calculator({ calc }: { calc: Calc }) {
  const [values, setValues] = useState<Record<string, string>>(Object.fromEntries(calc.fields.map((f) => [f.name, f.value])));
  const [result, setResult] = useState<any>();
  const [error, setError] = useState("");

  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const body: Record<string, unknown> = {};
    for (const f of calc.fields) {
      const raw = values[f.name].trim();
      if (f.type === "list") {
        if (!raw && f.optional) continue;
        const list = raw.split(/[\s,;]+/).filter(Boolean).map(Number);
        body[f.name] = f.name === "fxMoves" || f.name === "rateShifts" ? list.map((x) => x / 100) : list;
      } else if (f.type === "select") body[f.name] = raw;
      else if (raw !== "") body[f.name] = f.type === "pct" ? Number((Number(raw) / 100).toFixed(10)) : Number(raw);
    }
    try {
      setResult(await api(`/calc/${calc.path}`, { method: "POST", body }));
    } catch (err) {
      setResult(undefined);
      setError((err as Error).message);
    }
  };

  const scalars = result ? Object.entries(result).filter(([, v]) => v === null || typeof v !== "object") : [];
  return (
    <div className="grid xl:grid-cols-[380px_1fr] gap-3">
      <Card title="Inputs" note={calc.note}>
        <form onSubmit={run} className="grid grid-cols-2 gap-2">
          {calc.fields.map((f) => (
            <div key={f.name} className={f.type === "list" ? "col-span-2" : ""}>
              <Field label={f.label}>
                {f.type === "select" ? <Select label={f.label} value={values[f.name]} onChange={(v) => setValues({ ...values, [f.name]: v })} options={f.options!} />
                  : f.type === "list" ? <textarea rows={2} value={values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />
                  : <input type="number" step="any" value={values[f.name]} onChange={(e) => setValues({ ...values, [f.name]: e.target.value })} />}
              </Field>
            </div>
          ))}
          <button className="btn btn-primary col-span-2">Calculate</button>
        </form>
      </Card>
      <Card title="Results">
        <State error={error} />
        {!result && !error && <p className="text-muted">Enter inputs and calculate.</p>}
        {result && (
          <div className="space-y-3">
            {result.note && <p className="text-accent">{result.note}</p>}
            <dl className="grid sm:grid-cols-2 md:grid-cols-3 gap-2">
              {scalars.filter(([k]) => k !== "note").map(([k, v]) => <div key={k} className="border border-line rounded px-2 py-1"><dt className="text-[10px] uppercase text-muted">{human(k)}</dt><dd className="num text-base">{display(k, v)}</dd></div>)}
            </dl>
            {result.regression && <p>Regression: y = {num(result.regression.alpha, 6)} + {num(result.regression.beta, 4)}·x, R² = {num(result.regression.rSquared, 4)} (n = {result.regression.n})</p>}
            {result.histogram && <Chart label="Distribution of simulated returns" option={{ xAxis: { type: "category", data: result.histogram.map((h: any) => `${(h.x * 100).toFixed(1)}%`) }, yAxis: { type: "value" }, series: [{ type: "bar", barCategoryGap: 1, data: result.histogram.map((h: any) => h.count) }] }} />}
            {result.schedule && (
              <>
                <Chart label="Loan balance" height={180} option={{ xAxis: { type: "category", data: result.schedule.map((s: any) => s.period) }, yAxis: { type: "value" }, series: [{ type: "line", showSymbol: false, data: result.schedule.map((s: any) => s.balance) }] }} />
                <div className="max-h-72 overflow-y-auto">
                  <Table rows={result.schedule} rowKey={(s: any) => String(s.period)} columns={(["period", "payment", "interest", "principal", "balance"] as const).map((k) => ({ key: k, label: k, right: true, render: (s: any) => num(s[k]) }))} />
                </div>
              </>
            )}
            {result.grid && (
              <div className="overflow-x-auto">
                <table className="text-right num">
                  <thead><tr><th className="px-2 text-left text-muted">Rate shift \ FX move</th>{result.fxMoves.map((m: number) => <th key={m} className="px-3">{pct(m, 0)}</th>)}</tr></thead>
                  <tbody>{result.grid.map((row: number[], i: number) => <tr key={i}><th className="px-2 text-left">{pct(result.rateShifts[i], 1)}</th>{row.map((v, j) => <td key={j} className="px-3 py-1" style={{ background: v >= 0 ? "#3fbf8f22" : "#e5685f22" }}>{pct(v)}</td>)}</tr>)}</tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

function Converter() {
  const { meta, prefs } = useApp();
  const [amount, setAmount] = useState(1000);
  const [from, setFrom] = useState(prefs.baseCurrency);
  const [to, setTo] = useState(prefs.baseCurrency === "EUR" ? "USD" : "EUR");
  const { data, loading, error } = useData(from === to ? null : `/fx/series?base=${to}&quote=${from}`);
  const latest = data?.base === to && data?.quote === from ? data.points.at(-1) : null;
  const currencies: [string, string][] = meta.currencies.map((c: any) => [c.code, c.code]);
  return (
    <Card title="Currency converter" note="Uses the latest stored month-end mid rate. It is not a live or dealable quote and excludes spreads and fees.">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Amount"><input type="number" value={amount} onChange={(e) => setAmount(Number(e.target.value))} /></Field>
        <Field label="From"><Select label="From currency" value={from} onChange={setFrom} options={currencies} /></Field>
        <Field label="To"><Select label="To currency" value={to} onChange={setTo} options={currencies} /></Field>
      </div>
      <div className="mt-3">
        {from === to ? <p className="num text-xl">{num(amount)} {to}</p> : (
          <State loading={loading} error={error}>
            {latest ? (
              <>
                <p className="num text-xl">{num(amount)} {from} = {num(amount * latest.value)} {to}</p>
                <p className="text-muted">1 {from} = {num(latest.value, 6)} {to} · {latest.date} <ClassBadge value={latest.dataClass} /></p>
              </>
            ) : !loading && <p className="text-muted">No exchange-rate history for this pair.</p>}
          </State>
        )}
      </div>
    </Card>
  );
}

function Backtest() {
  const { meta, prefs } = useApp();
  const [f, setF] = useState({ base: "USD", foreign: "AUD", threshold: 1, switchCost: 0.2 });
  const [result, setResult] = useState<any>();
  const [error, setError] = useState("");
  const currencies: [string, string][] = meta.currencies.map((c: any) => [c.code, c.code]);
  const run = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    try {
      setResult(await api(withSim("/calc/backtest", prefs.includeSimulated), { method: "POST", body: { base: f.base, foreign: f.foreign, threshold: f.threshold / 100, switchCost: f.switchCost / 100 } }));
    } catch (err) {
      setResult(undefined);
      setError((err as Error).message);
    }
  };
  return (
    <div className="space-y-3">
      <Card title="Monthly carry strategy" note="Each month the position is held only if the rate differential PUBLISHED by that date exceeds the threshold. Revisions published later are never used. Policy rates stand in for achievable rates.">
        <form onSubmit={run} className="flex flex-wrap gap-3 items-end">
          <Field label="Funding currency"><Select label="Funding currency" value={f.base} onChange={(v) => setF({ ...f, base: v })} options={currencies} /></Field>
          <Field label="Investment currency"><Select label="Investment currency" value={f.foreign} onChange={(v) => setF({ ...f, foreign: v })} options={currencies} /></Field>
          <Field label="Entry threshold %"><input type="number" step="0.1" value={f.threshold} onChange={(e) => setF({ ...f, threshold: Number(e.target.value) })} /></Field>
          <Field label="Switching cost %"><input type="number" step="0.05" value={f.switchCost} onChange={(e) => setF({ ...f, switchCost: Number(e.target.value) })} /></Field>
          <button className="btn btn-primary">Run backtest</button>
        </form>
      </Card>
      <State error={error} />
      {result && (
        <Card title="Result" actions={<SimTag show={result.containsSimulated} />}>
          <dl className="grid grid-cols-2 md:grid-cols-5 gap-2 mb-3">
            {([["Total return", pct(result.totalReturn)], ["Annualised", pct(result.annualizedReturn)], ["Volatility", pct(result.volatility)], ["Sharpe (rf=0)", num(result.sharpe)], ["Sortino", num(result.sortino)], ["Max drawdown", pct(result.maxDrawdown)], ["VaR 95% (1M)", pct(result.valueAtRisk95)], ["Expected shortfall", pct(result.expectedShortfall95)], ["Months", String(result.months)], ["Months invested", String(result.monthsInPosition)]] as [string, string][]).map(([k, v]) => (
              <div key={k} className="border border-line rounded px-2 py-1"><dt className="text-[10px] uppercase text-muted">{k}</dt><dd className="num text-base">{v}</dd></div>
            ))}
          </dl>
          <Chart label="Strategy equity curve" option={lineOption([{ name: "Equity (start = 1)", points: result.path.map((p: any) => [p.date, +p.equity.toFixed(5)]) }])} />
        </Card>
      )}
    </div>
  );
}
