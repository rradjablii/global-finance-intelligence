import { createContext, useCallback, useContext, useEffect, useState } from "react";

export interface Prefs {
  baseCurrency: string;
  residence: string;
  customerType: "individual" | "business";
  amount: number;
  taxRate: number;
  includeSimulated: boolean;
}
export const DEFAULT_PREFS: Prefs = { baseCurrency: "USD", residence: "USA", customerType: "individual", amount: 50000, taxRate: 0, includeSimulated: true };

export interface AppState {
  meta: any;
  prefs: Prefs;
  setPrefs: (p: Prefs) => void;
}
export const AppContext = createContext<AppState>(null!);
export const useApp = () => useContext(AppContext);

const TOKEN = "gfi-admin-token";
export const getToken = () => {
  try { return sessionStorage.getItem(TOKEN) ?? ""; } catch { return ""; }
};
export const setToken = (t: string) => {
  try { sessionStorage.setItem(TOKEN, t); } catch { /* storage unavailable */ }
};

export async function request(path: string, init: { method?: string; body?: unknown } = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (getToken()) headers.authorization = `Bearer ${getToken()}`;
  const res = await fetch(`/api${path}`, { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
  if (!res.ok) {
    const j = await res.json().catch(() => null);
    const issues = j?.error?.issues?.map((i: any) => `${i.path}: ${i.message}`).join("; ");
    throw new Error(issues || j?.error?.message || `Request failed (${res.status})`);
  }
  return res;
}
export const api = async <T = any>(path: string, init?: { method?: string; body?: unknown }): Promise<T> => {
  const res = await request(path, init);
  return res.status === 204 ? (undefined as T) : res.json();
};

export const withSim = (path: string, includeSimulated: boolean) =>
  includeSimulated ? path : `${path}${path.includes("?") ? "&" : "?"}simulated=0`;

/** GET with loading/error state. Stale responses are discarded. */
export function useData<T = any>(path: string | null) {
  const { prefs } = useApp();
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean; path?: string }>({ loading: true });
  const [tick, setTick] = useState(0);
  const url = path === null ? null : withSim(path, prefs.includeSimulated);
  useEffect(() => {
    if (url === null) return;
    let live = true;
    setState((s) => ({ ...s, loading: true, error: undefined }));
    api<T>(url).then(
      (data) => live && setState({ data, loading: false, path: url }),
      (e) => live && setState({ error: e.message, loading: false, path: url }),
    );
    return () => { live = false; };
  }, [url, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  // Never show data fetched for a different resource.
  const samePage = state.path?.split("?")[0] === url?.split("?")[0];
  return { data: samePage ? state.data : undefined, error: state.error, loading: state.loading, reload };
}
