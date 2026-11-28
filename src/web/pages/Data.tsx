import { useEffect, useState } from "react";
import { api, useApp, useData } from "../lib/api.ts";
import { Card, ClassBadge, Page, Select, State, Table } from "../components/ui.tsx";

const ACTIONS: [string, string, string][] = [
  ["ecbrates", "ECB rates & capital", "Euro-area deposit and loan rates, bank CET1 by country. No key."],
  ["fdic", "FDIC (US banks)", "Financial statements of the 150 largest US banks. No key."],
  ["eba", "EBA (EU banks)", "EU/EEA bank financials, year-end 2024. Large download."],
  ["apra", "APRA (Australia)", "Capital and liquidity of major Australian banks."],
  ["cdr", "Australian products", "Deposit and loan products published by eight banks."],
  ["worldbank", "World Bank", "Macro, banking and governance indicators. No key."],
  ["ecb", "ECB", "Month-end euro reference rates. No key."],
  ["bis", "BIS", "Central bank policy rates. No key."],
  ["fred", "FRED", "Yields, 3-month rates, US deposit rate and Treasuries. Needs FRED_API_KEY."],
];

export default function Data() {
  const { meta } = useApp();
  const { data, error, loading, reload } = useData("/sources");
  const [indicator, setIndicator] = useState("");
  const [country, setCountry] = useState("");
  const [offset, setOffset] = useState(0);
  const params = new URLSearchParams(Object.entries({ indicator, country, limit: "20", offset: String(offset) }).filter(([, v]) => v !== ""));
  const obs = useData(`/observations?${params}`);
  const [message, setMessage] = useState("");
  const running: string[] = data?.running ?? [];

  useEffect(() => {
    if (!running.length) return;
    const timer = setInterval(reload, 2000);
    return () => { clearInterval(timer); obs.reload(); };
  }, [running.length > 0]);

  const start = async (id: string) => {
    setMessage("");
    try {
      await api(`/ingest/${id}`, { method: "POST" });
      setTimeout(reload, 300);
    } catch (e) {
      setMessage((e as Error).message);
    }
  };

  return (
    <Page title="Data sources & ingestion" subtitle="All values come from these public sources. History and revisions are preserved.">
      <State loading={loading} error={error} />
      {meta.production ? (
        <Card title="Refreshing data"><p>This deployment does not fetch data from web requests. The owner refreshes it by running <code>npm run data:fetch</code> against the database.</p></Card>
      ) : (
      <Card title="Fetch public data" actions={<button className="btn btn-primary" disabled={running.length > 0} onClick={() => start("all")}>{running.length ? `Running (${running.length} left)…` : "Refresh everything"}</button>} note="Requests go from this machine to the provider and contain no personal data. After loading, reload other pages to see new values.">
        {message && <p className="text-bad mb-2">{message}</p>}
        <div className="grid md:grid-cols-2 xl:grid-cols-4 gap-2">
          {ACTIONS.map(([id, label, note]) => (
            <div key={id} className="border border-line rounded p-2">
              <div className="flex justify-between items-center"><b>{label}</b>
                <button className="btn" disabled={running.includes(id) || (id === "fred" && !meta.fredConfigured)} onClick={() => start(id)}>{running.includes(id) ? "Running…" : "Fetch"}</button>
              </div>
              <p className="text-muted text-[11px] mt-1">{note}</p>
            </div>
          ))}
        </div>
      </Card>
      )}
      {data && (
        <>
          <Card title="Ingestion jobs">
            <Table rows={data.jobs} rowKey={(j: any) => String(j.id)} empty="No ingestion has run yet." columns={[
              { key: "source_id", label: "Source" },
              { key: "status", label: "Status", render: (j: any) => <span className={j.status === "failed" ? "text-bad" : j.status === "succeeded" ? "text-good" : "text-accent"}>{j.status}</span> },
              { key: "started_at", label: "Started", render: (j: any) => new Date(j.started_at).toLocaleString() },
              { key: "rows_inserted", label: "Inserted", right: true },
              { key: "rows_skipped", label: "Unchanged", right: true },
              { key: "message", label: "Message" },
            ]} />
          </Card>
          <Card title="Providers and licensing">
            <Table rows={data.providers} rowKey={(p: any) => p.id} columns={[
              { key: "name", label: "Provider", render: (p: any) => (p.url ? <a className="underline" href={p.url} target="_blank" rel="noreferrer">{p.name}</a> : p.name) },
              { key: "access", label: "Access" },
              { key: "license", label: "Licence / terms" },
              { key: "series", label: "Datasets", render: (p: any) => data.sources.filter((s: any) => s.provider_id === p.id).map((s: any) => `${s.name} (${s.refresh_frequency})`).join("; ") },
            ]} />
          </Card>
        </>
      )}
      <Card title="Observation audit trail" actions={<>
        <Select label="Country" all="All countries" value={country} onChange={(v) => { setCountry(v); setOffset(0); }} options={meta.countries.map((c: any) => [c.iso3, c.name])} />
        <Select label="Indicator" all="All indicators" value={indicator} onChange={(v) => { setIndicator(v); setOffset(0); }} options={meta.indicators.map((i: any) => [i.code, i.name])} />
      </>}>
        <State loading={obs.loading} error={obs.error}>
          {obs.data && (
            <>
              <Table rows={obs.data.items} rowKey={(o: any) => String(o.id)} columns={[
                { key: "country_iso3", label: "Country" }, { key: "indicator_code", label: "Indicator" },
                { key: "value", label: "Value", right: true }, { key: "unit", label: "Unit" },
                { key: "period_end", label: "Period" }, { key: "published_at", label: "Published" },
                { key: "collected_at", label: "Collected", render: (o: any) => o.collected_at.slice(0, 10) },
                { key: "source_name", label: "Source", render: (o: any) => (o.source_url ? <a className="underline" href={o.source_url} target="_blank" rel="noreferrer">{o.source_name}</a> : o.source_name) },
                { key: "class", label: "Class", render: (o: any) => <ClassBadge value={o.data_class} /> },
                { key: "verification_status", label: "Verification" }, { key: "quality_status", label: "Quality" },
              ]} />
              <div className="flex gap-2 items-center mt-2">
                <button className="btn" disabled={offset === 0} onClick={() => setOffset(offset - 20)}>←</button>
                <span className="text-muted num">{obs.data.total ? offset + 1 : 0}–{Math.min(offset + 20, obs.data.total)} of {obs.data.total}</span>
                <button className="btn" disabled={offset + 20 >= obs.data.total} onClick={() => setOffset(offset + 20)}>→</button>
              </div>
            </>
          )}
        </State>
      </Card>
    </Page>
  );
}
