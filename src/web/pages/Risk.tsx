import { useEffect, useState } from "react";
import { Link } from "react-router";
import { api, useApp, useData, withSim } from "../lib/api.ts";
import { pct, scoreColor, signed } from "../lib/format.ts";
import { Card, Empty, Page, SaveButton, SimTag, State, Table, TierBadge } from "../components/ui.tsx";

export default function Risk() {
  const { meta, prefs } = useApp();
  const matrix = useData("/risk/matrix");
  const [selected, setSelected] = useState<string[]>(["rates_up", "fx_down_10", "recession", "twin_crisis"]);
  const [picked, setPicked] = useState<string[]>([]);
  const scan = useData(`/opportunities?baseCurrency=${prefs.baseCurrency}&residence=${prefs.residence}&customerType=${prefs.customerType}&amount=${prefs.amount}&taxRate=${prefs.taxRate}`);
  const [stress, setStress] = useState<any>();
  const [error, setError] = useState("");

  useEffect(() => {
    if (!selected.length) return setStress(undefined);
    let live = true;
    api(withSim("/risk/stress", prefs.includeSimulated), {
      method: "POST",
      body: { scenarioIds: selected, opportunityIds: picked, assumptions: { baseCurrency: prefs.baseCurrency, residence: prefs.residence, customerType: prefs.customerType, amount: prefs.amount, taxRate: prefs.taxRate } },
    }).then((r) => live && (setStress(r), setError("")), (e) => live && setError(e.message));
    return () => { live = false; };
  }, [selected, picked, prefs]);

  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  return (
    <Page title="Risk intelligence" subtitle="Ten risk dimensions per market and instantaneous stress scenarios. Higher score = lower risk; blank = not assessed.">
      <State loading={matrix.loading} error={matrix.error}>
        {matrix.data && (
          <Card title="Risk matrix">
            <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
              <table className="w-full text-center">
                <thead className="sticky top-0 bg-panel">
                  <tr className="text-[10px] uppercase text-muted">
                    <th className="text-left px-2 py-1">Country</th><th>Tier</th><th>Overall</th>
                    {matrix.data.dimensions.map((d: any) => <th key={d.key} className="px-1" title={d.basis}>{d.label}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {matrix.data.rows.map((r: any) => (
                    <tr key={r.iso3}>
                      <td className="text-left px-2 whitespace-nowrap"><Link to={`/countries/${r.iso3}`}>{r.name}</Link> {r.containsSimulated && <span className="text-[10px] text-[#c792ea]">SIM</span>}</td>
                      <td><TierBadge tier={r.tier} /></td>
                      {[r.countryScore, ...matrix.data.dimensions.map((d: any) => r.dimensions[d.key])].map((v, i) => (
                        <td key={i} className="p-0.5"><div className="rounded num py-0.5 min-w-10" style={{ background: v === null ? "transparent" : `${scoreColor(v)}33`, color: v === null ? "var(--color-muted)" : scoreColor(v) }}>{v ?? "—"}</div></td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <ul className="mt-2 text-[11px] text-muted grid md:grid-cols-2">{matrix.data.dimensions.map((d: any) => <li key={d.key}><b>{d.label}:</b> {d.basis}</li>)}</ul>
          </Card>
        )}
      </State>

      <Card title="Stress scenarios">
        <div className="grid md:grid-cols-2 xl:grid-cols-4 gap-2">
          {meta.scenarios.map((s: any) => (
            <label key={s.id} className="flex gap-2 border border-line rounded p-2">
              <input type="checkbox" checked={selected.includes(s.id)} onChange={() => setSelected(toggle(selected, s.id))} />
              <span><b>{s.name}</b><div className="text-muted text-[11px]">{s.description}</div></span>
            </label>
          ))}
        </div>
      </Card>

      <Card title="Opportunities under stress" note="Instantaneous, deterministic shocks applied to net annual return. Defaults to the top risk-adjusted results; choose others below.">
        {error && <State error={error} />}
        {!stress?.results.length ? <Empty>{selected.length ? "No opportunities available." : "Select at least one scenario."}</Empty> : (
          <Table rows={stress.results} rowKey={(r: any) => r.id} columns={[
            { key: "title", label: "Opportunity", render: (r: any) => <>{r.title} <SimTag show={r.containsSimulated} /></> },
            { key: "base", label: "Base", right: true, render: (r: any) => pct(r.byScenario[0]?.baseReturn) },
            ...stress.scenarios.map((s: any) => ({
              key: s.id, label: s.name, right: true,
              sort: (r: any) => r.byScenario.find((x: any) => x.scenarioId === s.id)?.stressedReturn,
              render: (r: any) => {
                const x = r.byScenario.find((y: any) => y.scenarioId === s.id);
                return x ? (
                  <div title={`Real return ${pct(x.realReturn)} · bank ${x.bankScore ?? "n/a"} · country ${x.countryScore ?? "n/a"}`}>
                    <div className={x.stressedReturn < 0 ? "text-bad" : ""}>{pct(x.stressedReturn)}</div>
                    <div className="text-[10px] text-muted">{signed(x.change)} · bank {x.bankScore ?? "n/a"}</div>
                  </div>
                ) : "—";
              },
            })),
            { key: "save", label: "", render: (r: any) => <SaveButton type="scenario" id={`${r.id}|${selected.join(",")}`} label={`Stress: ${r.title}`} snapshot={Object.fromEntries(r.byScenario.map((x: any) => [x.scenarioId, +(x.stressedReturn * 100).toFixed(3)]))} /> },
          ]} />
        )}
        <details className="mt-2">
          <summary className="cursor-pointer text-info">Choose opportunities ({picked.length || "default"})</summary>
          <div className="grid md:grid-cols-2 gap-1 mt-2">
            {(scan.data?.rankings.highestReturn ?? []).map((o: any) => (
              <label key={o.id} className="flex gap-2"><input type="checkbox" checked={picked.includes(o.id)} disabled={!picked.includes(o.id) && picked.length >= 20} onChange={() => setPicked(toggle(picked, o.id))} />{o.title} ({o.currency}, {pct(o.netReturn)})</label>
            ))}
          </div>
        </details>
      </Card>
    </Page>
  );
}
