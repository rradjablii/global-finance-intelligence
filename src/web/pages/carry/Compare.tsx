import { useMemo, useState } from "react";
import { evaluateDeposit, scenarios } from "../../../core/realreturn.ts";
import { yearFraction } from "../../../core/interest.ts";
import { COUNTRY_LIST, countryOf } from "../../../shared/currencies.ts";
import { Card, ScorePill, State, Table } from "../../components/ui.tsx";
import { Chart } from "../../components/Chart.tsx";
import { useData } from "../../lib/api.ts";
import { num, pct, signed } from "../../lib/format.ts";
import { buildCase, type Config } from "./model.ts";
import { money, Pct, Picker, StatusTag } from "./parts.tsx";

export default function Compare({ config }: { config: Config }) {
  const [picked, setPicked] = useState(["USA", "AZE", "TUR", "DEU", "GBR", "CHE"]);
  const [rates, setRates] = useState<Record<string, string>>({});
  const [wht, setWht] = useState<Record<string, string>>({});
  const ctx = useData(`/real-return/context?base=${config.base}&residence=${config.residence}&destinations=${picked.join(",")}`);

  const rows = useMemo(() => {
    if (!ctx.data) return [];
    return ctx.data.destinations.map((d: any) => {
      const source = d.depositRates.find((r: any) => !r.promotional);
      const rate = rates[d.iso3] ?? (source ? String(+(source.rate * 100).toFixed(4)) : "");
      const from = rates[d.iso3] !== undefined ? "Your entry" : source ? `${source.kind}${source.date ? ` ${source.date.slice(0, 7)}` : ""}` : "none loaded";
      const row: any = { ...d, rate, from, tax: wht[d.iso3] ?? config.withholding, vol: d.currency === config.base ? 0 : (d.stats?.volatility ?? null) };
      try {
        // The comparison is always unhedged unless a forward can be estimated for every row.
        const b = buildCase({ ...config, forwardQuote: "" }, ctx.data, d, rate, row.tax);
        if (!b.case) return { ...row, problem: b.problem };
        const r = evaluateDeposit(b.case);
        const list = b.endSpotKnown ? [] : scenarios(d.stats?.volatility ?? null, yearFraction(new Date(`${b.case.plan.start}T00:00:00Z`), new Date(`${r.end}T00:00:00Z`), "ACT/365"), 0, d.stats?.trend ?? null);
        const at = (id: string) => {
          const s = list.find((x) => x.id === id);
          return s ? evaluateDeposit({ ...b.case!, spotEnd: b.case!.spotStart * (1 + s.move) }) : null;
        };
        const trend = at("trend");
        // Cautious figure: an adverse trend is repeated, a favourable one is not credited.
        const cautious = b.endSpotKnown ? r : trend === null ? null : trend.finalValue < r.finalValue ? trend : r;
        const worst = b.endSpotKnown ? r : at("pessimistic");
        const high = d.moneyRate && Number(rate) / 100 - d.moneyRate.value > 0.05;
        const pegged = d.currency !== config.base && d.stats?.volatility != null && d.stats.volatility < 0.01;
        return { ...row, r, cautious, pegged, high, worst: worst?.realReturn ?? null, status: b.assumptions.some((a) => a.status === "Forecast") ? "Forecast" : "Estimated", inflation: b.case.baseInflation };
      } catch (e) {
        return { ...row, problem: (e as Error).message };
      }
    });
  }, [ctx.data, config, rates, wht]);

  const ranked = [...rows].sort((a: any, b: any) => (b.cautious?.annualizedReal ?? -Infinity) - (a.cautious?.annualizedReal ?? -Infinity));
  const done = ranked.filter((x: any) => x.r?.realReturn != null && x.cautious);

  return (
    <div className="space-y-3">
      <Card title={`Destinations to compare (${picked.length} of 10)`}>
        <div className="flex flex-wrap items-center gap-2">
          {picked.map((id) => <span key={id} className="rounded border border-line bg-panel2 px-2 py-0.5">{countryOf(id)?.flag} {countryOf(id)?.name} <button aria-label={`Remove ${countryOf(id)?.name}`} className="cursor-pointer text-bad" disabled={picked.length <= 2} onClick={() => setPicked(picked.filter((x) => x !== id))}>×</button></span>)}
          {picked.length < 10 && <Picker label="Add a country" kind="country" value="" onChange={(v) => COUNTRY_LIST.some((c) => c.iso3 === v) && !picked.includes(v) && setPicked([...picked, v])} />}
        </div>
        <p className="mt-2 text-[11px] text-muted">Amount, dates, tax, fees, inflation and hedge settings above apply to every row. Rates and withholding can be set per country.</p>
      </Card>
      <State loading={ctx.loading} error={ctx.error} />
      {ctx.data && (
        <>
          <Card title="Ranked by cautious real return a year" note="Cautious: any adverse 3-year currency trend repeats; a favourable one is not counted. Unchanged: exchange rate stays put. Bad year: the currency falls one historical standard deviation. Click a column to sort differently. No combined score: weigh risk, insurance and lock-up yourself.">
            <Table rows={ranked} rowKey={(x: any) => x.iso3} columns={[
              { key: "name", label: "Destination", sort: (x: any) => x.name, render: (x: any) => <>{countryOf(x.iso3)?.flag} {x.name} <span className="text-muted">{x.currency}</span>{x.problem && <div className="text-[11px] text-accent">{x.problem}</div>}{x.high && <div className="text-[11px] text-accent">Rate far above today's market rate: verify</div>}{x.pegged && <div className="text-[11px] text-accent">Pegged: devaluation risk not shown</div>}</> },
              { key: "rate", label: "Deposit rate %", render: (x: any) => <><input aria-label={`Rate for ${x.name}`} type="number" step="any" className="w-20" value={x.rate} onChange={(e) => setRates({ ...rates, [x.iso3]: e.target.value })} /><div className="text-[10px] text-muted">{x.from}</div></> },
              { key: "wht", label: "Withholding %", render: (x: any) => <input aria-label={`Withholding for ${x.name}`} type="number" step="any" className="w-16" value={x.tax} onChange={(e) => setWht({ ...wht, [x.iso3]: e.target.value })} /> },
              { key: "cautious", label: "Cautious, a year", right: true, sort: (x: any) => x.cautious?.annualizedReal, render: (x: any) => <Pct v={x.cautious?.annualizedReal} /> },
              { key: "real", label: "Unchanged FX, real", right: true, sort: (x: any) => x.r?.realReturn, render: (x: any) => <Pct v={x.r?.realReturn} /> },
              { key: "nom", label: "Nominal", right: true, sort: (x: any) => x.r?.nominalReturn, render: (x: any) => <Pct v={x.r?.nominalReturn} /> },
              { key: "profit", label: "Cautious real profit", right: true, sort: (x: any) => x.cautious?.realProfit, render: (x: any) => money(x.cautious?.realProfit, config.base) },
              { key: "worst", label: "Bad year", right: true, sort: (x: any) => x.worst, render: (x: any) => <Pct v={x.worst} /> },
              { key: "be", label: "Break-even move", right: true, sort: (x: any) => x.r?.breakEvenMove, render: (x: any) => (x.currency === config.base ? "—" : signed(x.r?.breakEvenMove)) },
              { key: "vol", label: "FX volatility", right: true, sort: (x: any) => x.vol, render: (x: any) => pct(x.vol, 1) },
              { key: "score", label: "Country", right: true, sort: (x: any) => x.risk.countryScore, render: (x: any) => <ScorePill score={x.risk.countryScore} /> },
              { key: "ins", label: "Deposit insurance", render: (x: any) => (x.risk.insurance?.limit ? `${num(x.risk.insurance.limit, 0)} ${x.risk.insurance.currency}` : <span className="text-accent">unverified</span>) },
              { key: "term", label: "Locked (months)", right: true, render: (x: any) => (x.r ? num(x.r.years * 12, 0) : "—") },
              { key: "status", label: "Basis", render: (x: any) => (x.r ? <StatusTag status={x.status} /> : <StatusTag status="Unavailable" />) },
            ]} />
          </Card>
          {done.length > 1 && (
            <Card title="Nominal vs real return" note="Estimates over the chosen term.">
              <Chart label="Comparison of nominal and real return" height={260} option={{ legend: {}, xAxis: { type: "category", data: done.map((x: any) => x.name) }, yAxis: { type: "value", name: "%" }, series: [{ name: "Nominal", type: "bar", data: done.map((x: any) => +(x.r.nominalReturn * 100).toFixed(2)) }, { name: "Real, unchanged FX", type: "bar", data: done.map((x: any) => +(x.r.realReturn * 100).toFixed(2)) }, { name: "Real, cautious", type: "bar", data: done.map((x: any) => (x.cautious.realReturn === null ? null : +(x.cautious.realReturn * 100).toFixed(2))) }, { name: "Real, bad currency year", type: "bar", data: done.map((x: any) => (x.worst === null ? null : +(x.worst * 100).toFixed(2))) }] }} />
            </Card>
          )}
        </>
      )}
    </div>
  );
}
