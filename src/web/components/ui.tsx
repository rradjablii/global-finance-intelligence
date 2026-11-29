import { useMemo, useState, type ReactNode } from "react";
import { api, isLocked, useApp, useData } from "../lib/api.ts";
import { num, scoreColor } from "../lib/format.ts";

export function Page({ title, subtitle, actions, children }: { title: string; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          {subtitle && <p className="text-muted mt-0.5 max-w-3xl">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2 items-center no-print">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

export function Card({ title, note, actions, children, className = "" }: { title?: ReactNode; note?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`bg-panel border border-line rounded-lg min-w-0 ${className}`}>
      {title && (
        <header className="!flex items-center justify-between gap-2 border-b border-line px-3 py-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted">{title}</h2>
          <div className="flex items-center gap-2">{actions}</div>
        </header>
      )}
      <div className="p-3">{children}</div>
      {note && <p className="px-3 pb-2 text-[11px] text-muted">{note}</p>}
    </section>
  );
}

export function State({ loading, error, children }: { loading?: boolean; error?: string; children?: ReactNode }) {
  if (error) return <div className="rounded border border-bad/50 bg-bad/10 p-3 text-bad" role="alert">{error}</div>;
  if (loading && !children) return <div className="p-6 text-muted">Loading…</div>;
  return <>{children}</>;
}

export const Empty = ({ children }: { children: ReactNode }) => <p className="py-6 text-center text-muted">{children}</p>;

const CLASSES: Record<string, [string, string]> = {
  verified_official: ["Official", "text-good border-good/50"],
  verified_institutional: ["Institutional", "text-info border-info/50"],
  third_party: ["Third party", "text-muted border-line"],
  estimated: ["Estimated", "text-accent border-accent/50"],
  simulated: ["Simulated", "text-[#c792ea] border-[#c792ea]/60 bg-[#c792ea]/10"],
  missing: ["Missing", "text-bad border-bad/50"],
};
export function ClassBadge({ value }: { value?: string | null }) {
  const [label, cls] = CLASSES[value ?? "missing"] ?? CLASSES.missing;
  return <span className={`inline-block whitespace-nowrap rounded border px-1.5 text-[10px] uppercase tracking-wide ${cls}`}>{label}</span>;
}
export const SimTag = ({ show }: { show: boolean }) => (show ? <ClassBadge value="simulated" /> : null);

export function ScorePill({ score, simulated }: { score: number | null | undefined; simulated?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 num" title={score == null ? "Insufficient data to score" : "0-100, higher is safer"}>
      <span className="h-2 w-2 rounded-full" style={{ background: scoreColor(score) }} />
      {score ?? <span className="text-muted">n/a</span>}
      {simulated && score != null && <span className="text-[10px] text-[#c792ea]" title="Uses simulated data">SIM</span>}
    </span>
  );
}

export function TierBadge({ tier }: { tier: string }) {
  return <span className="inline-block w-5 rounded border border-line text-center text-[11px]" title="Data coverage tier (real data only)">{tier}</span>;
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="bg-panel border border-line rounded-lg px-3 py-2 min-w-0">
      <div className="text-[10px] uppercase tracking-wider text-muted">{label}</div>
      <div className="num text-lg font-semibold truncate">{value}</div>
      {sub && <div className="text-[11px] text-muted truncate">{sub}</div>}
    </div>
  );
}

export interface Column<T> {
  key: string;
  label: string;
  render?: (row: T) => ReactNode;
  /** Value used for sorting; omit to disable sorting. */
  sort?: (row: T) => number | string | null | undefined;
  right?: boolean;
}

export function Table<T>({ rows, columns, rowKey, limit, empty = "No data." }: { rows: T[]; columns: Column<T>[]; rowKey: (r: T) => string; limit?: number; empty?: string }) {
  const [order, setOrder] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const sorted = useMemo(() => {
    const col = columns.find((c) => c.key === order?.key);
    if (!col?.sort) return rows;
    return [...rows].sort((a, b) => {
      const x = col.sort!(a);
      const y = col.sort!(b);
      // Missing values always sort last.
      if (x == null) return y == null ? 0 : 1;
      if (y == null) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * order!.dir;
    });
  }, [rows, order, columns]);
  const shown = limit ? sorted.slice(0, limit) : sorted;
  if (!rows.length) return <Empty>{empty}</Empty>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse">
        <thead>
          <tr className="text-[10px] uppercase tracking-wider text-muted">
            {columns.map((c) => (
              <th key={c.key} className={`border-b border-line px-2 py-1.5 font-medium whitespace-nowrap ${c.right ? "text-right" : "text-left"}`}>
                {c.sort ? (
                  <button className="uppercase tracking-wider cursor-pointer hover:text-ink" onClick={() => setOrder((o) => ({ key: c.key, dir: o?.key === c.key && o.dir === -1 ? 1 : -1 }))}>
                    {c.label} {order?.key === c.key ? (order.dir === -1 ? "↓" : "↑") : ""}
                  </button>
                ) : c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => (
            <tr key={rowKey(r)} className="border-b border-line/60 hover:bg-panel2">
              {columns.map((c) => (
                <td key={c.key} className={`px-2 py-1.5 align-top ${c.right ? "text-right num whitespace-nowrap" : ""}`}>
                  {c.render ? c.render(r) : String((r as any)[c.key] ?? "—")}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 min-w-0">
      <span className="text-[10px] uppercase tracking-wider text-muted">{label}</span>
      {children}
    </label>
  );
}

export function Select({ value, onChange, options, all, label }: { value: string; onChange: (v: string) => void; options: [string, string][]; all?: string; label: string }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      {all !== undefined && <option value="">{all}</option>}
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

export function Tabs({ tabs, value, onChange }: { tabs: [string, string][]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1 border-b border-line no-print" role="tablist">
      {tabs.map(([id, label]) => (
        <button key={id} role="tab" aria-selected={id === value} onClick={() => onChange(id)}
          className={`px-3 py-1.5 border-b-2 cursor-pointer ${id === value ? "border-accent text-ink" : "border-transparent text-muted hover:text-ink"}`}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function ScoreBreakdown({ score }: { score: any }) {
  return (
    <div className="space-y-2">
      <div className="flex items-baseline gap-3 flex-wrap">
        <span className="text-3xl font-semibold num" style={{ color: scoreColor(score.score) }}>{score.score ?? "n/a"}</span>
        <span className="text-muted">confidence <b className="text-ink">{score.confidenceLabel}</b> ({Math.round(score.confidence * 100)}%) · coverage {Math.round(score.coverage * 100)}%</span>
        <SimTag show={score.containsSimulated} />
      </div>
      {score.score === null && <p className="text-accent">No score is published: less than 60% of the model weight is backed by data.</p>}
      {score.components.map((c: any) => (
        <details key={c.key} className="border border-line rounded">
          <summary className="cursor-pointer px-2 py-1.5 flex items-center gap-2">
            <span className="flex-1">{c.label} <span className="text-muted">({c.weight}%)</span>{c.score !== null && c.coverage < 1 && <span className="ml-1 text-[10px] text-accent">partial data</span>}</span>
            <span className="h-1.5 w-24 rounded bg-panel2 overflow-hidden">
              <span className="block h-full" style={{ width: `${c.score ?? 0}%`, background: scoreColor(c.score) }} />
            </span>
            <span className="num w-8 text-right">{c.score === null ? "—" : Math.round(c.score)}</span>
          </summary>
          <ul className="px-3 pb-2 text-[12px]">
            {c.metrics.map((m: any) => (
              <li key={m.key} className="flex justify-between gap-2 py-0.5">
                <span className="text-muted">{m.label}</span>
                <span className="num flex items-center gap-2">{m.value === null ? "" : num(m.value, 3)} <ClassBadge value={m.dataClass} /></span>
              </li>
            ))}
          </ul>
        </details>
      ))}
      <p className="text-[11px] text-muted">
        Model {score.modelId} v{score.modelVersion} · calculated {new Date(score.calculatedAt).toLocaleString()}{score.customWeights && " · custom weights"}.
        {score.missing.length > 0 && ` Missing: ${score.missing.join(", ")}.`} Internal research metric, not a credit rating.
      </p>
    </div>
  );
}

export function SaveButton({ type, id, label, snapshot }: { type: string; id: string; label: string; snapshot?: unknown }) {
  const { meta } = useApp();
  const locked = isLocked(meta);
  const { data } = useData(locked ? null : "/workspaces");
  const [status, setStatus] = useState("");
  const [target, setTarget] = useState("default");
  const save = async () => {
    setStatus("…");
    try {
      await api(`/workspaces/${target}/items`, { method: "POST", body: { type, id, label, snapshot } });
      setStatus("Saved ✓");
    } catch (e) {
      setStatus((e as Error).message);
    }
  };
  if (locked) return null;
  return (
    <span className="inline-flex items-center gap-1 no-print">
      {(data?.items.length ?? 0) > 1 && <Select label="Workspace" value={target} onChange={setTarget} options={data.items.map((w: any) => [w.id, w.name])} />}
      <button className="btn !py-0.5 !px-2" onClick={save} title="Save to research">{status || "☆ Save"}</button>
    </span>
  );
}
