import { useState } from "react";
import { Link } from "react-router";
import { useApp, useData } from "../lib/api.ts";
import { compact, pc, pct } from "../lib/format.ts";
import { Card, Page, ScorePill, Select, State, Table, TierBadge, ClassBadge } from "../components/ui.tsx";
import { Chart } from "../components/Chart.tsx";

export default function Countries() {
  const { meta } = useApp();
  const { data, loading, error } = useData("/countries");
  const [region, setRegion] = useState("");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const items = (data?.items ?? []).filter((c: any) => (!region || c.region_code === region) && c.name.toLowerCase().includes(search.toLowerCase()));
  const compare = picked.map((id) => data?.items.find((c: any) => c.iso3 === id)).filter(Boolean);
  const regions: [string, string][] = [...new Map<string, string>(meta.countries.map((c: any) => [c.region, c.regionName])).entries()];
  const cell = (o: any, f: (v: number) => string) => (o ? <span title={`${o.dataClass}, ${o.period}`} className={o.dataClass === "simulated" ? "text-[#d9c2ee]" : ""}>{f(o.value)}</span> : "—");

  const rows: [string, (c: any) => any][] = [
    ["Country score", (c) => <ScorePill score={c.score.score} simulated={c.score.containsSimulated} />],
    ["Confidence", (c) => c.score.confidenceLabel],
    ["Coverage tier", (c) => <TierBadge tier={c.tier} />],
    ["Currency", (c) => c.currency_code],
    ["GDP (USD)", (c) => cell(c.indicators.gdp_nominal, compact)],
    ["GDP growth", (c) => cell(c.indicators.gdp_growth, (v) => pc(v))],
    ["Inflation", (c) => cell(c.indicators.inflation, (v) => pc(v))],
    ["Unemployment", (c) => cell(c.indicators.unemployment, (v) => pc(v))],
    ["Debt / GDP", (c) => cell(c.indicators.gov_debt_gdp, (v) => pc(v))],
    ["Current account", (c) => cell(c.indicators.current_account_gdp, (v) => pc(v))],
    ["10Y yield", (c) => cell(c.indicators.gov_yield_10y, (v) => pc(v, 2))],
    ["Bank NPL", (c) => cell(c.indicators.bank_npl, (v) => pc(v))],
    ["Policy rate", (c) => cell(c.rates.policy, (v) => pct(v))],
    ["Deposit rate", (c) => cell(c.rates.deposit, (v) => pct(v))],
    ["Lending rate", (c) => cell(c.rates.lending, (v) => pct(v))],
  ];
  const components = compare[0]?.score.components ?? [];

  return (
    <Page title="Country intelligence" subtitle="Tick up to five countries to compare. Hover a figure for its date and source class."
      actions={<><input aria-label="Search" placeholder="Search country" value={search} onChange={(e) => setSearch(e.target.value)} /><Select label="Region" all="All regions" value={region} onChange={setRegion} options={regions} /></>}>
      <State loading={loading} error={error}>
        {compare.length > 1 && (
          <Card title="Comparison" actions={<button className="btn" onClick={() => setPicked([])}>Clear</button>}>
            <div className="grid xl:grid-cols-2 gap-3">
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead><tr><th className="text-left px-2">Indicator</th>{compare.map((c: any) => <th key={c.iso3} className="text-right px-2">{c.name}</th>)}</tr></thead>
                  <tbody>{rows.map(([label, f]) => <tr key={label} className="border-t border-line/60"><td className="px-2 py-1 text-muted">{label}</td>{compare.map((c: any) => <td key={c.iso3} className="px-2 py-1 text-right num">{f(c)}</td>)}</tr>)}</tbody>
                </table>
              </div>
              <Chart label="Score components comparison" height={320} option={{
                legend: {},
                xAxis: { type: "category", data: components.map((c: any) => c.label), axisLabel: { color: "#8793aa", interval: 0, width: 80, overflow: "break" } },
                yAxis: { type: "value", max: 100 },
                series: compare.map((c: any) => ({ name: c.name, type: "bar", data: c.score.components.map((x: any) => (x.score === null ? null : Math.round(x.score))) })),
              }} />
            </div>
          </Card>
        )}
        <Card>
          <Table rows={items} rowKey={(c: any) => c.iso3} columns={[
            { key: "pick", label: "⇄", render: (c: any) => <input type="checkbox" aria-label={`Compare ${c.name}`} checked={picked.includes(c.iso3)} disabled={!picked.includes(c.iso3) && picked.length >= 5} onChange={(e) => setPicked(e.target.checked ? [...picked, c.iso3] : picked.filter((x) => x !== c.iso3))} /> },
            { key: "name", label: "Country", sort: (c: any) => c.name, render: (c: any) => <Link to={`/countries/${c.iso3}`}>{c.name}</Link> },
            { key: "region", label: "Region", render: (c: any) => c.region_name },
            { key: "ccy", label: "Ccy", render: (c: any) => c.currency_code },
            { key: "score", label: "Score", right: true, sort: (c: any) => c.score.score, render: (c: any) => <ScorePill score={c.score.score} simulated={c.score.containsSimulated} /> },
            { key: "tier", label: "Tier", sort: (c: any) => c.tier, render: (c: any) => <TierBadge tier={c.tier} /> },
            { key: "growth", label: "Growth", right: true, sort: (c: any) => c.indicators.gdp_growth?.value, render: (c: any) => cell(c.indicators.gdp_growth, (v) => pc(v)) },
            { key: "infl", label: "Inflation", right: true, sort: (c: any) => c.indicators.inflation?.value, render: (c: any) => cell(c.indicators.inflation, (v) => pc(v)) },
            { key: "debt", label: "Debt/GDP", right: true, sort: (c: any) => c.indicators.gov_debt_gdp?.value, render: (c: any) => cell(c.indicators.gov_debt_gdp, (v) => pc(v)) },
            { key: "pol", label: "Policy", right: true, sort: (c: any) => c.rates.policy?.value, render: (c: any) => cell(c.rates.policy, (v) => pct(v)) },
            { key: "dep", label: "Deposit", right: true, sort: (c: any) => c.rates.deposit?.value, render: (c: any) => cell(c.rates.deposit, (v) => pct(v)) },
            { key: "class", label: "Data", render: (c: any) => (c.coverage.present === 0 ? <ClassBadge value="missing" /> : c.coverage.simulated ? <ClassBadge value="simulated" /> : <ClassBadge value="verified_institutional" />) },
          ]} />
        </Card>
      </State>
    </Page>
  );
}
