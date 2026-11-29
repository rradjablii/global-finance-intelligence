/**
 * Latest ECB daily reference rates (units per EUR), fetched on demand and kept
 * for an hour. Daily references, not live dealing prices.
 */
import { ecbCsv } from "../ingest/rates.ts";

export type DailyRates = Map<string, { perEur: number; date: string }>;
let cache: { at: number; rates: Promise<DailyRates> } | null = null;

export async function ecbDaily(f: typeof fetch = fetch): Promise<DailyRates> {
  if (cache && Date.now() - cache.at < 3_600_000) return cache.rates;
  const rates = ecbCsv(f, "EXR/D..EUR.SP00.A?lastNObservations=1").then((rows) => {
    const recent = Date.now() - 14 * 86_400_000;
    const out: DailyRates = new Map();
    // Discontinued currencies still return their old last value: skip them.
    for (const r of rows) if (Number(r.OBS_VALUE) > 0 && Date.parse(r.TIME_PERIOD) > recent) out.set(r.CURRENCY, { perEur: Number(r.OBS_VALUE), date: r.TIME_PERIOD });
    if (out.size) out.set("EUR", { perEur: 1, date: [...out.values()][0].date });
    return out;
  });
  cache = { at: Date.now(), rates };
  // A failure is not cached; callers fall back to stored month-end rates.
  rates.catch(() => (cache = null));
  return rates;
}
