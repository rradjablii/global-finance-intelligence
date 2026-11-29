import { countryOf, flag } from "../../../shared/currencies.ts";
import { Table } from "../../components/ui.tsx";
import { Chart } from "../../components/Chart.tsx";
import { num, pct, signed } from "../../lib/format.ts";
import { money, tone } from "./parts.tsx";

const RISK: Record<string, string> = { Low: "text-good border-good/60", Moderate: "text-accent border-accent/60", High: "text-bad border-bad/60", "Very high": "text-bad border-bad bg-bad/15" };
export const RiskBadge = ({ level }: { level: string }) => <span className={`whitespace-nowrap rounded border px-2 py-0.5 text-[11px] font-semibold uppercase ${RISK[level]}`}>{level} risk</span>;

const KIND: Record<string, string> = { "Bank offer": "text-good border-good/50", "Government security": "text-good border-good/50", "Published average": "text-accent border-accent/50", "Your offer": "text-info border-info/50" };
export const KindTag = ({ kind, stale }: { kind: string; stale?: boolean }) => (
  <span className="inline-flex gap-1">
    <span className={`whitespace-nowrap rounded border px-1.5 text-[10px] uppercase ${KIND[kind]}`}>{kind === "Published average" ? "Average, not an offer" : kind}</span>
    {stale && <span className="rounded border border-bad/50 px-1.5 text-[10px] uppercase text-bad">Old data</span>}
  </span>
);

export const flagOf = (iso3: string) => { const c = countryOf(iso3); return c ? flag(c.iso2) : ""; };

function LegLine({ label, leg }: { label: string; leg: any }) {
  return (
    <div className="flex flex-wrap items-baseline gap-x-2">
      <span className="w-16 shrink-0 text-[10px] uppercase text-muted">{label}</span>
      <span>{flagOf(leg.country)} <b>{leg.provider}</b> · {leg.currency}</span>
      <span className="num font-semibold">{pct(leg.rate)}</span>
      <KindTag kind={leg.kind} stale={leg.stale} />
    </div>
  );
}

export function OpportunityCard({ o, base, rank, open, onToggle, selected, onSelect }: { o: any; base: string; rank?: number; open: boolean; onToggle: () => void; selected: boolean; onSelect: () => void }) {
  const access = [o.loan, o.deposit].filter(Boolean).some((l: any) => l.eligibility.status !== "Check with bank") ? "Access not verified" : "Check eligibility with the bank";
  return (
    <li className="rounded-lg border border-line bg-panel p-3">
      <div className="flex flex-wrap items-start gap-3">
        {rank !== undefined && <span className="num w-6 text-lg text-accent">{rank}</span>}
        <div className="min-w-[240px] flex-1 space-y-1">
          {o.loan && <LegLine label="Borrow" leg={o.loan} />}
          <LegLine label="Deposit" leg={o.deposit} />
          <div className="text-[11px] text-muted">{o.months} months · {o.strategy === "own" ? "your money" : "borrowed"} {money(o.amount, base)} · {access}</div>
        </div>
        <div className="text-right">
          <div className="text-[10px] uppercase text-muted">Real net profit</div>
          <div className={`num text-2xl font-semibold ${tone(o.realProfit)}`}>{o.realProfit === null ? "—" : `${o.realProfit >= 0 ? "+" : ""}${money(o.realProfit, base)}`}</div>
          <div className="num text-[11px] text-muted">{o.annualizedReal === null ? "" : `${signed(o.annualizedReal)} a year${o.strategy === "borrowed" ? " on the amount borrowed" : ""}`}</div>
        </div>
        <RiskBadge level={o.risk.level} />
      </div>
      <div className="mt-2 grid gap-x-4 text-[12px] md:grid-cols-2">
        <p><span className="text-good">Why:</span> {o.why[0] ?? "Shown as the closest match; it has no clear attraction."}</p>
        <p><span className="text-bad">Main risk:</span> {o.wrong[0] ?? "—"}</p>
      </div>
      {o.strategy === "borrowed" && o.outOfPocket > 0 && <p className="text-[12px] text-accent">Needs {money(o.outOfPocket, base)} of your own money for repayments before the deposit pays out.</p>}
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button className="btn !py-0.5" aria-expanded={open} onClick={onToggle}>{open ? "Hide calculation" : "View calculation"}</button>
        <label className="flex items-center gap-1 text-muted"><input type="checkbox" checked={selected} onChange={onSelect} />Compare</label>
        <span className={`text-[12px] ${o.realProfit > 0 ? "" : "text-muted"}`}>{o.verdict}</span>
      </div>
      {open && <Detail o={o} base={base} />}
    </li>
  );
}

export function breakdownRows(o: any): [string, number | null][] {
  const b = o.breakdown;
  return [
    [o.strategy === "own" ? "Money invested" : "Amount borrowed", b.invested],
    ...(o.loan ? ([["Total loan repayment", -b.loanRepayment], ["of which financing cost", -b.financingCost]] as [string, number][]) : []),
    ["Deposit interest (at today's rate)", b.interestIncome], ["Taxes", -b.taxes], ["Conversion and fees", -b.transactionCosts],
    ["Exchange-rate impact", b.currencyEffect], ["Nominal net profit", b.nominalProfit], ["Inflation impact", b.inflationEffect], ["Real net profit", b.realProfit],
  ];
}

function Detail({ o, base }: { o: any; base: string }) {
  const legs = [o.loan && ["Loan", o.loan], ["Deposit", o.deposit]].filter(Boolean) as [string, any][];
  return (
    <div className="mt-3 space-y-3 border-t border-line pt-3">
      <div className="grid gap-4 lg:grid-cols-3">
        <div><h4 className="font-semibold text-good">Why is this here?</h4><ul className="list-disc pl-4">{o.why.map((w: string) => <li key={w}>{w}</li>)}</ul></div>
        <div><h4 className="font-semibold text-bad">What could go wrong?</h4><ul className="list-disc pl-4">{o.wrong.map((w: string) => <li key={w}>{w}</li>)}</ul></div>
        <div>
          <h4 className="font-semibold">How much can I lose?</h4>
          <p>In the pessimistic case the real result is <b className={tone(o.pessimisticRealProfit)}>{money(o.pessimisticRealProfit, base)}</b>. Worse outcomes are possible.</p>
          {o.breakEvenMove !== null && <p>You lose purchasing power if {o.deposit.currency} moves more than <b>{signed(o.breakEvenMove)}</b>{o.loan ? ` against ${o.loan.currency}` : ""}.</p>}
          <h4 className="mt-2 font-semibold">Is it worth considering?</h4><p>{o.verdict}</p>
          <p className="mt-1 text-[11px] text-muted">Risk is the worst of: {o.risk.reasons.join("; ") || "no factor above low"}.</p>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div>
          <h4 className="font-semibold">The calculation ({base})</h4>
          <table className="w-full"><tbody>{breakdownRows(o).map(([k, v]) => <tr key={k} className="border-b border-line/60"><td className="py-0.5 text-muted">{k}</td><td className="num py-0.5 text-right">{money(v, base)}</td></tr>)}</tbody></table>
          <p className="mt-1 text-[11px] text-muted">
            Cautious basis: an adverse 3-year currency trend repeats, a favourable one is ignored. With rates unchanged the real result is {money(o.unchangedRealProfit, base)}.
            {o.strategy === "own" && o.versusCash !== null && ` Compared with keeping the money as cash: ${money(o.versusCash, base)} of purchasing power.`}
            {o.hedgedRealProfit !== null && ` Hedged at a theoretical parity forward (not a quote): ${money(o.hedgedRealProfit, base)}.`}
          </p>
        </div>
        <div>
          <h4 className="font-semibold">Currency scenarios</h4>
          <Table rows={o.scenarios} rowKey={(r: any) => r.label} columns={[
            { key: "label", label: "Scenario" },
            { key: "move", label: "Move", right: true, render: (r: any) => signed(r.move) },
            { key: "real", label: "Real profit", right: true, render: (r: any) => <span className={tone(r.realProfit)}>{money(r.realProfit, base)}</span> },
          ]} />
        </div>
      </div>
      {o.flows && (
        <div>
          <h4 className="font-semibold">Cash flows by month ({base}; negative is money you pay)</h4>
          <Chart label="Monthly cash flows" height={150} option={{ xAxis: { type: "category", data: o.flows.map((_: number, i: number) => i) }, yAxis: { type: "value" }, series: [{ type: "bar", data: o.flows.map((v: number) => ({ value: +v.toFixed(2), itemStyle: { color: v >= 0 ? "#3fbf8f" : "#e5685f" } })) }] }} />
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {legs.map(([label, l]) => (
          <div key={label} className="rounded border border-line p-2">
            <div className="flex flex-wrap items-center gap-2"><b>{label}: {l.provider}</b><KindTag kind={l.kind} stale={l.stale} /></div>
            <dl className="text-[12px]">
              {([
                ["Product", l.product], ["Country", `${l.countryName} (${l.currency})`], ["Rate", pct(l.rate)], ["Comparison rate", l.comparisonRate === null ? "not published" : pct(l.comparisonRate)],
                ["Amount limits", l.min === null && l.max === null ? "not stated" : `${l.min === null ? "any" : num(l.min, 0)} to ${l.max === null ? "no stated maximum" : num(l.max, 0)} ${l.currency}`],
                ["Term", l.termMonths ? `${l.termMonths} months` : "not stated"], ["Rate type", l.variable ? "variable" : "fixed or not stated"], ["Deposit protection", label === "Deposit" ? (l.insured ? "yes" : "not confirmed") : "—"],
                ["Eligibility", `${l.eligibility.status}. ${l.eligibility.text}`], ["Published conditions", l.conditions ?? "not captured"], ["Restrictions", l.restrictions ?? "not stated"], ["Data date", l.date],
              ] as [string, string][]).map(([k, v]) => <div key={k} className="flex gap-2 border-b border-line/50 py-0.5"><dt className="w-32 shrink-0 text-muted">{k}</dt><dd className="min-w-0 break-words">{v}</dd></div>)}
            </dl>
            {l.source ? <a className="text-accent underline" href={l.source} target="_blank" rel="noreferrer">Source</a> : <span className="text-muted">No source link</span>}
          </div>
        ))}
      </div>
    </div>
  );
}
