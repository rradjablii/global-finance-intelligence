import { useState } from "react";
import { Link } from "react-router";
import { useApp, useData } from "../lib/api.ts";
import { compact, pct } from "../lib/format.ts";
import { Card, ClassBadge, Page, ScorePill, Select, State, Table } from "../components/ui.tsx";

export default function Banks() {
  const { meta } = useApp();
  const [weights, setWeights] = useState<Record<string, number>>({});
  const model = meta.models.find((m: any) => m.id === "bank_stability");
  const custom = Object.keys(weights).length ? `?weights=${encodeURIComponent(JSON.stringify(weights))}` : "";
  const { data, loading, error } = useData(`/banks${custom}`);
  const [country, setCountry] = useState("");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const items = (data?.items ?? []).filter((b: any) => (!country || b.country_iso3 === country) && b.name.toLowerCase().includes(search.toLowerCase()));
  const compare = picked.map((id) => data?.items.find((b: any) => b.id === id)).filter(Boolean);
  const ratioKeys = Object.entries<any>(meta.ratioDefinitions);

  return (
    <Page title="Bank intelligence" subtitle="Ratios are computed from stored statements; a ratio with a missing input stays blank. Tick banks to compare."
      actions={<><input aria-label="Search" placeholder="Search bank" value={search} onChange={(e) => setSearch(e.target.value)} /><Select label="Country" all="All countries" value={country} onChange={setCountry} options={meta.countries.map((c: any) => [c.iso3, c.name])} /></>}>
      <Card title="Research weighting (stability score)" actions={custom && <button className="btn" onClick={() => setWeights({})}>Reset</button>}>
        <div className="flex flex-wrap gap-3">
          {model.components.map((c: any) => (
            <label key={c.key} className="flex items-center gap-1.5">
              <span className="text-muted">{c.label}</span>
              <input type="number" min={0} max={100} className="w-16" value={weights[c.key] ?? c.weight} onChange={(e) => setWeights({ ...weights, [c.key]: Math.max(0, Math.min(100, Number(e.target.value))) })} />
            </label>
          ))}
        </div>
      </Card>
      <State loading={loading} error={error}>
        {compare.length > 1 && (
          <Card title="Comparison" actions={<button className="btn" onClick={() => setPicked([])}>Clear</button>}>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead><tr><th className="text-left px-2">Ratio</th>{compare.map((b: any) => <th key={b.id} className="text-right px-2">{b.name}</th>)}</tr></thead>
                <tbody>
                  <tr><td className="px-2 text-muted">Stability score</td>{compare.map((b: any) => <td key={b.id} className="text-right px-2"><ScorePill score={b.score.score} simulated={b.score.containsSimulated} /></td>)}</tr>
                  {ratioKeys.map(([key, def]) => <tr key={key} className="border-t border-line/60"><td className="px-2 py-1 text-muted">{def.label}</td>{compare.map((b: any) => <td key={b.id} className="text-right px-2 num">{pct(b.ratios?.[key])}</td>)}</tr>)}
                </tbody>
              </table>
            </div>
          </Card>
        )}
        <Card>
          <Table rows={items} rowKey={(b: any) => b.id} empty="No banks loaded. Fetch FDIC, EBA and APRA data under Data sources." columns={[
            { key: "pick", label: "⇄", render: (b: any) => <input type="checkbox" aria-label={`Compare ${b.name}`} checked={picked.includes(b.id)} disabled={!picked.includes(b.id) && picked.length >= 5} onChange={(e) => setPicked(e.target.checked ? [...picked, b.id] : picked.filter((x) => x !== b.id))} /> },
            { key: "name", label: "Bank", sort: (b: any) => b.name, render: (b: any) => <Link to={`/banks/${b.id}`}>{b.name}</Link> },
            { key: "country", label: "Country", sort: (b: any) => b.country_name, render: (b: any) => b.country_name },
            { key: "score", label: "Stability", right: true, sort: (b: any) => b.score.score, render: (b: any) => <ScorePill score={b.score.score} simulated={b.score.containsSimulated} /> },
            { key: "conf", label: "Confidence", render: (b: any) => b.score.confidenceLabel },
            { key: "assets", label: "Assets (m)", right: true, render: (b: any) => `${compact(b.totalAssets)} ${b.statementCurrency ?? ""}` },
            ...(["cet1", "npl", "lcr", "loanToDeposit", "roe", "costToIncome"] as const).map((k) => ({ key: k, label: meta.ratioDefinitions[k].label, right: true, sort: (b: any) => b.ratios?.[k], render: (b: any) => pct(b.ratios?.[k], 1) })),
            { key: "cls", label: "Data", render: (b: any) => <ClassBadge value={b.data_class} /> },
          ]} />
        </Card>
      </State>
    </Page>
  );
}
