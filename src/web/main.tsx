import { lazy, StrictMode, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation } from "react-router";
import "./styles.css";
import { api, AppContext, DEFAULT_PREFS, type Prefs } from "./lib/api.ts";
import { State } from "./components/ui.tsx";

const Overview = lazy(() => import("./pages/Overview.tsx"));
const Countries = lazy(() => import("./pages/Countries.tsx"));
const Country = lazy(() => import("./pages/Country.tsx"));
const Banks = lazy(() => import("./pages/Banks.tsx"));
const Bank = lazy(() => import("./pages/Bank.tsx"));
const Products = lazy(() => import("./pages/Products.tsx"));
const Opportunities = lazy(() => import("./pages/Opportunities.tsx"));
const Risk = lazy(() => import("./pages/Risk.tsx"));
const Lab = lazy(() => import("./pages/Lab.tsx"));
const Reports = lazy(() => import("./pages/Reports.tsx"));
const Data = lazy(() => import("./pages/Data.tsx"));
const Settings = lazy(() => import("./pages/Settings.tsx"));

const NAV: [string, string][] = [
  ["/", "Global overview"], ["/countries", "Countries"], ["/banks", "Banks"], ["/products", "Products"], ["/opportunities", "Opportunity scanner"],
  ["/risk", "Risk intelligence"], ["/lab", "Research lab"], ["/reports", "Reports"], ["/data", "Data sources"], ["/settings", "Settings"],
];

function App() {
  const [meta, setMeta] = useState<any>();
  const [prefs, setState] = useState<Prefs>(DEFAULT_PREFS);
  const [error, setError] = useState("");
  const [menu, setMenu] = useState(false);
  const location = useLocation();

  useEffect(() => {
    Promise.all([api("/meta"), api<Partial<Prefs>>("/settings").catch(() => ({}))]).then(
      ([m, saved]) => {
        setState({ ...DEFAULT_PREFS, ...saved });
        setMeta(m);
      },
      (e) => setError(e.message),
    );
  }, []);
  useEffect(() => setMenu(false), [location.pathname]);

  if (!meta) return <div className="p-8"><State loading error={error} /></div>;
  const setPrefs = (p: Prefs) => setState(p);
  const hasReal = meta.observationCounts.some((c: any) => c.data_class !== "simulated" && c.n > 0);
  const hasSim = meta.allowFixtures && prefs.includeSimulated;

  return (
    <AppContext.Provider value={{ meta, prefs, setPrefs }}>
      <div className="min-h-screen lg:grid lg:grid-cols-[200px_1fr]">
        <aside className="border-b lg:border-b-0 lg:border-r border-line bg-panel lg:sticky lg:top-0 lg:h-screen lg:overflow-y-auto">
          <div className="flex items-center justify-between px-4 py-3">
            <Link to="/" className="leading-tight">
              <div className="text-accent font-bold tracking-wide text-[12px]">GLOBAL FINANCIAL<br />INTELLIGENCE</div>
              <div className="text-[10px] text-muted mt-1">Where Capital Finds Its Opportunity.</div>
            </Link>
            <button className="btn lg:hidden" aria-expanded={menu} onClick={() => setMenu(!menu)}>Menu</button>
          </div>
          <nav className={`${menu ? "block" : "hidden"} lg:block pb-3`}>
            {NAV.map(([to, label]) => (
              <NavLink key={to} to={to} end={to === "/"} className={({ isActive }) => `block px-4 py-1.5 border-l-2 ${isActive ? "border-accent bg-panel2 text-ink" : "border-transparent text-muted"}`}>
                {label}
              </NavLink>
            ))}
          </nav>
        </aside>
        <div className="min-w-0">
          <header className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-1.5 text-[11px]">
            {hasSim ? (
              <span className="rounded border border-[#c792ea]/60 bg-[#c792ea]/10 px-2 py-0.5 text-[#c792ea]">
                DEVELOPMENT DATA — banks, products and rates marked SIMULATED are fictional. {hasReal ? "Some series are real; check badges." : "No real data loaded."}
              </span>
            ) : (
              <span className="text-good">Simulated data excluded.</span>
            )}
            <label className="ml-auto flex items-center gap-1.5 text-muted">
              <input type="checkbox" checked={prefs.includeSimulated} disabled={!meta.allowFixtures} onChange={(e) => setPrefs({ ...prefs, includeSimulated: e.target.checked })} />
              Include simulated
            </label>
            <span className="text-muted">Base {prefs.baseCurrency} · {meta.database === "pglite" ? "local database" : "PostgreSQL"}</span>
          </header>
          <main className="p-4 max-w-[1500px] mx-auto">
            <Suspense fallback={<State loading />}>
              <Routes>
                <Route path="/" element={<Overview />} />
                <Route path="/countries" element={<Countries />} />
                <Route path="/countries/:iso3" element={<Country />} />
                <Route path="/banks" element={<Banks />} />
                <Route path="/banks/:id" element={<Bank />} />
                <Route path="/products" element={<Products />} />
                <Route path="/opportunities" element={<Opportunities />} />
                <Route path="/risk" element={<Risk />} />
                <Route path="/lab" element={<Lab />} />
                <Route path="/reports" element={<Reports />} />
                <Route path="/data" element={<Data />} />
                <Route path="/settings" element={<Settings />} />
                <Route path="*" element={<p>Page not found. <Link className="underline" to="/">Back to overview</Link></p>} />
              </Routes>
            </Suspense>
          </main>
        </div>
      </div>
    </AppContext.Provider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>,
);
