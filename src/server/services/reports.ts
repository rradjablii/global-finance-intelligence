import { PDFDocument, StandardFonts, rgb, type PDFFont } from "pdf-lib";
import type { Queryable } from "../db/client.ts";
import { insertMany } from "../db/insert.ts";
import { countrySummaries, assessments } from "./countries.ts";
import { bankSummaries } from "./banks.ts";
import { listProducts } from "../repos/products.ts";
import { COUNTRY_MODEL, BANK_MODEL } from "../../core/scoring.ts";
import { RATIO_DEFINITIONS } from "../../core/ratios.ts";

export interface Section { heading: string; paragraphs?: string[]; table?: { columns: string[]; rows: (string | number | null)[][] } }
export interface ReportContent { title: string; generatedAt: string; containsSimulated: boolean; sections: Section[] }
export interface Item { type: string; id: string; label: string; snapshot?: any }

const pct = (v: number | null | undefined, scale = 100) => (v === null || v === undefined ? "missing" : `${(v * scale).toFixed(2)}%`);
const num = (v: number | null | undefined) => (v === null || v === undefined ? "missing" : Number(v.toFixed(2)));

export async function buildReport(q: Queryable, title: string, items: Item[], includeSimulated: boolean): Promise<ReportContent> {
  const countries = await countrySummaries(q, includeSimulated);
  const banks = await bankSummaries(q, includeSimulated);
  const products = (await listProducts(q, { includeSimulated, limit: 5000 })).items;
  const sections: Section[] = [];
  const data: Section[] = [];
  const risks = new Set<string>();
  const timestamps: (string | number | null)[][] = [];
  const classes = new Set<string>();
  const summary: string[] = [];

  /** Audit trail: the exact scores a report was built from. */
  const recordRun = async (modelId: string, version: string, results: [string, { score: number | null; coverage: number; confidence: number }][]) => {
    if (!results.length) return;
    const [run] = await q.query<{ id: string }>("INSERT INTO model_runs (model_id, version) VALUES ($1, $2) RETURNING id", [modelId, version]);
    await insertMany(q, "model_results", results.map(([subject_id, r]) => ({
      run_id: run.id, subject_id, score: r.score, coverage: r.coverage, confidence: r.confidence, detail: JSON.stringify(r),
    })));
  };

  const pickedCountries = items.filter((i) => i.type === "country").map((i) => countries.find((c) => c.iso3 === i.id)).filter((c) => !!c);
  await recordRun(COUNTRY_MODEL.id, COUNTRY_MODEL.version, pickedCountries.map((c) => [c.iso3, c.score]));
  if (pickedCountries.length) {
    data.push({
      heading: "Countries",
      table: {
        columns: ["Country", "Score", "Confidence", "Tier", "GDP growth %", "Inflation %", "Debt/GDP %", "Policy rate"],
        rows: pickedCountries.map((c) => [c.name, c.score.score ?? "insufficient", c.score.confidenceLabel, c.tier, num(c.indicators.gdp_growth?.value), num(c.indicators.inflation?.value), num(c.indicators.gov_debt_gdp?.value), pct(c.rates.policy?.value)]),
      },
    });
    for (const c of pickedCountries) {
      summary.push(`${c.name}: country score ${c.score.score ?? "not published"} (confidence ${c.score.confidenceLabel}, coverage tier ${c.tier}).`);
      data.push({ heading: `${c.name} assessment`, paragraphs: assessments(c).map((a) => a.text) });
      if (c.score.missing.length) risks.add(`${c.name}: missing ${c.score.missing.join(", ")}.`);
      for (const [key, v] of Object.entries(c.indicators))
        if (v) {
          timestamps.push([c.name, key, v.period, v.publishedAt, v.dataClass]);
          classes.add(v.dataClass);
        }
    }
  }

  const pickedBanks = items.filter((i) => i.type === "bank").map((i) => banks.find((b) => b.id === i.id)).filter((b) => !!b);
  await recordRun(BANK_MODEL.id, BANK_MODEL.version, pickedBanks.map((b) => [b.id, b.score]));
  if (pickedBanks.length) {
    data.push({
      heading: "Banks: ratios (latest fiscal year)",
      table: {
        columns: ["Ratio", ...pickedBanks.map((b) => b.name)],
        rows: [
          ["Stability score", ...pickedBanks.map((b) => b.score.score ?? "insufficient")],
          ...Object.entries(RATIO_DEFINITIONS).map(([key, d]) => [d.label, ...pickedBanks.map((b) => pct((b.ratios as any)?.[key]))]),
        ],
      },
    });
    for (const b of pickedBanks) {
      summary.push(`${b.name}: stability score ${b.score.score ?? "not published"} (confidence ${b.score.confidenceLabel}), FY${b.fiscalYear ?? "n/a"}.`);
      classes.add(b.data_class);
      const latest = b.years.at(-1);
      if (latest) timestamps.push([b.name, "financial statement", `FY${latest.fiscalYear}`, latest.publishedAt, latest.dataClass]);
      if (b.score.missing.length) risks.add(`${b.name}: missing ${b.score.missing.join(", ")}.`);
    }
  }

  const pickedProducts = items.filter((i) => i.type === "product").map((i) => products.find((p) => p.id === i.id)).filter((p) => !!p);
  if (pickedProducts.length) {
    data.push({
      heading: "Financial products",
      table: {
        columns: ["Institution", "Product", "Currency", "Rate", "Basis", "Months", "Protected", "Class"],
        rows: pickedProducts.map((p) => [p.issuer_name, p.name, p.currency_code, pct(p.interest_rate), p.rate_basis, p.maturity_months, p.deposit_insured, p.data_class]),
      },
    });
    for (const p of pickedProducts) {
      summary.push(`${p.name} (${p.issuer_name}): ${pct(p.interest_rate)} ${p.rate_basis} in ${p.currency_code}.`);
      classes.add(p.data_class);
      timestamps.push([p.name, "rate", p.effective_date, p.last_verified_at ?? "never verified", p.data_class]);
    }
  }

  for (const i of items.filter((x) => x.type === "opportunity" && x.snapshot)) {
    const s = i.snapshot;
    summary.push(`Saved opportunity: ${i.label}.`);
    data.push({ heading: `Opportunity: ${i.label}`, paragraphs: [...(s.why ?? [])] });
    for (const w of s.warnings ?? []) risks.add(`${i.label}: ${w}`);
    classes.add(s.containsSimulated ? "simulated" : "estimated");
  }
  for (const i of items.filter((x) => x.type === "scenario" && x.snapshot)) data.push({ heading: `Scenario: ${i.label}`, paragraphs: [JSON.stringify(i.snapshot)] });

  const containsSimulated = classes.has("simulated") || pickedCountries.some((c) => c.score.containsSimulated) || pickedBanks.some((b) => b.score.containsSimulated);
  if (containsSimulated) summary.unshift("WARNING: this report contains SIMULATED development data. It must not be used for any decision.");

  sections.push({ heading: "Executive summary", paragraphs: summary.length ? summary : ["No items selected."] });
  sections.push({
    heading: "Methodology",
    paragraphs: [
      `${COUNTRY_MODEL.name} v${COUNTRY_MODEL.version}: ${COUNTRY_MODEL.components.map((c) => `${c.label} ${c.weight}%`).join(", ")}. 0-100, higher = lower risk.`,
      `${BANK_MODEL.name} v${BANK_MODEL.version}: ${BANK_MODEL.components.map((c) => `${c.label} ${c.weight}%`).join(", ")}. 0-100, higher = more stable.`,
      "Each metric is mapped linearly between a worst and best bound; no score is published below 60% weight coverage. These are research metrics, not credit ratings.",
    ],
  });
  sections.push({ heading: "Underlying data and calculations", paragraphs: data.length ? [] : ["None."] }, ...data);
  if (pickedBanks.length)
    sections.push({ heading: "Calculations: ratio formulas", table: { columns: ["Ratio", "Formula"], rows: Object.values(RATIO_DEFINITIONS).map((d) => [d.label, d.formula]) } });
  sections.push({ heading: "Risks", paragraphs: risks.size ? [...risks] : ["No item-specific data gaps recorded. Market, credit, currency and liquidity risks still apply."] });
  sections.push({
    heading: "Limitations",
    paragraphs: [
      "Point-in-time research output; not investment, legal or tax advice.",
      "Scores depend on the chosen bounds and weights and on data quality.",
      "Eligibility, fees, taxes and capital controls must be confirmed with the institution and relevant authorities.",
    ],
  });
  const sources = await q.query<any>(
    `SELECT s.name, p.name AS provider, p.license, s.url, s.is_fixture FROM data_sources s JOIN data_providers p ON p.id = s.provider_id ORDER BY s.id`,
  );
  sections.push({ heading: "Sources", table: { columns: ["Source", "Provider", "License", "URL"], rows: sources.filter((s) => includeSimulated || !s.is_fixture).map((s) => [s.name, s.provider, s.license, s.url ?? "-"]) } });
  sections.push({ heading: "Data timestamps", table: { columns: ["Subject", "Item", "Reference period", "Published / verified", "Class"], rows: timestamps } });
  return { title, generatedAt: new Date().toISOString(), containsSimulated, sections };
}

/** Quotes every cell and neutralises spreadsheet formula injection in text. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replaceAll('"', '""')}"`;
}

export function toCsv(r: ReportContent): string {
  const lines: unknown[][] = [[r.title], ["Generated", r.generatedAt], ["Contains simulated data", r.containsSimulated ? "YES" : "no"]];
  for (const s of r.sections) {
    lines.push([], [s.heading]);
    for (const p of s.paragraphs ?? []) lines.push([p]);
    if (s.table) lines.push(s.table.columns, ...s.table.rows);
  }
  return lines.map((l) => l.map(csvCell).join(",")).join("\r\n");
}

/** Standard PDF fonts cover WinAnsi only; map or replace anything else. */
const ansi = (s: string) => s.replaceAll("→", "->").replaceAll("−", "-").replaceAll("≤", "<=").replaceAll("≥", ">=").replace(/[^\x20-\x7E\xA0-\xFF–—‘’“”•…€]/g, "?");

function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (let word of ansi(text).split(/\s+/)) {
    while (font.widthOfTextAtSize(word, size) > width) {
      let cut = word.length - 1;
      while (cut > 1 && font.widthOfTextAtSize(word.slice(0, cut), size) > width) cut--;
      if (line) lines.push(line);
      lines.push(word.slice(0, cut));
      line = "";
      word = word.slice(cut);
    }
    const next = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

export async function toPdf(r: ReportContent): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(ansi(r.title));
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 842;
  const H = 595;
  const M = 40;
  let page = doc.addPage([W, H]);
  let y = H - M;
  const need = (h: number) => {
    if (y - h < M) {
      page = doc.addPage([W, H]);
      y = H - M;
    }
  };
  const text = (s: string, size = 9, f = font, color = rgb(0.1, 0.1, 0.12)) => {
    for (const line of wrap(s, f, size, W - 2 * M)) {
      need(size + 4);
      y -= size + 4;
      page.drawText(line, { x: M, y, size, font: f, color });
    }
  };
  text("GLOBAL FINANCIAL INTELLIGENCE", 9, bold, rgb(0.4, 0.4, 0.45));
  text(r.title, 18, bold);
  text(`Generated ${r.generatedAt}`);
  if (r.containsSimulated) text("CONTAINS SIMULATED DATA - NOT FOR DECISIONS", 11, bold, rgb(0.75, 0.2, 0.1));
  for (const s of r.sections) {
    y -= 10;
    need(40);
    text(s.heading, 12, bold);
    for (const p of s.paragraphs ?? []) text(p);
    if (!s.table) continue;
    const n = s.table.columns.length;
    const col = (W - 2 * M) / n;
    const row = (cells: unknown[], f: PDFFont) => {
      const wrapped = cells.map((c) => wrap(String(c ?? "-"), f, 7.5, col - 6));
      const height = Math.max(1, ...wrapped.map((w) => w.length)) * 10;
      need(height);
      wrapped.forEach((lines, i) => lines.forEach((l, k) => page.drawText(l, { x: M + i * col, y: y - 10 - k * 10, size: 7.5, font: f })));
      y -= height;
    };
    row(s.table.columns, bold);
    for (const cells of s.table.rows) row(cells, font);
  }
  return doc.save();
}
