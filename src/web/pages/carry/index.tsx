import { useState } from "react";
import { useSearchParams } from "react-router";
import { Card, Empty, Page, State, Table, Tabs } from "../../components/ui.tsx";
import { Chart } from "../../components/Chart.tsx";
import { useApp, useData } from "../../lib/api.ts";
import { pct } from "../../lib/format.ts";
import { countryOf, currencyOf } from "../../../shared/currencies.ts";
import { breakdownRows, flagOf, KindTag, OpportunityCard, RiskBadge } from "./Opportunity.tsx";
import { money, Picker, tone } from "./parts.tsx";
import { loadScenario, saveScenario, scanPath, type MyScenario } from "./scenario.ts";
import Advanced from "./Advanced.tsx";

const TABS: [string, string][] = [["best", "Best opportunities"], ["compare", "Compare"], ["scenario", "My scenario"]];
const OLD = ["advanced", "deposit", "carry", "rates"];
const RISK_LABEL = { low: "low", moderate: "moderate", high: "high", very_high: "very high" };

export default function CarryPage() {
  const { prefs } = useApp();
  const [params, setParams] = useSearchParams();
  const requested = params.get("tab") ?? "best";
  // Links to the earlier tools keep working.
  const advanced = OLD.includes(requested);
  const tab = TABS.some(([id]) => id === requested) ? requested : "best";
  const [scenario, setScenario] = useState<MyScenario>(() => loadScenario(prefs.baseCurrency, prefs.residence, prefs.amount));
  const [picked, setPicked] = useState<string[]>([]);
  const [open, setOpen] = useState("");
  const scan = useData(advanced ? null : scanPath(scenario));
  const go = (t: string) => setParams({ tab: t }, { replace: true });

  if (advanced)
    return (
      <Page title="Advanced tools" actions={<button className="btn" onClick={() => go("best")}>← Back to opportunities</button>}>
        <Advanced />
      </Page>
    );

  const data = scan.data;
  const base = data?.inputs.base ?? scenario.base;
  const all: any[] = data ? [...data.own.offers, ...data.borrowed.offers, ...data.own.leads, ...data.borrowed.leads, ...data.misses] : [];
  const card = (o: any, rank?: number) => (
    <OpportunityCard key={o.id} o={o} base={base} rank={rank} open={open === o.id} onToggle={() => setOpen(open === o.id ? "" : o.id)}
      selected={picked.includes(o.id)} onSelect={() => setPicked((p) => (p.includes(o.id) ? p.filter((x) => x !== o.id) : [...p.slice(-3), o.id]))} />
  );

  return (
    <Page title="Where can your money earn more?" subtitle="Deposits and borrow-and-deposit trades found and calculated for you: after currency, costs and inflation. Research, not advice or a guarantee."
      actions={<button className="cursor-pointer text-muted underline hover:text-accent" onClick={() => go("advanced")}>Advanced tools</button>}>
      <Tabs tabs={TABS.map(([id, l]) => [id, id === "compare" && picked.length ? `${l} (${picked.length})` : l])} value={tab} onChange={go} />
      <p className="text-muted">
        {countryOf(scenario.residence)?.flag} Living in <b className="text-ink">{countryOf(scenario.residence)?.name}</b> · measuring in <b className="text-ink">{currencyOf(scenario.base)?.code}</b> · {money(scenario.capital, scenario.base)} of your money · {scenario.months} months · up to {RISK_LABEL[scenario.risk]} risk.{" "}
        <button className="cursor-pointer text-accent underline" onClick={() => go("scenario")}>Change</button>
      </p>

      {tab === "scenario" && <ScenarioForm value={scenario} onSave={(s) => { setScenario(s); saveScenario(s); setPicked([]); go("best"); }} />}
      {tab !== "scenario" && <State loading={scan.loading} error={scan.error} />}
      {tab !== "scenario" && !data && !scan.error && <p className="text-muted">Searching and calculating…</p>}
      {tab === "best" && data && <Best data={data} card={card} base={base} />}
      {tab === "compare" && data && <Compare base={base} chosen={picked.length ? picked.map((id) => all.find((o) => o.id === id)).filter(Boolean) : all.slice(0, 3)} auto={!picked.length} />}
    </Page>
  );
}

function Best({ data, card, base }: { data: any; card: (o: any, rank?: number) => any; base: string }) {
  const c = data.coverage;
  const bestOwn = data.own.offers.find((o: any) => o.realProfit > 0);
  const bestLoan = data.borrowed.offers[0];
  const headline = (title: string, o: any, none: string) => (
    <div className="rounded-lg border-2 border-accent/60 bg-panel p-4">
      <div className="text-[11px] uppercase tracking-wider text-muted">{title}</div>
      {o ? (
        <>
          <div className={`num text-3xl font-semibold ${tone(o.realProfit)}`}>+{money(o.realProfit, base)}</div>
          <div>{o.loan && <>{flagOf(o.loan.country)} borrow {o.loan.currency} at {pct(o.loan.rate)} → </>}{flagOf(o.deposit.country)} {o.deposit.provider}, {o.deposit.currency} {pct(o.deposit.rate)}</div>
          <div className="mt-1 flex flex-wrap items-center gap-2"><RiskBadge level={o.risk.level} /><span className="text-[11px] text-muted">real, after inflation, cautious estimate</span></div>
        </>
      ) : <p className="mt-1">{none}</p>}
    </div>
  );
  const closest = data.misses[0];
  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-2">
        {headline("Best use of your own money", bestOwn, data.own.excludedByRisk ? "Nothing within your risk limit keeps pace with inflation. Raising the limit shows more." : "No published offer keeps pace with inflation after costs.")}
        {headline("Best use of borrowed money", bestLoan, !c.offerCombinations
          ? "No published loan offer is open to you. The banks connected here require residency, or none fits your limits."
          : c.profitableOfferCombinations
          ? "Profitable combinations exist, but all are above your risk limit."
          : `No. None of ${c.offerCombinations} combinations of published loan and deposit offers makes money after costs and inflation.${closest ? ` The closest loses ${money(-closest.realProfit, base)}.` : ""}`)}
      </div>

      <details className="rounded border border-line p-2 text-[12px]">
        <summary className="cursor-pointer text-muted">What was searched, and its limits</summary>
        <p className="mt-1">{c.depositSources} deposit sources in {c.depositCountries} countries ({c.depositOffers} published offers) and {c.loanSources} loan sources in {c.loanCountries} countries ({c.loanOffers} published offers). {c.combinationsChecked} combinations calculated.</p>
        {c.residencyExcluded > 0 && <p>{c.residencyExcluded} bank products abroad were left out: the bank's conditions require residency or citizenship, or its conditions have not been loaded.</p>}
        <p className="text-accent">Individual bank offers are connected only for {c.offerCountries.join(", ") || "no country"}. This is not worldwide coverage of bank products: elsewhere only national averages exist, of {c.totalCountries} countries listed.</p>
        <p>Inflation: {data.inflation.factor === null ? data.inflation.note : `${pct(data.inflation.factor - 1)} over the term for ${data.inflation.area} (${data.inflation.kind.toLowerCase()}: ${data.inflation.note})`}. Exchange rates: {data.spotDate ? `ECB reference ${data.spotDate}` : "latest month-end"}. Conversion spread {pct(data.inputs.spread)} each way is an assumption. {data.inputs.taxRate ? `Tax ${pct(data.inputs.taxRate)} applied.` : "All results are before tax."} Loan fees are included only where a comparison rate is published.</p>
      </details>

      <section>
        <h2 className="mb-2 text-base font-semibold">Your own money · published offers</h2>
        {data.own.offers.length ? <ol className="space-y-2">{data.own.offers.map((o: any, i: number) => card(o, i + 1))}</ol> : <Card><Empty>No published offer fits your amount, term and risk limit.</Empty></Card>}
      </section>

      <section>
        <h2 className="mb-2 text-base font-semibold">Borrow and deposit · published offers</h2>
        {data.borrowed.offers.length ? <ol className="space-y-2">{data.borrowed.offers.map((o: any, i: number) => card(o, i + 1))}</ol> : (
          <>
            <p className="mb-2 rounded border border-accent/40 p-2">No profitable borrow-and-deposit match within your limits. {data.misses.length > 0 && "These come closest, so you can see why:"}</p>
            <ol className="space-y-2">{data.misses.map((o: any) => card(o))}</ol>
          </>
        )}
      </section>

      <details className="rounded-lg border border-line p-3" >
        <summary className="cursor-pointer font-semibold">Research leads from national averages ({data.own.leads.length + data.borrowed.leads.length}) — not offers</summary>
        <p className="my-2 text-accent">These use averages that banks charge or pay local customers. Nobody is offering you these terms; they only show where it may be worth looking.</p>
        <h3 className="mb-1 font-semibold">Deposit markets</h3>
        <ol className="space-y-2">{data.own.leads.map((o: any) => card(o))}</ol>
        <h3 className="mb-1 mt-3 font-semibold">Borrow-and-deposit pairs</h3>
        {data.borrowed.leads.length ? <ol className="space-y-2">{data.borrowed.leads.map((o: any) => card(o))}</ol> : <Empty>None within your risk limit{data.borrowed.excludedByRisk ? ` (${data.borrowed.excludedByRisk} hidden; currency-exposed borrowing is rated high risk)` : ""}.</Empty>}
      </details>

      <div className="grid gap-3 xl:grid-cols-2">
        <RateList title="Where borrowing is cheapest" lists={data.cheapestLoans} />
        <RateList title="Where deposits pay most" lists={data.bestDeposits} />
      </div>
    </div>
  );
}

function RateList({ title, lists }: { title: string; lists: { offers: any[]; averages: any[] } }) {
  const [kind, setKind] = useState<"offers" | "averages">("offers");
  return (
    <Card title={title} actions={<select aria-label={`${title}: type`} value={kind} onChange={(e) => setKind(e.target.value as any)}><option value="offers">Published offers</option><option value="averages">National averages</option></select>}
      note="Local-currency rates. A low or high rate says nothing about the currency or whether you qualify.">
      <Table rows={lists[kind]} rowKey={(l: any) => l.provider + l.currency + l.product} columns={[
        { key: "p", label: "Provider", render: (l: any) => <>{flagOf(l.country)} {l.provider}<div className="text-[11px] text-muted">{l.product}</div></> },
        { key: "c", label: "Ccy", render: (l: any) => l.currency },
        { key: "r", label: "Rate", right: true, render: (l: any) => <>{pct(l.rate)}{l.comparisonRate !== null && <div className="text-[10px] text-muted">comparison {pct(l.comparisonRate)}</div>}</> },
        { key: "k", label: "Type", render: (l: any) => <><KindTag kind={l.kind} stale={l.stale} /><div className="text-[10px] text-muted">{l.date}</div></> },
        { key: "s", label: "", render: (l: any) => l.source && <a className="underline" href={l.source} target="_blank" rel="noreferrer">source</a> },
      ]} />
    </Card>
  );
}

function Compare({ chosen, base, auto }: { chosen: any[]; base: string; auto: boolean }) {
  if (!chosen.length) return <Card><Empty>Nothing to compare yet.</Empty></Card>;
  const name = (o: any) => `${o.loan ? `${o.loan.currency}→` : ""}${o.deposit.currency} ${o.deposit.provider}`;
  const labels = breakdownRows(chosen.find((o) => o.loan) ?? chosen[0]).map(([k]) => k);
  const value = (o: any, label: string) => breakdownRows(o).find(([k]) => k === label)?.[1] ?? null;
  return (
    <div className="space-y-3">
      {auto && <p className="text-muted">Showing the top three. Tick "Compare" on any opportunity to choose up to four.</p>}
      <Card title={`Side by side (${base})`}>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead><tr><th />{chosen.map((o) => <th key={o.id} className="px-2 pb-2 text-right align-bottom">{flagOf(o.deposit.country)} {name(o)}</th>)}</tr></thead>
            <tbody>
              {labels.map((l) => <tr key={l} className={`border-t border-line/60 ${l === "Real net profit" ? "font-semibold" : ""}`}><td className="py-1 text-muted">{l}</td>{chosen.map((o) => <td key={o.id} className={`num px-2 py-1 text-right ${l === "Real net profit" ? tone(value(o, l)) : ""}`}>{value(o, l) === null ? "—" : money(value(o, l), base)}</td>)}</tr>)}
              <tr className="border-t border-line/60"><td className="py-1 text-muted">Pessimistic real result</td>{chosen.map((o) => <td key={o.id} className={`num px-2 text-right ${tone(o.pessimisticRealProfit)}`}>{money(o.pessimisticRealProfit, base)}</td>)}</tr>
              <tr className="border-t border-line/60"><td className="py-1 text-muted">Risk</td>{chosen.map((o) => <td key={o.id} className="px-2 py-1 text-right"><RiskBadge level={o.risk.level} /></td>)}</tr>
              <tr className="border-t border-line/60"><td className="py-1 text-muted">Basis</td>{chosen.map((o) => <td key={o.id} className="px-2 py-1 text-right"><KindTag kind={o.deposit.kind} /></td>)}</tr>
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Real result: cautious vs pessimistic">
        <Chart label="Real profit comparison" height={240} option={{ legend: {}, xAxis: { type: "category", data: chosen.map(name), axisLabel: { color: "#8793aa", interval: 0, width: 150, overflow: "break" } }, yAxis: { type: "value" }, series: [{ name: "Real net profit", type: "bar", data: chosen.map((o) => +(o.realProfit ?? 0).toFixed(2)) }, { name: "Pessimistic", type: "bar", data: chosen.map((o) => +(o.pessimisticRealProfit ?? 0).toFixed(2)) }] }} />
      </Card>
    </div>
  );
}

function ScenarioForm({ value, onSave }: { value: MyScenario; onSave: (s: MyScenario) => void }) {
  const [s, setS] = useState(value);
  const set = (patch: Partial<MyScenario>) => setS({ ...s, ...patch });
  const number = (key: keyof MyScenario, label: string, min = 0, step = "any") => (
    <label className="flex flex-col gap-1"><span className="text-[10px] uppercase text-muted">{label}</span><input type="number" min={min} step={step} required value={s[key] as number} onChange={(e) => set({ [key]: Number(e.target.value) })} /></label>
  );
  const choice = (key: keyof MyScenario, label: string, options: [string, string][]) => (
    <label className="flex flex-col gap-1"><span className="text-[10px] uppercase text-muted">{label}</span><select value={String(s[key])} onChange={(e) => set({ [key]: key === "months" ? Number(e.target.value) : e.target.value })}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
  );
  return (
    <form className="max-w-3xl space-y-3" onSubmit={(e) => { e.preventDefault(); onSave(s); }}>
      <Card title="About you">
        <div className="grid gap-3 md:grid-cols-2">
          <Picker label="Where I live" kind="country" value={s.residence} onChange={(v) => set({ residence: v, ownLoanCountry: v })} />
          <Picker label="My currency" kind="currency" value={s.base} onChange={(v) => set({ base: v })} />
          {number("capital", `Money I have (${s.base})`, 100)}
          {choice("months", "For how long", [["3", "3 months"], ["6", "6 months"], ["12", "1 year"], ["24", "2 years"], ["36", "3 years"], ["60", "5 years"]])}
          {choice("risk", "Risk I accept, at most", [["low", "Low"], ["moderate", "Moderate"], ["high", "High"], ["very_high", "Very high"]])}
          {choice("customer", "I am", [["individual", "An individual"], ["business", "A business"]])}
        </div>
      </Card>
      <Card title="If I borrow">
        <div className="grid gap-3 md:grid-cols-2">
          {number("loanAmount", `Most I would borrow (${s.base})`, 100)}
          {number("maxLoanRate", "Highest loan rate I accept %")}
          {choice("repayment", "Repayment", [["amortizing", "Monthly instalments"], ["interest_only", "Interest monthly, capital at the end"], ["bullet", "Everything at the end"], ["balloon", "Instalments with a large final payment"]])}
        </div>
      </Card>
      <details className="rounded border border-line p-3">
        <summary className="cursor-pointer text-muted">Optional: tax, costs, access, or a loan offer I already have</summary>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          {number("taxRate", "Tax on deposit interest % (0 = before tax)")}
          {number("spread", "Currency conversion cost % each way")}
          <label className="flex items-center gap-2"><input type="checkbox" checked={s.accessibleOnly} onChange={(e) => set({ accessibleOnly: e.target.checked })} />Only providers in the country I live in</label>
          <span />
          <label className="flex flex-col gap-1"><span className="text-[10px] uppercase text-muted">My loan offer: rate % a year</span><input type="number" step="any" min={0} value={s.ownLoanRate} onChange={(e) => set({ ownLoanRate: e.target.value })} /></label>
          <Picker label="My loan offer: country and currency" kind="country" value={s.ownLoanCountry} onChange={(v) => set({ ownLoanCountry: v })} />
        </div>
      </details>
      <button className="btn btn-primary">Find opportunities</button>
    </form>
  );
}
