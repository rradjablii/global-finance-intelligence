const DASH = "—";
const ok = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Fraction -> percent. */
export const pct = (v: number | null | undefined, dp = 2) => (ok(v) ? `${(v * 100).toFixed(dp)}%` : DASH);
/** Already-in-percent value. */
export const pc = (v: number | null | undefined, dp = 1) => (ok(v) ? `${v.toFixed(dp)}%` : DASH);
export const num = (v: number | null | undefined, dp = 2) => (ok(v) ? v.toLocaleString("en-US", { maximumFractionDigits: dp }) : DASH);
export const compact = (v: number | null | undefined) =>
  ok(v) ? v.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 }) : DASH;
export const signed = (v: number | null | undefined) => (ok(v) ? `${v > 0 ? "+" : ""}${(v * 100).toFixed(2)}%` : DASH);
export const scoreColor = (s: number | null | undefined) => (!ok(s) ? "#33415c" : s >= 70 ? "#3fbf8f" : s >= 45 ? "#d6a94a" : "#e5685f");
export const CATEGORY: Record<string, string> = {
  savings: "Savings", term_deposit: "Term deposit", current_account: "Current account", personal_loan: "Personal loan",
  business_loan: "Business loan", mortgage: "Mortgage", corporate_deposit: "Corporate deposit", government_bond: "Government bill/bond",
  money_market: "Money market", other: "Other",
};
