import { Fragment, useState } from "react";
import { Link } from "react-router";
import { useApp, useData } from "../lib/api.ts";
import { CATEGORY, num, pct } from "../lib/format.ts";
import { Card, ClassBadge, Empty, Page, SaveButton, Select, State } from "../components/ui.tsx";

export default function Products() {
  const { meta } = useApp();
  const [f, setF] = useState({ category: "", currency: "", country: "", sort: "rate_desc", search: "" });
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState("");
  const set = (key: string) => (v: string) => {
    setF({ ...f, [key]: v });
    setOffset(0);
  };
  const params = new URLSearchParams(Object.entries({ ...f, limit: "25", offset: String(offset) }).filter(([, v]) => v !== ""));
  const { data, loading, error } = useData(`/products?${params}`);
  const detail = (p: any): [string, any][] => [
    ["Compounding", p.compounding], ["Minimum", p.min_amount === null ? "not stated" : num(p.min_amount)], ["Maximum", p.max_amount === null ? "not stated" : num(p.max_amount)],
    ["Upfront fee", p.upfront_fee === null ? "not stated" : num(p.upfront_fee)], ["Annual fee", p.annual_fee === null ? "not stated" : num(p.annual_fee)],
    ["Withdrawal restrictions", p.withdrawal_restrictions], ["Early termination", p.early_termination], ["Repayment", p.repayment_terms], ["Tax treatment", p.tax_treatment],
    ["Deposit insurance", p.deposit_insured.replace("_", " ")], ["Effective date", p.effective_date], ["Last verified", p.last_verified_at ?? "never"],
    ["Eligibility", p.eligibility.map((e: any) => `${e.residency.replace("_", "-")} ${e.customerType}: ${e.status.replace("_", " ")}`).join("; ") || "unknown"],
    ["Source", p.source_url ? <a className="underline" href={p.source_url} target="_blank" rel="noreferrer">{p.source_url}</a> : "none (fixture)"],
  ];
  return (
    <Page title="Financial products" subtitle="Deposit, lending and money-market products. Availability and eligibility are never assumed.">
      <div className="flex flex-wrap gap-2">
        <input aria-label="Search" placeholder="Search product or institution" value={f.search} onChange={(e) => set("search")(e.target.value)} />
        <Select label="Category" all="All categories" value={f.category} onChange={set("category")} options={Object.entries(CATEGORY)} />
        <Select label="Currency" all="All currencies" value={f.currency} onChange={set("currency")} options={meta.currencies.map((c: any) => [c.code, c.code])} />
        <Select label="Country" all="All countries" value={f.country} onChange={set("country")} options={meta.countries.map((c: any) => [c.iso3, c.name])} />
        <Select label="Sort" value={f.sort} onChange={set("sort")} options={[["rate_desc", "Rate: high to low"], ["rate_asc", "Rate: low to high"], ["maturity", "Maturity"], ["name", "Name"]]} />
      </div>
      <State loading={loading} error={error}>
        {data && (
          <Card title={`${data.total} products`} actions={<>
            <button className="btn !py-0.5" disabled={offset === 0} onClick={() => setOffset(offset - 25)}>←</button>
            <span className="text-muted num">{data.total ? offset + 1 : 0}–{Math.min(offset + 25, data.total)}</span>
            <button className="btn !py-0.5" disabled={offset + 25 >= data.total} onClick={() => setOffset(offset + 25)}>→</button>
          </>} note="Headline rates are not comparable across currencies without FX, tax and fee adjustments — use the opportunity scanner.">
            {!data.items.length ? <Empty>No products match.</Empty> : (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead><tr className="text-[10px] uppercase text-muted text-left">{["Institution / product", "Type", "Country", "Ccy", "Rate", "Rate type", "Months", "Data", ""].map((h) => <th key={h} className="px-2 py-1 border-b border-line">{h}</th>)}</tr></thead>
                  <tbody>
                    {data.items.map((p: any) => (
                      <Fragment key={p.id}>
                        <tr className="border-b border-line/60 hover:bg-panel2">
                          <td className="px-2 py-1.5">
                            <button className="text-left cursor-pointer hover:text-accent" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? "" : p.id)}>{p.name}</button>
                            {p.is_promotional && <span className="ml-1 text-[10px] text-accent border border-accent/50 rounded px-1">PROMO</span>}
                            <div className="text-muted text-[11px]">{p.bank_id ? <Link to={`/banks/${p.bank_id}`}>{p.issuer_name}</Link> : p.issuer_name}</div>
                          </td>
                          <td className="px-2">{CATEGORY[p.category]}</td>
                          <td className="px-2">{p.country_name}</td>
                          <td className="px-2">{p.currency_code}</td>
                          <td className="px-2 num whitespace-nowrap">{pct(p.interest_rate)} <span className="text-muted">{p.rate_basis}</span></td>
                          <td className="px-2">{p.rate_type ?? "—"}</td>
                          <td className="px-2 num">{p.maturity_months ?? "—"}</td>
                          <td className="px-2"><ClassBadge value={p.data_class} /></td>
                          <td className="px-2"><SaveButton type="product" id={p.id} label={`${p.issuer_name} · ${p.name}`} /></td>
                        </tr>
                        {open === p.id && (
                          <tr><td colSpan={9} className="bg-panel2 px-3 py-2">
                            <dl className="grid md:grid-cols-2 gap-x-8">{detail(p).map(([k, v]) => <div key={k} className="flex justify-between gap-3 py-0.5"><dt className="text-muted">{k}</dt><dd className="text-right">{v || "not stated"}</dd></div>)}</dl>
                          </td></tr>
                        )}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        )}
      </State>
    </Page>
  );
}
