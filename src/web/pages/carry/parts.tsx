import { useMemo, useState, type ReactNode } from "react";
import { COUNTRY_LIST, CURRENCY_LIST } from "../../../shared/currencies.ts";
import { Card, Field } from "../../components/ui.tsx";
import { pct } from "../../lib/format.ts";
import type { Config } from "./model.ts";

/** Searchable by country, currency name or code. */
export function Picker({ label, value, onChange, kind }: { label: string; value: string; onChange: (v: string) => void; kind: "country" | "currency" }) {
  const [query, setQuery] = useState<string | null>(null);
  const options = useMemo(
    () =>
      kind === "country"
        ? COUNTRY_LIST.map((c) => ({ id: c.iso3, text: `${c.flag} ${c.name} · ${c.currency}`, search: `${c.name} ${c.currency} ${c.currencyName} ${c.iso3}` }))
        : CURRENCY_LIST.map((c) => ({ id: c.code, text: `${c.flag} ${c.code} · ${c.name} (${c.symbol})`, search: `${c.code} ${c.name} ${c.countries.map((i) => COUNTRY_LIST.find((x) => x.iso3 === i)!.name).join(" ")}` })),
    [kind],
  );
  const selected = options.find((o) => o.id === value)?.text ?? "";
  const matches = query === null ? [] : options.filter((o) => o.search.toLowerCase().includes(query.toLowerCase())).slice(0, 12);
  const pick = (id: string) => { onChange(id); setQuery(null); };
  return (
    <Field label={label}>
      <span className="relative block">
        <input role="combobox" aria-label={label} aria-expanded={query !== null} className="w-full min-w-52" value={query ?? selected}
          onFocus={(e) => { setQuery(""); e.target.select(); }} onChange={(e) => setQuery(e.target.value)}
          onBlur={() => setTimeout(() => setQuery(null), 150)}
          onKeyDown={(e) => { if (e.key === "Enter" && matches[0]) { e.preventDefault(); pick(matches[0].id); } if (e.key === "Escape") setQuery(null); }} />
        {query !== null && (
          <ul role="listbox" className="absolute z-30 mt-1 max-h-64 w-full overflow-y-auto rounded border border-line bg-panel2 shadow-xl">
            {matches.map((o) => <li key={o.id} role="option" aria-selected={o.id === value}><button type="button" className="block w-full cursor-pointer px-2 py-1 text-left hover:bg-panel" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(o.id)}>{o.text}</button></li>)}
            {!matches.length && <li className="px-2 py-1 text-muted">No match</li>}
          </ul>
        )}
      </span>
    </Field>
  );
}

const STATUS: Record<string, string> = {
  "Latest available": "text-good border-good/50", Historical: "text-info border-info/50", Estimated: "text-accent border-accent/50",
  Forecast: "text-[#c792ea] border-[#c792ea]/60", "User input": "text-ink border-line", Unavailable: "text-bad border-bad/50",
};
export const StatusTag = ({ status, stale }: { status: string; stale?: boolean }) => (
  <span className="inline-flex gap-1 whitespace-nowrap">
    <span className={`rounded border px-1.5 text-[10px] uppercase ${STATUS[status] ?? "border-line"}`}>{status}</span>
    {stale && <span className="rounded border border-bad/50 px-1.5 text-[10px] uppercase text-bad">Stale</span>}
  </span>
);

type Set = (patch: Partial<Config>) => void;
export function Num({ config, set, name, label, w = "w-28" }: { config: Config; set: Set; name: keyof Config; label: string; w?: string }) {
  return (
    <Field label={label}>
      <input type="number" step="any" className={w} value={config[name] as string} onChange={(e) => set({ [name]: e.target.value })} />
    </Field>
  );
}
const DateField = ({ config, set, name, label }: { config: Config; set: Set; name: "start" | "maturity" | "earlyDate"; label: string }) => (
  <Field label={label}><input type="date" value={config[name]} onChange={(e) => set({ [name]: e.target.value })} /></Field>
);
function Choice({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return <Field label={label}><select value={value} onChange={(e) => onChange(e.target.value)}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>;
}
const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <details className="rounded border border-line">
    <summary className="cursor-pointer px-3 py-1.5 text-muted">{title}</summary>
    <div className="flex flex-wrap items-end gap-3 px-3 pb-3">{children}</div>
  </details>
);

/** Settings shared by the deposit, carry and comparison views; advanced ones are folded away. */
export function SharedSettings({ config, set }: { config: Config; set: Set }) {
  const f = (name: keyof Config, label: string, w?: string) => <Num config={config} set={set} name={name} label={label} w={w} />;
  return (
    <div className="space-y-2">
      <Group title="Schedule, compounding and payout">
        <Choice label="Compounding" value={config.compounding} onChange={(v) => set({ compounding: v as any })} options={[["simple", "Simple"], ["annual", "Annual"], ["semiannual", "Semiannual"], ["quarterly", "Quarterly"], ["monthly", "Monthly"], ["daily", "Daily"], ["custom", "Custom dates"]]} />
        {config.compounding === "custom" && <Field label="Capitalisation dates"><input className="w-72" placeholder="2027-03-01, 2027-09-01" value={config.customDates} onChange={(e) => set({ customDates: e.target.value })} /></Field>}
        <Choice label="Interest paid" value={config.payoutMonths} onChange={(v) => set({ payoutMonths: v })} options={[["0", "Kept in the deposit"], ["1", "Paid out monthly"], ["3", "Paid out quarterly"], ["6", "Paid out every 6 months"], ["12", "Paid out yearly"]]} />
        {config.payoutMonths !== "0" && f("reinvestRate", "Reinvestment rate %")}
        <Choice label="Day count" value={config.dayCount} onChange={(v) => set({ dayCount: v as any })} options={[["ACT/365", "ACT/365"], ["ACT/360", "ACT/360"], ["30/360", "30/360"]]} />
        <Choice label="Deposit type" value={config.depositType} onChange={(v) => set({ depositType: v as any })} options={[["fixed", "Fixed rate"], ["variable", "Variable rate"]]} />
        {config.depositType === "variable" && <Field label="Rate changes (date rate%)"><textarea rows={2} className="w-56" placeholder="2027-03-01 7.5" value={config.rateChanges} onChange={(e) => set({ rateChanges: e.target.value })} /></Field>}
      </Group>
      <Group title="Tax">
        {f("withholding", "Withholding at source %")}{f("residenceTax", "Home tax on interest %")}{f("fxGainTax", "Tax on currency gain %")}
        <label className="flex items-center gap-1.5 pb-1.5"><input type="checkbox" checked={config.creditForeignTax} onChange={(e) => set({ creditForeignTax: e.target.checked })} />Home country credits foreign withholding</label>
        <p className="w-full text-[11px] text-muted">Tax depends on your residency, the account and any treaty. Nothing is assumed; confirm rates with an adviser.</p>
      </Group>
      <Group title="Conversion spreads and fees">
        {f("entrySpread", "Spread in %")}{f("exitSpread", "Spread out %")}{f("entryFees", `Fees in (${config.base})`)}{f("exitFees", `Fees out (${config.base})`)}
        {f("foreignFees", "Foreign / correspondent fees")}{f("monthlyFee", "Monthly account fee")}
        <p className="w-full text-[11px] text-muted">Bid/ask quotes are not available, so the spread is your assumption around a mid rate. Foreign fees are in the deposit currency.</p>
      </Group>
      <Group title="Early withdrawal">
        <DateField config={config} set={set} name="earlyDate" label="Withdraw on" />{f("penaltyRate", "Penalty rate % (replaces)")}{f("forfeit", "Interest forfeited %")}{f("earlyFee", "Fixed charge (deposit ccy)")}
      </Group>
      <Group title="Inflation, hedging and scenario">
        <Choice label="Future inflation" value={config.inflationMode} onChange={(v) => set({ inflationMode: v as any })} options={[["forecast", "IMF forecast"], ["latest", "Latest published, held constant"], ["user", "My assumption"]]} />
        {config.inflationMode === "user" && <>{f("baseInflation", "Home inflation % a year")}{f("localInflation", "Destination inflation %")}</>}
        <Choice label="Currency hedge" value={config.hedge} onChange={(v) => set({ hedge: v as any })} options={[["none", "No hedge"], ["forward", "Forward contract"]]} />
        {config.hedge === "forward" && f("forwardQuote", "Forward quote (optional)", "w-40")}
        {f("customMove", "My currency move %")}
      </Group>
    </div>
  );
}

export function Basics({ config, set }: { config: Config; set: Set }) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <Picker label="My currency" kind="currency" value={config.base} onChange={(v) => set({ base: v })} />
      <Picker label="Where I live (inflation)" kind="country" value={config.residence} onChange={(v) => set({ residence: v })} />
      <Num config={config} set={set} name="capital" label={`Amount (${config.base})`} w="w-36" />
      <DateField config={config} set={set} name="start" label="Start" />
      <DateField config={config} set={set} name="maturity" label="Maturity" />
    </div>
  );
}

export function Methodology() {
  return (
    <Card title="How this is calculated">
      <details>
        <summary className="cursor-pointer text-info">Formulas and conventions</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>Exchange rate = units of <b>your currency</b> per one unit of the deposit currency.</li>
          <li>Foreign principal = (capital − entry fees) ÷ (starting rate × (1 + spread in)).</li>
          <li>Periodic compounding: principal × (1 + rate/m)^(m × t). Withholding is taken as each interest amount is credited.</li>
          <li>Final value = foreign balance after fees × ending rate × (1 − spread out) − exit fees − home tax − currency-gain tax.</li>
          <li>Home tax is assessed at maturity on interest at the ending rate; with a credit, only the excess over withholding is due.</li>
          <li>Nominal return = final ÷ capital − 1. <b>Real return = (1 + nominal) ÷ (home CPI end ÷ start) − 1.</b> Real profit = final ÷ CPI factor − capital.</li>
          <li>Local real return deflates the deposit-currency return by destination inflation. It is shown separately and never deducted twice.</li>
          <li>Estimated forward = spot × (1 + home money rate × t) ÷ (1 + foreign money rate × t). It already contains the rate gap, so no expected spot move is added.</li>
          <li>Trend scenario repeats the annualised change of the last 36 months. Volatility scenarios are ±1 standard deviation of the last 5 years of monthly moves over the term. They describe past variability and predict nothing.</li>
          <li>Past periods use month-end exchange rates and price indices of the start and end months.</li>
        </ul>
        <p className="mt-2 text-muted">Interest is computed in 34-digit decimal arithmetic; conversions use double precision, with rounding only for display.</p>
      </details>
    </Card>
  );
}

export const money = (v: number | null | undefined, ccy: string) =>
  v === null || v === undefined || !Number.isFinite(v) ? "—" : `${(Math.abs(v) < 0.005 ? 0 : v).toLocaleString("en-US", { maximumFractionDigits: 2, minimumFractionDigits: 2 })} ${ccy}`;
export const tone = (v: number | null | undefined) => (v === null || v === undefined ? "" : v >= 0 ? "text-good" : "text-bad");
export const Pct = ({ v }: { v: number | null | undefined }) => <span className={`num ${tone(v)}`}>{pct(v)}</span>;
