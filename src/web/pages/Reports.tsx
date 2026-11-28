import { useState } from "react";
import { Link } from "react-router";
import { api, isLocked, request, useApp, useData } from "../lib/api.ts";
import { Card, Empty, Page, Select, SimTag, State, Table } from "../components/ui.tsx";

const linkFor = (type: string, id: string) =>
  type === "country" ? `/countries/${id}` : type === "bank" ? `/banks/${id}` : type === "product" ? "/products" : type === "opportunity" ? "/opportunities" : "/risk";

async function download(id: string, title: string, format: "csv" | "pdf") {
  const blob = await (await request(`/reports/${id}/export?format=${format}`)).blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${title.replace(/[^A-Za-z0-9_-]+/g, "_")}.${format}`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export default function Reports() {
  const { meta } = useApp();
  if (isLocked(meta))
    return (
      <Page title="Research & reports">
        <Card><p>Saved research is private. Enter the admin token under <Link className="underline" to="/settings">Settings</Link> to use workspaces and reports.</p></Card>
      </Page>
    );
  return <Research />;
}

function Research() {
  const ws = useData("/workspaces");
  const reports = useData("/reports");
  const [active, setActive] = useState("default");
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [open, setOpen] = useState<any>();
  const [error, setError] = useState("");
  const workspace = ws.data?.items.find((w: any) => w.id === active);
  const act = async (fn: () => Promise<unknown>) => {
    setError("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <Page title="Research & reports" subtitle="Collect countries, banks, products, opportunities and scenarios in workspaces, then generate a report.">
      <State loading={ws.loading} error={ws.error || reports.error || error} />
      <div className="grid xl:grid-cols-2 gap-3">
        <Card title="Workspace" actions={ws.data && <Select label="Workspace" value={active} onChange={setActive} options={ws.data.items.map((w: any) => [w.id, w.name])} />}>
          <form className="flex gap-2 mb-3" onSubmit={(e) => { e.preventDefault(); void act(async () => { const r = await api("/workspaces", { method: "POST", body: { name } }); setName(""); ws.reload(); setActive(r.id); }); }}>
            <input className="flex-1" placeholder="New workspace name" value={name} onChange={(e) => setName(e.target.value)} />
            <button className="btn" disabled={!name.trim()}>Create</button>
            {active !== "default" && <button type="button" className="btn text-bad" onClick={() => confirm("Delete this workspace and its saved items?") && act(async () => { await api(`/workspaces/${active}`, { method: "DELETE" }); setActive("default"); ws.reload(); })}>Delete</button>}
          </form>
          <Table rows={workspace?.items ?? []} rowKey={(i: any) => i.id} empty="Nothing saved yet. Use the ☆ Save buttons across the app." columns={[
            { key: "item_type", label: "Type" },
            { key: "label", label: "Item", render: (i: any) => <Link to={linkFor(i.item_type, i.item_id)}>{i.label}</Link> },
            { key: "created_at", label: "Saved", render: (i: any) => i.created_at.slice(0, 10) },
            { key: "x", label: "", render: (i: any) => <button className="text-bad cursor-pointer" aria-label={`Remove ${i.label}`} onClick={() => act(async () => { await api(`/workspaces/${active}/items/${i.id}`, { method: "DELETE" }); ws.reload(); })}>×</button> },
          ]} />
          <form className="flex gap-2 mt-3" onSubmit={(e) => { e.preventDefault(); void act(async () => { const r = await api("/reports", { method: "POST", body: { title, workspaceId: active } }); setTitle(""); reports.reload(); setOpen(await api(`/reports/${r.id}`)); }); }}>
            <input className="flex-1" placeholder="Report title" value={title} onChange={(e) => setTitle(e.target.value)} />
            <button className="btn btn-primary" disabled={!title.trim() || !workspace?.items.length}>Generate report</button>
          </form>
        </Card>
        <Card title="Report history">
          <Table rows={reports.data?.items ?? []} rowKey={(r: any) => r.id} empty="No reports yet." columns={[
            { key: "title", label: "Title", render: (r: any) => <button className="cursor-pointer hover:text-accent text-left" onClick={() => act(async () => setOpen(await api(`/reports/${r.id}`)))}>{r.title}</button> },
            { key: "created_at", label: "Generated", render: (r: any) => new Date(r.created_at).toLocaleString() },
            { key: "sim", label: "", render: (r: any) => <SimTag show={r.contains_simulated} /> },
            { key: "x", label: "Export", render: (r: any) => (
              <span className="flex gap-1">
                <button className="btn !py-0" onClick={() => act(() => download(r.id, r.title, "pdf"))}>PDF</button>
                <button className="btn !py-0" onClick={() => act(() => download(r.id, r.title, "csv"))}>CSV</button>
                <button className="btn !py-0 text-bad" aria-label={`Delete ${r.title}`} onClick={() => confirm("Delete this report?") && act(async () => { await api(`/reports/${r.id}`, { method: "DELETE" }); reports.reload(); if (open?.id === r.id) setOpen(undefined); })}>×</button>
              </span>
            ) },
          ]} />
        </Card>
      </div>
      {open ? (
        <Card title={open.title} actions={<><button className="btn no-print" onClick={() => window.print()}>Print</button><button className="btn no-print" onClick={() => setOpen(undefined)}>Close</button></>}>
          <article className="space-y-4">
            <p className="text-muted">Generated {open.content.generatedAt}. A stored snapshot: later data does not change it.</p>
            {open.content.sections.map((s: any, i: number) => (
              <section key={i}>
                <h3 className="font-semibold text-accent">{s.heading}</h3>
                {s.paragraphs?.map((p: string, j: number) => <p key={j}>{p}</p>)}
                {s.table && (
                  <div className="overflow-x-auto"><table className="w-full text-[12px]">
                    <thead><tr>{s.table.columns.map((c: string, j: number) => <th key={j} className="text-left border-b border-line px-1">{c}</th>)}</tr></thead>
                    <tbody>{s.table.rows.map((r: any[], j: number) => <tr key={j}>{r.map((c, k) => <td key={k} className="border-b border-line/50 px-1">{c ?? "—"}</td>)}</tr>)}</tbody>
                  </table></div>
                )}
              </section>
            ))}
          </article>
        </Card>
      ) : <Empty>Select a report to read it.</Empty>}
    </Page>
  );
}
