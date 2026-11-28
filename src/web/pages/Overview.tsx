import { lazy, Suspense, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { useApp, useData } from "../lib/api.ts";
import { compact, num, pc, pct, scoreColor, signed, CATEGORY } from "../lib/format.ts";
import { Card, ClassBadge, Page, ScorePill, Select, SimTag, Stat, State, Table, TierBadge } from "../components/ui.tsx";
import { Chart, barOption, lineOption } from "../components/Chart.tsx";

const WorldMap = lazy(() => import("../components/WorldMap.tsx"));

type Indicator = { label: string; get: (c: any) => { value: number; dataClass: string } | null; format: (v: number) => string; higherIsBetter: boolean; series?: string };
const fromScore = (c: any) => (c.score.score === null ? null : { value: c.score.score, dataClass: c.score.containsSimulated ? "simulated" : "estimated" });
const INDICATORS: Record<string, Indicator> = {
  score: { label: "Country risk score", get: fromScore, format: (v) => String(v), higherIsBetter: true },
  deposit: { label: "Average deposit rate", get: (c) => c.rates.deposit, format: (v) => pct(v), higherIsBetter: true },
  lending: { label: "Average lending rate", get: (c) => c.rates.lending, format: (v) => pct(v), higherIsBetter: false },
  policy: { label: "Policy rate", get: (c) => c.rates.policy, format: (v) => pct(v), higherIsBetter: true },
  inflation: { label: "Inflation", get: (c) => c.indicators.inflation, format: (v) => pc(v), higherIsBetter: false, series: "inflation" },
  gov_yield_10y: { label: "10Y sovereign yield", get: (c) => c.indicators.gov_yield_10y, format: (v) => pc(v, 2), higherIsBetter: true, series: "gov_yield_10y" },
  gdp_growth: { label: "Real GDP growth", get: (c) => c.indicators.gdp_growth, format: (v) => pc(v), higherIsBetter: true, series: "gdp_growth" },
  gov_debt_gdp: { label: "Government debt / GDP", get: (c) => c.indicators.gov_debt_gdp, format: (v) => pc(v), higherIsBetter: false, series: "gov_debt_gdp" },
  fx: { label: "Currency 12M vs USD", get: (c) => (c.fx && c.currency_code !== "USD" ? { value: c.fx.change12mVsUsd, dataClass: c.fx.dataClass } : null), format: (v) => signed(v), higherIsBetter: true },
};

/** Green = favourable end of the range for this indicator. */
function shade(t: number) {
  const stops = [[229, 104, 95], [214, 169, 74], [63, 191, 143]];
  const [a, b] = t < 0.5 ? [stops[0], stops[1]] : [stops[1], stops[2]];
  const k = t < 0.5 ? t * 2 : (t - 0.5) * 2;
  return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k)).join(",")})`;
}

export default function Overview() {
  const { meta, prefs } = useApp();
  const nav = useNavigate();
  const [region, setRegion] = useState("");
  const [country, setCountry] = useState("");
  const [currency, setCurrency] = useState("");
  const [risk, setRisk] = useState("");
  const [indicator, setIndicator] = useState("score");
  const [years, setYears] = useState("10");
  const countries = useData("/countries");
  const banks = useData("/banks");
  const scan = useData(`/opportunities?baseCurrency=${prefs.baseCurrency}&residence=${prefs.residence}&customerType=${prefs.customerType}&amount=${prefs.amount}&taxRate=${prefs.taxRate}`);
  const chosen = INDICATORS[indicator];

  const rows = useMemo(() => {
    const band = (s: number | null) => (s === null ? "unscored" : s >= 70 ? "low" : s >= 45 ? "moderate" : "high");
    return (countries.data?.items ?? []).filter((c: any) =>
      (!region || c.region_code === region) && (!country || c.iso3 === country) && (!currency || c.currency_code === currency) && (!risk || band(c.score.score) === risk));
  }, [countries.data, region, country, currency, risk]);

  const covered = rows.filter((c: any) => c.coverage.present > 0);
  const median = (get: (c: any) => number | null | undefined) => {
    const v = covered.map(get).filter((x: any): x is number => typeof x === "number").sort((a: number, b: number) => a - b);
    return v.length ? v[Math.floor((v.length - 1) / 2)] : null;
  };
  const anySim = covered.some((c: any) => c.score.containsSimulated);

  const valued = rows.map((c: any) => ({ c, v: chosen.get(c) })).filter((x: any) => x.v);
  const min = Math.min(...valued.map((x: any) => x.v.value));
  const max = Math.max(...valued.map((x: any) => x.v.value));
  const mapData = valued.map(({ c, v }: any) => {
    const t = max === min ? 0.5 : (v.value - min) / (max - min);
    return {
      iso3: c.iso3, isoNumeric: c.iso_numeric, name: c.name, lat: c.latitude, lon: c.longitude,
      color: indicator === "score" ? scoreColor(v.value) : shade(chosen.higherIsBetter ? t : 1 - t),
      text: `${chosen.format(v.value)}${v.dataClass === "simulated" ? " (simulated)" : ""}`,
    };
  });
  const ranked = [...valued].sort((a: any, b: any) => (b.v.value - a.v.value) * (chosen.higherIsBetter ? 1 : -1));

  const visible = new Set(rows.map((c: any) => c.iso3));
  const bankRows = (banks.data?.items ?? []).filter((b: any) => visible.has(b.country_iso3) && b.score.score !== null).sort((a: any, b: any) => b.score.score - a.score.score);
  const inScope = (o: any) => visible.has(o.country);

  // Notable moves computed from stored series; there is no news feed.
  const developments = covered
    .filter((c: any) => c.fx && c.currency_code !== "USD")
    .filter((c: any, i: number, all: any[]) => all.findIndex((x) => x.currency_code === c.currency_code) === i)
    .sort((a: any, b: any) => Math.abs(b.fx.change12mVsUsd) - Math.abs(a.fx.change12mVsUsd))
    .slice(0, 6);

  const regions: [string, string][] = [...new Map<string, string>(meta.countries.map((c: any) => [c.region, c.regionName])).entries()];
  const asOf = covered.map((c: any) => c.rates.policy?.period).filter(Boolean).sort().at(-1);

  return (
    <Page title="Global overview" subtitle="The financial environment across covered markets. Filters apply to every panel.">
      <div className="flex flex-wrap gap-2 no-print">
        <Select label="Region" all="All regions" value={region} onChange={setRegion} options={regions} />
        <Select label="Country" all="All countries" value={country} onChange={setCountry} options={meta.countries.map((c: any) => [c.iso3, c.name])} />
        <Select label="Currency" all="All currencies" value={currency} onChange={setCurrency} options={meta.currencies.map((c: any) => [c.code, c.code])} />
        <Select label="Risk category" all="All risk levels" value={risk} onChange={setRisk} options={[["low", "Lower risk (≥70)"], ["moderate", "Moderate (45-69)"], ["high", "Elevated (<45)"], ["unscored", "Not scorable"]]} />
        <Select label="Indicator" value={indicator} onChange={setIndicator} options={Object.entries(INDICATORS).map(([k, v]) => [k, v.label])} />
        <Select label="Date range" value={years} onChange={setYears} options={[["3", "Last 3 years"], ["5", "Last 5 years"], ["10", "Last 10 years"], ["30", "All history"]]} />
      </div>

      <State loading={countries.loading} error={countries.error}>
        {countries.data && (
          <>
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
              <Stat label="Markets with data" value={`${covered.length} / ${rows.length}`} sub={<SimTag show={anySim} />} />
              <Stat label="Median policy rate" value={pct(median((c) => c.rates.policy?.value))} sub={asOf ? `as of ${asOf}` : "no data"} />
              <Stat label="Median inflation" value={pc(median((c) => c.indicators.inflation?.value))} />
              <Stat label="Median 10Y yield" value={pc(median((c) => c.indicators.gov_yield_10y?.value), 2)} />
              <Stat label="Median country score" value={num(median((c) => c.score.score), 0)} sub="higher = lower risk" />
              <Stat label="Tier A / B markets" value={`${rows.filter((c: any) => c.tier === "A").length} / ${rows.filter((c: any) => c.tier === "B").length}`} sub="real data only" />
            </div>

            <div className="grid xl:grid-cols-[2fr_1fr] gap-3">
              <Card title={`World map · ${chosen.label}`} note="Grey: not covered or no data. Green is the favourable end of the visible range. Click a country to open it.">
                <Suspense fallback={<State loading />}><WorldMap data={mapData} onSelect={(iso3) => nav(`/countries/${iso3}`)} /></Suspense>
              </Card>
              <Card title={`Ranking · ${chosen.label}`}>
                <div className="max-h-[340px] overflow-y-auto">
                  <Table rows={ranked} rowKey={(r: any) => r.c.iso3} empty="No data for this selection." columns={[
                    { key: "name", label: "Country", render: (r: any) => <Link to={`/countries/${r.c.iso3}`}>{r.c.name}</Link> },
                    { key: "v", label: "Value", right: true, render: (r: any) => chosen.format(r.v.value), sort: (r: any) => r.v.value },
                    { key: "c", label: "Class", render: (r: any) => <ClassBadge value={r.v.dataClass} /> },
                  ]} />
                </div>
              </Card>
            </div>

            <IndicatorHistory indicator={indicator} codes={ranked.slice(0, 5).map((r: any) => r.c.iso3)} years={Number(years)} />

            <div className="grid xl:grid-cols-2 gap-3">
              <Card title="Interest rates: deposit vs lending (annual average)">
                <Chart label="Deposit and lending rates by currency" option={rateChart(covered)} />
              </Card>
              <Card title="Inflation">
                <Chart label="Inflation by country" option={barOption(covered.filter((c: any) => c.indicators.inflation).map((c: any) => c.iso3), covered.filter((c: any) => c.indicators.inflation).map((c: any) => +c.indicators.inflation.value.toFixed(2)))} />
              </Card>
              <Card title="Sovereign 10Y yields">
                <Chart label="Ten year government yields" option={barOption(covered.filter((c: any) => c.indicators.gov_yield_10y).map((c: any) => c.iso3), covered.filter((c: any) => c.indicators.gov_yield_10y).map((c: any) => +c.indicators.gov_yield_10y.value.toFixed(2)))} />
              </Card>
              <Card title="Largest currency moves, 12 months vs USD" note="Computed from stored month-end rates. No news feed is connected.">
                <Table rows={developments} rowKey={(c: any) => c.currency_code} columns={[
                  { key: "currency_code", label: "Currency" },
                  { key: "chg", label: "12M change", right: true, render: (c: any) => <span className={c.fx.change12mVsUsd >= 0 ? "text-good" : "text-bad"}>{signed(c.fx.change12mVsUsd)}</span> },
                  { key: "vol", label: "Volatility", right: true, render: (c: any) => pct(c.fx.volatilityVsUsd, 1) },
                  { key: "cls", label: "Class", render: (c: any) => <ClassBadge value={c.fx.dataClass} /> },
                ]} />
              </Card>
              <Card title="Country risk ranking">
                <Table limit={10} rows={[...rows].filter((c: any) => c.score.score !== null).sort((a: any, b: any) => b.score.score - a.score.score)} rowKey={(c: any) => c.iso3} columns={[
                  { key: "name", label: "Country", render: (c: any) => <Link to={`/countries/${c.iso3}`}>{c.name}</Link> },
                  { key: "score", label: "Score", right: true, render: (c: any) => <ScorePill score={c.score.score} simulated={c.score.containsSimulated} /> },
                  { key: "conf", label: "Confidence", render: (c: any) => c.score.confidenceLabel },
                  { key: "tier", label: "Tier", render: (c: any) => <TierBadge tier={c.tier} /> },
                ]} />
              </Card>
              <Card title="Banking stability ranking">
                <State loading={banks.loading} error={banks.error}>
                  <Table limit={10} rows={bankRows} rowKey={(b: any) => b.id} columns={[
                    { key: "name", label: "Bank", render: (b: any) => <Link to={`/banks/${b.id}`}>{b.name}</Link> },
                    { key: "score", label: "Score", right: true, render: (b: any) => <ScorePill score={b.score.score} simulated={b.score.containsSimulated} /> },
                    { key: "assets", label: "Assets (m)", right: true, render: (b: any) => `${compact(b.totalAssets)} ${b.statementCurrency ?? ""}` },
                  ]} />
                </State>
              </Card>
              <Card title={`Deposit markets · risk-adjusted (${prefs.baseCurrency})`} actions={<Link className="text-accent" to="/opportunities">Scanner →</Link>}>
                <State loading={scan.loading} error={scan.error}>
                  <Table limit={8} rows={(scan.data?.rankings.deposits ?? []).filter(inScope)} rowKey={(o: any) => o.id} columns={[
                    { key: "title", label: "Product", render: (o: any) => <>{o.title}<div className="text-muted text-[11px]">{o.countryName} · {CATEGORY[o.category]} · {o.currency}</div></> },
                    { key: "net", label: "Net p.a.", right: true, render: (o: any) => pct(o.netReturn) },
                    { key: "adj", label: "Risk-adj.", right: true, render: (o: any) => pct(o.riskAdjusted) },
                    { key: "sim", label: "", render: (o: any) => <SimTag show={o.containsSimulated} /> },
                  ]} />
                </State>
              </Card>
              <Card title="Potential borrowing markets">
                <State loading={scan.loading} error={scan.error}>
                  <Table limit={8} rows={(scan.data?.rankings.borrowing ?? []).filter(inScope)} rowKey={(o: any) => o.id} columns={[
                    { key: "title", label: "Loan", render: (o: any) => <>{o.title}<div className="text-muted text-[11px]">{o.countryName} · {o.currency}</div></> },
                    { key: "cost", label: "Effective cost", right: true, render: (o: any) => pct(o.effectiveCost) },
                    { key: "adj", label: "Risk-adj.", right: true, render: (o: any) => pct(o.riskAdjustedCost) },
                    { key: "sim", label: "", render: (o: any) => <SimTag show={o.containsSimulated} /> },
                  ]} />
                </State>
              </Card>
            </div>

            <Card title="Data freshness and coverage" note="Tiers count non-simulated core indicators only: A ≥90%, B ≥70%, C ≥40%, D below.">
              <Table limit={40} rows={rows} rowKey={(c: any) => c.iso3} columns={[
                { key: "name", label: "Country", render: (c: any) => <Link to={`/countries/${c.iso3}`}>{c.name}</Link>, sort: (c: any) => c.name },
                { key: "phase", label: "Phase", render: (c: any) => c.phase, sort: (c: any) => c.phase },
                { key: "tier", label: "Tier", render: (c: any) => <TierBadge tier={c.tier} />, sort: (c: any) => c.tier },
                { key: "real", label: "Real", right: true, render: (c: any) => `${c.coverage.real}/${c.coverage.required}`, sort: (c: any) => c.coverage.real },
                { key: "sim", label: "Simulated", right: true, render: (c: any) => c.coverage.simulated },
                { key: "gdp", label: "Latest annual data", render: (c: any) => c.indicators.inflation?.period ?? "none" },
                { key: "rate", label: "Latest policy rate", render: (c: any) => c.rates.policy?.period ?? "none" },
              ]} />
            </Card>
          </>
        )}
      </State>
    </Page>
  );
}

function rateChart(countries: any[]) {
  const unique = countries.filter((c, i) => c.rates.deposit && countries.findIndex((x) => x.currency_code === c.currency_code) === i);
  const bar = (name: string, key: "deposit" | "lending") => ({ name, type: "bar", data: unique.map((c) => (c.rates[key] ? +(c.rates[key].value * 100).toFixed(2) : null)) });
  return { legend: {}, xAxis: { type: "category", data: unique.map((c) => c.currency_code) }, yAxis: { type: "value", name: "%" }, series: [bar("Deposit", "deposit"), bar("Lending", "lending")] };
}

/** History for the selected indicator over the chosen date range. */
function IndicatorHistory({ indicator, codes, years }: { indicator: string; codes: string[]; years: number }) {
  const spec = INDICATORS[indicator];
  const rateType = { deposit: "deposit_avg", lending: "lending_avg", policy: "policy" }[indicator];
  const wanted = spec.series || rateType ? codes : [];
  // Fixed number of hook slots: up to five countries.
  const results = [0, 1, 2, 3, 4].map((i) => useData(wanted[i] ? `/countries/${wanted[i]}` : null));
  if (!wanted.length) return null;
  const cutoff = `${new Date().getFullYear() - years}-01-01`;
  const series = wanted.map((code, i) => {
    const d = results[i].data;
    if (!d || d.summary.iso3 !== code) return null;
    const points = rateType ? d.rates.find((r: any) => r.type === rateType)?.points : d.series.find((s: any) => s.code === spec.series)?.points;
    const scale = rateType ? 100 : 1;
    return { name: d.summary.name, points: (points ?? []).filter((p: any) => p.period >= cutoff).map((p: any) => [p.period, +(p.value * scale).toFixed(3)] as [string, number]) };
  }).filter((s) => s !== null);
  return (
    <Card title={`History · ${spec.label} · top ${wanted.length} of ranking`}>
      <Chart label={`History of ${spec.label}`} option={lineOption(series, "%")} />
    </Card>
  );
}
