import { useState } from "react";
import { useApp, useData } from "../lib/api.ts";
import { num, pct, signed } from "../lib/format.ts";
import { Card, Empty, Field, Page, SaveButton, ScorePill, Select, SimTag, State, Tabs } from "../components/ui.tsx";

const TABS: [string, string][] = [
  ["riskAdjusted", "Best risk-adjusted"], ["highestReturn", "Highest return"], ["lowestRisk", "Lowest risk"], ["deposits", "Best deposits"],
  ["borrowing", "Borrowing markets"], ["spreads", "Rate spreads"], ["carry", "Carry trades"], ["cip", "Covered parity"],
];
const EXPLAIN: Record<string, string> = {
  riskAdjusted: "Net annual return minus a stated risk penalty (currency, bank, country, protection).",
  highestReturn: "Net annual return after fees, tax and conversion costs. Says nothing about risk.",
  lowestRisk: "Smallest risk penalty. Only items whose bank and country can be scored.",
  deposits: "Insured, non-promotional deposits at banks scoring at least 50, by risk-adjusted return.",
  borrowing: "Effective annual cost including fees, plus a currency penalty when the loan is in another currency.",
  spreads: "Deposit net return minus borrowing cost. A theoretical spread, NOT arbitrage profit.",
  carry: "Fund in your base currency, invest at another policy rate, unhedged. Ranked by return per unit of volatility after repeating any adverse 36-month currency trend.",
  cip: "Parity deviations after bid/ask and costs. Theoretical only — not executable opportunities.",
};

function metrics(o: any): [string, string][] {
  if (o.kind === "deposit") return [["Net p.a.", pct(o.netReturn)], ["Risk-adjusted", pct(o.riskAdjusted)], ["Risk penalty", pct(o.riskPenalty)], ["FX vol", pct(o.fxVolatility, 1)], ["Eligibility", o.eligibility.replace("_", " ")]];
  if (o.kind === "borrow") return [["Effective cost", pct(o.effectiveCost)], ["Risk-adjusted", pct(o.riskAdjustedCost)], ["Headline", pct(o.headlineRate)], ["Monthly", o.monthlyPayment === null ? "—" : `${num(o.monthlyPayment)} ${o.currency}`], ["Eligibility", o.eligibility.replace("_", " ")]];
  if (o.kind === "spread") return [["Spread p.a.", pct(o.spread)], ["Deposit", pct(o.depositReturn)], ["Borrow cost", pct(o.borrowCost)]];
  if (o.kind === "carry") return [["Net 1Y (flat FX)", pct(o.netReturn)], ["If adverse trend repeats", pct(o.trendAdjusted)], ["FX trend p.a.", signed(o.fxTrend)], ["Differential", pct(o.interestDifferential)], ["Break-even move", signed(o.breakEvenMove)], ["Break-even rate", `${num(o.breakEvenSpot, 5)} ${o.quotation}`], ["Volatility", pct(o.volatility, 1)], ["Max drawdown", pct(o.maxDrawdown, 1)], ["−10% stress", pct(o.stress.down10)], ["Worst 12M replay", pct(o.stress.worstHistorical)], ["Carry / risk", num(o.carryToRisk)]];
  return [["Annualised deviation", pct(o.annualizedReturn, 3)], ["Forward vs parity", signed(o.forwardDeviation)], ["Quoted forward", num(o.quotedForwardMid, 5)], ["Parity forward", num(o.parityForward, 5)]];
}

export default function Opportunities() {
  const { meta, prefs } = useApp();
  const [a, setA] = useState({ ...prefs, hedge: false, eligibleOnly: false, maxMaturityMonths: 24, fxCost: 0.002, fundingMargin: 0.01 });
  const [applied, setApplied] = useState(a);
  const [tab, setTab] = useState("riskAdjusted");
  const params = new URLSearchParams(Object.entries(applied).map(([k, v]) => [k, String(v)]));
  const { data, loading, error } = useData(`/opportunities?${params}`);
  const set = (patch: Partial<typeof a>) => setA({ ...a, ...patch });
  const percent = (key: "taxRate" | "fxCost" | "fundingMargin", label: string) => (
    <Field label={label}><input type="number" step="0.1" min={0} className="w-24" value={+(a[key] * 100).toFixed(4)} onChange={(e) => set({ [key]: Number(e.target.value) / 100 })} /></Field>
  );
  const list = data?.rankings[tab] ?? [];

  return (
    <Page title="Opportunity scanner" subtitle="Research estimates under your assumptions. Nothing here is an offer, advice or a guaranteed profit.">
      <Card title="Assumptions">
        <form className="flex flex-wrap gap-3 items-end" onSubmit={(e) => { e.preventDefault(); setApplied(a); }}>
          <Field label="Base currency"><Select label="Base currency" value={a.baseCurrency} onChange={(v) => set({ baseCurrency: v })} options={meta.currencies.map((c: any) => [c.code, c.code])} /></Field>
          <Field label="Residence"><Select label="Residence" value={a.residence} onChange={(v) => set({ residence: v })} options={meta.countries.map((c: any) => [c.iso3, c.name])} /></Field>
          <Field label="Customer"><Select label="Customer type" value={a.customerType} onChange={(v) => set({ customerType: v as any })} options={[["individual", "Individual"], ["business", "Business"]]} /></Field>
          <Field label="Amount (base)"><input type="number" min={1} className="w-32" value={a.amount} onChange={(e) => set({ amount: Number(e.target.value) })} /></Field>
          <Field label="Max months"><input type="number" min={1} max={600} className="w-20" value={a.maxMaturityMonths} onChange={(e) => set({ maxMaturityMonths: Number(e.target.value) })} /></Field>
          {percent("taxRate", "Tax on interest %")}
          {percent("fxCost", "FX cost each way %")}
          {percent("fundingMargin", "Funding margin %")}
          <label className="flex items-center gap-1.5 pb-1.5"><input type="checkbox" checked={a.hedge} onChange={(e) => set({ hedge: e.target.checked })} />Hedge FX</label>
          <label className="flex items-center gap-1.5 pb-1.5"><input type="checkbox" checked={a.eligibleOnly} onChange={(e) => set({ eligibleOnly: e.target.checked })} />Confirmed eligibility only</label>
          <button className="btn btn-primary">Scan</button>
        </form>
      </Card>
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      <p className="text-muted">{EXPLAIN[tab]}</p>
      <State loading={loading} error={error}>
        {data && (
          <>
            {["riskAdjusted", "lowestRisk", "deposits"].includes(tab) && <p className="text-[11px] text-muted">Only items that can be risk-scored appear here. A bank deposit needs public financials covering at least 60% of the stability model; Australian regulatory data does not, so those products appear under Highest return only.</p>}
            {!list.length && <Card><Empty>
              {tab === "cip" ? "Covered parity needs dealable forward quotes. No free public source exists, so nothing is shown. Use the lab calculator with quotes from your bank or data provider."
                : `No result meets the criteria with the available data${tab === "carry" ? ": no covered currency's rate exceeds your funding cost" : ""}.`}
            </Empty></Card>}
            <ol className="space-y-2">
              {list.map((o: any, i: number) => (
                <li key={o.id} className="bg-panel border border-line rounded-lg p-3">
                  <div className="flex flex-wrap items-start gap-3">
                    <span className="text-accent num text-lg w-7">{i + 1}</span>
                    <div className="flex-1 min-w-[220px]">
                      <div className="font-semibold">{o.title}</div>
                      <div className="text-muted text-[11px] flex flex-wrap gap-x-3 items-center">
                        {o.countryName && <span>{o.countryName} · {o.currency}{o.months ? ` · ${o.months}M` : ""}</span>}
                        {o.bankScore !== undefined && <span>bank <ScorePill score={o.bankScore} /></span>}
                        {o.countryScore !== undefined && <span>country <ScorePill score={o.countryScore} /></span>}
                        <span>data confidence {Math.round(o.confidence * 100)}%</span>
                        <SimTag show={o.containsSimulated} />
                      </div>
                    </div>
                    <dl className="flex flex-wrap gap-x-5 gap-y-1">
                      {metrics(o).map(([k, v]) => <div key={k}><dt className="text-[10px] uppercase text-muted">{k}</dt><dd className="num font-medium">{v}</dd></div>)}
                    </dl>
                    <SaveButton type="opportunity" id={o.id} label={o.title} snapshot={{ ...o, assumptions: data.assumptions }} />
                  </div>
                  <details className="mt-1">
                    <summary className="cursor-pointer text-info">Why is this ranked here?</summary>
                    <ul className="list-disc pl-5 mt-1">{o.why.map((w: string) => <li key={w}>{w}</li>)}</ul>
                    {o.warnings.length > 0 && <ul className="list-disc pl-5 mt-1 text-accent">{o.warnings.map((w: string) => <li key={w}>{w}</li>)}</ul>}
                  </details>
                </li>
              ))}
            </ol>
            <details className="text-muted">
              <summary className="cursor-pointer">{data.excluded.length} products excluded, with reasons</summary>
              <ul className="pl-4">{data.excluded.map((x: any) => <li key={x.productId + x.reason}>{x.name} — {x.reason}</li>)}</ul>
            </details>
          </>
        )}
      </State>
    </Page>
  );
}
