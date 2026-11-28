import { Link, useParams } from "react-router";
import { useApp, useData } from "../lib/api.ts";
import { CATEGORY, num, pct } from "../lib/format.ts";
import { Card, ClassBadge, Page, SaveButton, ScoreBreakdown, State, Table } from "../components/ui.tsx";
import { Chart } from "../components/Chart.tsx";

const LINES: [string, string][] = [
  ["totalAssets", "Total assets"], ["totalLiabilities", "Total liabilities"], ["totalEquity", "Total equity"], ["totalDeposits", "Total deposits"],
  ["totalLoans", "Total loans"], ["netInterestIncome", "Net interest income"], ["netProfit", "Net profit"], ["operatingIncome", "Operating income"],
  ["operatingExpenses", "Operating expenses"], ["cashAndEquivalents", "Cash and equivalents"], ["riskWeightedAssets", "Risk-weighted assets"],
  ["nonPerformingLoans", "Non-performing loans"], ["loanLossProvisions", "Loan-loss provisions"],
];

export default function Bank() {
  const { id } = useParams();
  const { meta } = useApp();
  const { data, loading, error } = useData(`/banks/${encodeURIComponent(id!)}`);
  if (!data) return <State loading={loading} error={error} />;
  const b = data.bank;
  const years = b.years;
  const labels = years.map((y: any) => `FY${y.fiscalYear}`);
  const history = (keys: string[]) => ({
    legend: {}, xAxis: { type: "category", data: labels }, yAxis: { type: "value", scale: true, name: "%" },
    series: keys.map((k) => ({ name: meta.ratioDefinitions[k].label, type: "line", data: years.map((y: any) => (y.ratios[k] === null ? null : +(y.ratios[k] * 100).toFixed(2))) })),
  });
  const info: [string, any][] = [
    ["Country", <Link className="underline" to={`/countries/${b.country_iso3}`}>{b.country_name}</Link>],
    ["Headquarters", b.headquarters], ["Website", b.website && <a className="underline" href={b.website} target="_blank" rel="noreferrer">{b.website}</a>],
    ["Ownership", b.ownership_type], ["Parent", b.parent_name], ["Operating currencies", b.operating_currencies.join(", ")],
    ["Classification", b.classification], ["International presence", b.international_presence], ["Foreign customers", b.foreign_customers],
  ];
  return (
    <Page title={b.name} subtitle={<><ClassBadge value={b.data_class} />{b.source_url && <> <a className="underline" href={b.source_url} target="_blank" rel="noreferrer">Source</a></>}</>} actions={<SaveButton type="bank" id={b.id} label={b.name} />}>
      <div className="grid xl:grid-cols-3 gap-3">
        <Card title="Institution">
          <dl>{info.map(([k, v]) => <div key={k} className="flex justify-between gap-3 border-b border-line/60 py-1"><dt className="text-muted">{k}</dt><dd className="text-right break-all">{v || "not recorded"}</dd></div>)}</dl>
        </Card>
        <Card title="Stability score" className="xl:col-span-2"><ScoreBreakdown score={b.score} /></Card>
      </div>
      <Card title={`Ratios and peer comparison (${data.peers.count} peers, ${data.peers.group.toLowerCase()})`} note="Return ratios use average balances and are blank for the first year. Peer median needs at least three values.">
        <Table rows={Object.entries<any>(meta.ratioDefinitions).map(([key, def]) => ({ key, ...def }))} rowKey={(r: any) => r.key} columns={[
          { key: "label", label: "Ratio", render: (r: any) => <span title={r.formula}>{r.label}</span> },
          { key: "group", label: "Group" },
          ...years.map((y: any) => ({ key: `y${y.fiscalYear}`, label: `FY${y.fiscalYear}`, right: true, render: (r: any) => pct(y.ratios[r.key]) })),
          { key: "peer", label: "Peer median", right: true, render: (r: any) => pct(data.peers.medians[r.key]) },
          { key: "formula", label: "Formula", render: (r: any) => <span className="text-muted text-[11px]">{r.formula}</span> },
        ]} />
      </Card>
      <div className="grid xl:grid-cols-3 gap-3">
        <Card title="Capital"><Chart label="Capital ratios" height={190} option={history(["cet1", "totalCapital", "leverage"])} /></Card>
        <Card title="Asset quality & profitability"><Chart label="Asset quality" height={190} option={history(["npl", "roe", "nim"])} /></Card>
        <Card title="Liquidity"><Chart label="Liquidity ratios" height={190} option={history(["lcr", "nsfr", "loanToDeposit"])} /></Card>
      </div>
      <Card title={`Financial statements (millions, ${b.statementCurrency ?? "—"})`}>
        <Table rows={LINES.map(([key, label]) => ({ key, label }))} rowKey={(r) => r.key} empty="No statements." columns={[
          { key: "label", label: "Line item" },
          ...years.map((y: any) => ({ key: `y${y.fiscalYear}`, label: `FY${y.fiscalYear}`, right: true, render: (r: any) => num(y.statement[r.key], 0) })),
        ]} />
        <p className="text-[11px] text-muted mt-2">{years.map((y: any) => `FY${y.fiscalYear} published ${y.publishedAt}`).join(" · ")}</p>
      </Card>
      <Card title="Products">
        <Table rows={data.products} rowKey={(p: any) => p.id} columns={[
          { key: "name", label: "Product" },
          { key: "category", label: "Type", render: (p: any) => CATEGORY[p.category] },
          { key: "rate", label: "Rate", right: true, render: (p: any) => `${pct(p.interest_rate)} ${p.rate_basis}` },
          { key: "m", label: "Months", right: true, render: (p: any) => p.maturity_months ?? "—" },
          { key: "promo", label: "", render: (p: any) => p.is_promotional && <span className="text-accent">Promotional</span> },
        ]} />
      </Card>
    </Page>
  );
}
