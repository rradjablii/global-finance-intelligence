import { useState } from "react";
import { Link } from "react-router";
import { useApp, useData } from "../../lib/api.ts";
import { CATEGORY, num, pct, signed } from "../../lib/format.ts";
import { Card, Empty, Field, ScorePill, Select, State, Table, Tabs } from "../../components/ui.tsx";

const BASIS: [string, string][] = [
  ["bank", "National bank averages (deposit and loan)"],
  ["policy", "Central bank policy rate + loan margin"],
  ["interbank", "3-month market rate + loan margin"],
];

const colored = (v: number | null | undefined) => <span className={v == null ? "" : v >= 0 ? "text-good" : "text-bad"}>{pct(v)}</span>;
const dated = (r: any) => (r ? <>{pct(r.value)}<div className="text-[10px] text-muted">{r.period.slice(0, 7)}</div></> : <span className="text-muted">no data</span>);

export default function RateFinder() {
  const { meta } = useApp();
  const [f, setF] = useState({ base: "USD", basis: "bank", margin: 1, amount: 100000, borrow: "", deposit: "" });
  const [tab, setTab] = useState("pairs");
  const params = new URLSearchParams({ base: f.base, basis: f.basis, margin: String(f.margin / 100), amount: String(f.amount || 1) });
  if (f.borrow && f.deposit) {
    params.set("borrow", f.borrow);
    params.set("deposit", f.deposit);
  }
  const { data, loading, error } = useData(`/rate-finder?${params}`);
  const set = (patch: Partial<typeof f>) => setF({ ...f, ...patch });
  const base = f.base;

  const cheapest = data?.rows.filter((r: any) => r.loan).sort((a: any, b: any) => a.loan.value - b.loan.value) ?? [];
  const richest = data?.rows.filter((r: any) => r.deposit).sort((a: any, b: any) => b.deposit.value - a.deposit.value) ?? [];
  const options: [string, string][] = meta.countries.map((c: any) => [c.iso3, `${c.name} (${c.currency})`]);
  const country = (r: any) => <><Link to={`/countries/${r.iso3}`}>{r.name}</Link> <span className="text-muted">{r.currency}</span></>;
  const rankColumns = (side: "deposit" | "loan") => [
    { key: "name", label: "Country", sort: (r: any) => r.name, render: country },
    { key: "rate", label: side === "deposit" ? "Deposit rate" : "Loan rate", right: true, sort: (r: any) => r[side]?.value, render: (r: any) => dated(r[side]) },
    { key: "fx", label: `Currency vs ${base}, 12M`, right: true, sort: (r: any) => r.fx?.last12m, render: (r: any) => (r.currency === base ? "—" : signed(r.fx?.last12m)) },
    { key: "usd", label: `In ${base}, last 12M`, right: true, sort: (r: any) => r[`${side}InBase`]?.last12m, render: (r: any) => pct(r[`${side}InBase`]?.last12m) },
    { key: "hedged", label: `In ${base}, hedged`, right: true, sort: (r: any) => r[`${side}InBase`]?.hedged, render: (r: any) => pct(r[`${side}InBase`]?.hedged) },
    { key: "score", label: "Country score", right: true, sort: (r: any) => r.countryScore, render: (r: any) => <ScorePill score={r.countryScore} /> },
  ];
  const offerColumns = [
    { key: "bank", label: "Bank / issuer", render: (o: any) => <>{o.bank}<div className="text-[11px] text-muted">{o.name}</div></> },
    { key: "country", label: "Country", render: (o: any) => `${o.country} (${o.currency})` },
    { key: "category", label: "Type", render: (o: any) => CATEGORY[o.category] },
    { key: "rate", label: "Rate", right: true, sort: (o: any) => o.rate, render: (o: any) => pct(o.rate) },
    { key: "base", label: `In ${base}, last 12M`, right: true, sort: (o: any) => o.inBase, render: (o: any) => pct(o.inBase) },
    { key: "src", label: "", render: (o: any) => o.sourceUrl && <a className="underline" href={o.sourceUrl} target="_blank" rel="noreferrer">source</a> },
  ];
  const s = data?.selected;

  return (
    <div className="space-y-4">
      <p className="text-muted">Where money is cheap and where it pays: national, policy or market rates, also shown in {base} terms. For real, after-cost results use the other tabs.</p>
      <Card>
        <div className="flex flex-wrap items-end gap-3">
          <Field label="My currency"><Select label="My currency" value={f.base} onChange={(v) => set({ base: v })} options={meta.currencies.map((c: any) => [c.code, c.code])} /></Field>
          <Field label="Rates to compare"><Select label="Rates to compare" value={f.basis} onChange={(v) => set({ basis: v })} options={BASIS} /></Field>
          {f.basis !== "bank" && <Field label="Loan margin %"><input type="number" step="0.25" min={0} className="w-24" value={f.margin} onChange={(e) => set({ margin: Number(e.target.value) })} /></Field>}
          <Field label={`Amount (${base})`}><input type="number" min={1} className="w-36" value={f.amount} onChange={(e) => set({ amount: Number(e.target.value) })} /></Field>
        </div>
      </Card>

      <Card title="Try one trade">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Borrow in"><Select label="Borrow in" all="Choose a country" value={f.borrow} onChange={(v) => set({ borrow: v })} options={options} /></Field>
          <Field label="Deposit in"><Select label="Deposit in" all="Choose a country" value={f.deposit} onChange={(v) => set({ deposit: v })} options={options} /></Field>
        </div>
        {f.borrow && f.deposit && !loading && !s && <p className="mt-2 text-accent">No data for this combination on the selected basis. Try the policy-rate basis.</p>}
        {s && (
          <>
            <p className="mt-3">Borrow {s.borrow.currency} at <b>{pct(s.borrow.rate)}</b> ({s.borrow.name}), deposit {s.deposit.currency} at <b>{pct(s.deposit.rate)}</b> ({s.deposit.name}). Yearly result on {num(f.amount, 0)} {base}, before tax and fees:</p>
            {[s.borrow, s.deposit].filter((x: any) => x.policy !== null && Math.abs(x.rate - x.policy) > 0.05).map((x: any) => (
              <p key={x.iso3} className="mt-1 text-accent">Check this: {x.name}'s {pct(x.rate)} is the figure for {x.period.slice(0, 7)}, but its policy rate is now {pct(x.policy)}. Compare on the policy-rate basis before relying on it.</p>
            ))}
            <dl className="mt-2 grid grid-cols-2 md:grid-cols-5 gap-2">
              {([["If currencies do not move", s.yearlyProfit.flat, s.spread], ["If last 12 months repeat", s.yearlyProfit.last12m, s.last12m], ["If adverse 3-year trend repeats", s.yearlyProfit.trendAdjusted, s.trendAdjusted]] as [string, number, number][]).map(([label, money, rate]) => (
                <div key={label} className="border border-line rounded px-2 py-1">
                  <dt className="text-[10px] uppercase text-muted">{label}</dt>
                  <dd className={`num text-lg ${money >= 0 ? "text-good" : "text-bad"}`}>{num(money, 0)} {base}</dd>
                  <dd className="text-muted num">{pct(rate)}</dd>
                </div>
              ))}
              <div className="border border-line rounded px-2 py-1"><dt className="text-[10px] uppercase text-muted">Break-even move</dt><dd className="num text-lg">{signed(s.breakEvenMove)}</dd><dd className="text-muted">of {s.deposit.currency} vs {s.borrow.currency}</dd></div>
              <div className="border border-line rounded px-2 py-1"><dt className="text-[10px] uppercase text-muted">Worst 12 months seen</dt><dd className="num text-lg">{colored(s.worstCase)}</dd><dd className="text-muted">currency move {signed(s.worst12m)}</dd></div>
            </dl>
          </>
        )}
      </Card>

      <Tabs value={tab} onChange={setTab} tabs={[["pairs", "Best borrow → deposit pairs"], ["deposit", "Highest deposit rates"], ["loan", "Cheapest loans"], ["banks", "Bank offers"]]} />
      <State loading={loading} error={error}>
        {data && tab === "pairs" && (
          <Card title={`Positive rate gap, ranked after any adverse currency trend · ${data.pairs.length} shown`} note="One lender and one payer per currency, at most three rows per deposit country. Click a column to re-sort; sorting by rate gap alone favours the currencies that have been falling.">
            <Table rows={data.pairs} rowKey={(p: any) => p.borrow.iso3 + p.deposit.iso3} empty="No positive gap on this basis." columns={[
              { key: "borrow", label: "Borrow in", render: (p: any) => <>{p.borrow.name} <span className="text-muted">{p.borrow.currency}</span></> },
              { key: "br", label: "Loan", right: true, sort: (p: any) => p.borrow.rate, render: (p: any) => pct(p.borrow.rate) },
              { key: "deposit", label: "Deposit in", render: (p: any) => <>{p.deposit.name} <span className="text-muted">{p.deposit.currency}</span></> },
              { key: "dr", label: "Deposit", right: true, sort: (p: any) => p.deposit.rate, render: (p: any) => pct(p.deposit.rate) },
              { key: "spread", label: "Rate gap", right: true, sort: (p: any) => p.spread, render: (p: any) => pct(p.spread) },
              { key: "trend", label: "After adverse trend", right: true, sort: (p: any) => p.trendAdjusted, render: (p: any) => colored(p.trendAdjusted) },
              { key: "last", label: "Last 12M actual FX", right: true, sort: (p: any) => p.last12m, render: (p: any) => colored(p.last12m) },
              { key: "vol", label: "FX volatility", right: true, sort: (p: any) => p.volatility, render: (p: any) => pct(p.volatility, 1) },
              { key: "worst", label: "Worst year", right: true, sort: (p: any) => p.worstCase, render: (p: any) => colored(p.worstCase) },
              { key: "score", label: "Deposit country", right: true, sort: (p: any) => p.deposit.countryScore, render: (p: any) => <ScorePill score={p.deposit.countryScore} /> },
              { key: "try", label: "", render: (p: any) => <button className="btn !py-0" onClick={() => { set({ borrow: p.borrow.iso3, deposit: p.deposit.iso3 }); window.scrollTo(0, 0); }}>Try</button> },
            ]} />
          </Card>
        )}
        {data && tab === "deposit" && <Card title="Highest deposit rates first"><Table rows={richest} rowKey={(r: any) => r.iso3} columns={rankColumns("deposit")} /></Card>}
        {data && tab === "loan" && <Card title="Cheapest loans first"><Table rows={cheapest} rowKey={(r: any) => r.iso3} columns={rankColumns("loan")} /></Card>}
        {data && tab === "banks" && (
          <div className="space-y-3">
            <p className="text-muted">Individual offers are only connected for Australian banks and US Treasuries. Eligibility is not confirmed.</p>
            <Card title="Highest published deposit rates">{data.bankDeposits.length ? <Table rows={data.bankDeposits} rowKey={(o: any) => o.id} columns={offerColumns} /> : <Empty>No products loaded.</Empty>}</Card>
            <Card title="Lowest advertised loan rates">{data.bankLoans.length ? <Table rows={data.bankLoans} rowKey={(o: any) => o.id} columns={offerColumns} /> : <Empty>No products loaded.</Empty>}</Card>
          </div>
        )}
        {data && tab !== "banks" && (
          <p className="text-[11px] text-muted">
            "In {base}, last 12M" is what the rate came to after the currency's actual move over the past year. "Hedged" uses a theoretical forward from policy rates, not a quote.
            National averages are what local banks charge or pay local customers; a foreigner may not get them, or be allowed to borrow at all. These are not {base}-denominated accounts.
          </p>
        )}
      </State>
    </div>
  );
}
