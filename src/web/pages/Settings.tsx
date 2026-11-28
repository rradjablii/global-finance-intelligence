import { useState } from "react";
import { api, getToken, setToken, useApp } from "../lib/api.ts";
import { Card, Field, Page, Select } from "../components/ui.tsx";

export default function Settings() {
  const { meta, prefs, setPrefs } = useApp();
  const [draft, setDraft] = useState(prefs);
  const [token, setLocal] = useState(getToken());
  const [status, setStatus] = useState("");
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setToken(token);
    try {
      await api("/settings", { method: "PUT", body: draft });
      setPrefs(draft);
      setStatus("Saved");
    } catch (err) {
      setStatus((err as Error).message);
    }
  };
  return (
    <Page title="Settings" subtitle="Defaults used by the overview, scanner and stress tests.">
      <Card title="Research defaults">
        <form onSubmit={save} className="flex flex-col gap-3 max-w-sm">
          <Field label="Base currency"><Select label="Base currency" value={draft.baseCurrency} onChange={(v) => setDraft({ ...draft, baseCurrency: v })} options={meta.currencies.map((c: any) => [c.code, `${c.code} — ${c.name}`])} /></Field>
          <Field label="Country of residence"><Select label="Residence" value={draft.residence} onChange={(v) => setDraft({ ...draft, residence: v })} options={meta.countries.map((c: any) => [c.iso3, c.name])} /></Field>
          <Field label="Customer type"><Select label="Customer type" value={draft.customerType} onChange={(v) => setDraft({ ...draft, customerType: v as any })} options={[["individual", "Individual"], ["business", "Business"]]} /></Field>
          <Field label="Default amount"><input type="number" min={1} value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: Number(e.target.value) })} /></Field>
          <Field label="Tax on interest %"><input type="number" min={0} max={99} step="0.1" value={+(draft.taxRate * 100).toFixed(3)} onChange={(e) => setDraft({ ...draft, taxRate: Number(e.target.value) / 100 })} /></Field>
          <label className="flex gap-2"><input type="checkbox" checked={draft.includeSimulated} disabled={!meta.allowFixtures} onChange={(e) => setDraft({ ...draft, includeSimulated: e.target.checked })} />Include simulated data</label>
          {meta.authRequired && <Field label="Admin token (kept for this browser tab)"><input type="password" value={token} onChange={(e) => setLocal(e.target.value)} autoComplete="off" /></Field>}
          <button className="btn btn-primary">Save</button>
          {status && <p role="status">{status}</p>}
        </form>
      </Card>
      <Card title="Environment">
        <p>Database: {meta.database}. Simulated fixtures: {meta.allowFixtures ? "available" : "disabled"}. FRED key: {meta.fredConfigured ? "configured" : "not configured (optional)"}.</p>
        <p className="text-muted">To reset local data, stop the server and run <code>npm run db:reset</code>.</p>
      </Card>
    </Page>
  );
}
