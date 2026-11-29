import { useState } from "react";
import { useSearchParams } from "react-router";
import { Card, State, Tabs } from "../../components/ui.tsx";
import { useApp, useData } from "../../lib/api.ts";
import { Basics, Methodology, SharedSettings } from "./parts.tsx";
import { defaultConfig, type Config } from "./model.ts";
import RealReturn from "./RealReturn.tsx";
import CarryTrade from "./CarryTrade.tsx";
import Compare from "./Compare.tsx";
import RateFinder from "./RateFinder.tsx";

const TABS: [string, string][] = [["deposit", "Real return on a deposit"], ["carry", "Carry trade"], ["compare", "Compare countries"], ["rates", "Rate finder"]];

export default function Advanced() {
  const { prefs } = useApp();
  const [params, setParams] = useSearchParams();
  // "tool" keeps these tabs apart from the page's own; old ?tab= links still resolve.
  const requested = params.get("tool") ?? params.get("tab");
  const tab = TABS.some(([id]) => id === requested) ? requested! : "deposit";
  const [config, setConfig] = useState<Config>(() => ({ ...defaultConfig(prefs.baseCurrency, prefs.residence), capital: String(prefs.amount) }));
  const set = (patch: Partial<Config>) => setConfig((c) => ({ ...c, ...patch }));
  const ctx = useData(tab === "deposit" ? `/real-return/context?base=${config.base}&residence=${config.residence}&destinations=${config.dest}` : null);
  const dest = ctx.data?.destinations[0];

  return (
    <div className="space-y-4">
      <p className="text-muted">Manual calculators: you choose the countries, rates, taxes and fees.</p>
      <Tabs tabs={TABS} value={tab} onChange={(t) => setParams({ tab: "advanced", tool: t }, { replace: true })} />
      {tab !== "rates" && (
        <Card title="Your investment">
          <div className="space-y-3">
            <Basics config={config} set={set} />
            <SharedSettings config={config} set={set} />
          </div>
        </Card>
      )}
      {tab === "deposit" && (
        <State loading={ctx.loading} error={ctx.error}>
          {ctx.data && dest && dest.iso3 === config.dest && ctx.data.base.currency === config.base ? <RealReturn config={config} set={set} ctx={ctx.data} dest={dest} /> : <p className="text-muted">Loading market data…</p>}
        </State>
      )}
      {tab === "carry" && <><CarryTrade config={config} set={set} /><Methodology /></>}
      {tab === "compare" && <><Compare config={config} /><Methodology /></>}
      {tab === "rates" && <RateFinder />}
    </div>
  );
}
