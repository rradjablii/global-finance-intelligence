export interface MyScenario {
  base: string; residence: string; capital: number; months: number; customer: "individual" | "business";
  risk: "low" | "moderate" | "high" | "very_high"; loanAmount: number; maxLoanRate: number;
  repayment: "amortizing" | "interest_only" | "bullet" | "balloon"; accessibleOnly: boolean;
  spread: number; taxRate: number; ownLoanRate: string; ownLoanCountry: string;
}

const KEY = "gfi-scenario";
export function loadScenario(base: string, residence: string, capital: number): MyScenario {
  const defaults: MyScenario = {
    base, residence, capital, months: 12, customer: "individual", risk: "moderate", loanAmount: capital, maxLoanRate: 15,
    repayment: "amortizing", accessibleOnly: false, spread: 0.5, taxRate: 0, ownLoanRate: "", ownLoanCountry: residence,
  };
  try {
    return { ...defaults, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return defaults;
  }
}
export function saveScenario(s: MyScenario) {
  try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage unavailable */ }
}

export function scanPath(s: MyScenario) {
  const p = new URLSearchParams({
    base: s.base, residence: s.residence, capital: String(s.capital), months: String(s.months), customer: s.customer, risk: s.risk,
    loanAmount: String(s.loanAmount), maxLoanRate: String(s.maxLoanRate / 100), repayment: s.repayment, accessibleOnly: String(s.accessibleOnly),
    spread: String(s.spread / 100), taxRate: String(s.taxRate / 100),
  });
  if (s.ownLoanRate !== "") { p.set("ownLoanRate", String(Number(s.ownLoanRate) / 100)); p.set("ownLoanCountry", s.ownLoanCountry); }
  return `/scanner?${p}`;
}
