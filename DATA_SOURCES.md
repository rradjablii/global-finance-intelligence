# Data sources

Terms change; confirm each provider's current licence before redistributing or commercialising.

| Provider (id) | Data used | Access | Terms (summary) | Cadence | Class |
|---|---|---|---|---|---|
| World Bank (`worldbank`) | Macro, fiscal, external, banking, governance; annual deposit and lending averages | Public API | CC BY 4.0 for most series | Annual | verified_institutional |
| ECB (`ecb`) | Month-end euro reference rates | Public API | Attribution | Monthly | verified_official |
| BIS (`bis`) | Policy rates | Public API | Attribution | Monthly | verified_official |
| ECB (`ecbrates`) | Euro-area household 1-year deposit and house-purchase loan rates (9 countries); CET1 of domestic banks (15 EU countries) | Public API | Attribution | Monthly / quarterly | verified_official |
| FRED (`fred`) | 10Y yields, 3M interbank, US 12M CD and 30Y mortgage averages, US Treasury yields | Free key | FRED terms; some third-party copyright | Daily to monthly | verified_institutional |
| FDIC (`fdic`) | Statements of the 150 largest US **insured banks** (not holding companies), five year-ends | Public API | US public data | Year-ends used | verified_official |
| EBA (`eba`) | EU/EEA bank statements, year-end 2024, covered countries only | Public files (about 140 MB) | Attribution | **Discontinued by the EBA; will not update** | verified_official |
| APRA (`apra`) | Capital and liquidity of 8 Australian banks, June figures | Public XLSX | CC BY 3.0 AU | Quarterly | verified_official |
| Australian banks (`cdr`) | Deposit and loan products of 8 banks (Consumer Data Right product reference data) | Public APIs, no key | Each bank's terms | Continuous | verified_institutional |
| BIS (`cpi`) | Monthly consumer price index from 2015, 40-odd areas including the euro area. **No Azerbaijan series** | Public API | Attribution | Monthly | verified |
| BIS (`bisfx`) | AZN, SAR, AED, QAR, BHD, KWD, RUB month-end rates, crossed to EUR with ECB USD | Public API | Attribution | Monthly | derived |
| IMF (`imf`) | World Economic Outlook inflation forecasts, current year +5 | Public API | IMF terms | April, October | forecast |
| ECB daily (on demand) | Latest reference rates for the calculator, cached 1 hour, not stored. Falls back to month-end. `LIVE_RATES=false` disables | Public API | Attribution | Daily | latest available |
| Manual import | Anything with a citable document | `POST /api/import` | Per document | Ad hoc | chosen at import |

All were run successfully on 2026-11-28/29. FRED had no 10Y or 3M series for a number of
markets; the Data sources page lists them. Two ING products were unavailable.

## Not available from any connected source
- **Bank products outside Australia** (except US Treasury yields). No UK, EU or US bank offers.
- **Forward FX quotes**, so no covered-interest-parity results.
- External credit ratings, geopolitical risk, news.
- Capital-control and foreign-ownership indices, banking liquid-asset ratios.
- Australian bank asset quality and profitability.
- LCR/NSFR for US and EU banks.

## Reference data entered by hand
Deposit-insurance limits were checked by web search on 2026-11-28 (a mix of official pages
and secondary sources; Singapore, Japan and EU figures rest partly on secondary ones). EU
members are recorded as EUR 100,000 although some apply a national-currency equivalent.
Scheme names, websites and exchange-rate regime labels are unverified.

## Quality rules
- Observations are append-only; changed values are new revisions. Product rates are updated
  in place and every observed rate is kept in `product_rate_history`.
- Bank statements are not re-versioned if a regulator restates a year already stored under the
  same publication date.
- `published_at` is approximate for most history (period end, or a typical release date);
  World Bank and FRED history carries collection or update dates, not original vintages.
- Country inputs older than 4 years are not scored; national average rates older than 2 years
  are not shown as current.
- Coverage tiers count recent core indicators: A ≥ 90%, B ≥ 70%, C ≥ 40%, D below.
- Deposit and lending "averages" differ in definition between ECB, FRED and World Bank.
- World Bank debt and fiscal series are **central** government.
- EBA "loans" include loans to banks, which affects loan-to-deposit; customer deposits exclude
  central banks and credit institutions. Single-year data gives no ROA, ROE or NIM.
