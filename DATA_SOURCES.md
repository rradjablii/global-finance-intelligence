# Data sources

Terms change; confirm each provider's current licence before redistributing or commercialising.

| Provider | Data used | Access | Terms (summary) | Natural refresh | Class stored |
|---|---|---|---|---|---|
| World Bank (WDI, WGI) | GDP, inflation, unemployment, central government debt and balance, current account, reserves, bank credit, capital/assets, NPL, governance | Public API, no key | CC BY 4.0 for most series | Annual; revised during the year | verified_institutional |
| ECB Data Portal | Month-end euro reference rates | Public API, no key | Reuse with attribution | Monthly (published daily upstream) | verified_official |
| BIS | Central bank policy rates | Public API, no key | BIS terms; attribution | Monthly | verified_official |
| FRED | 10-year government yields (`IRLTLT01<ISO2>M156N`, OECD-derived) | Free API key | FRED terms; some series carry third-party copyright | Monthly | verified_institutional |
| Manual import | Anything with a citable document | `POST /api/import` | Depends on the document | Ad hoc | chosen at import |
| Development fixtures | Everything else | Bundled | Not real | Static | simulated |

World Bank, ECB and BIS ingestion were run successfully on 2026-11-28. **FRED has only been
written, not run** (no key was available), so its series IDs are unverified.

## What is still simulated even after ingestion
Banks, statements and products; deposit, lending and 3-month rates; forward quotes;
government securities; capital adequacy and liquid-asset ratios; capital-control and
foreign-ownership indices; 10-year yields (without FRED).

## Reference data entered by hand (unverified)
Deposit-insurance scheme names and websites (limits are deliberately blank), exchange-rate
regime labels, and country codes and coordinates.

## Not connected
Credit ratings and other licensed data, geopolitical risk, news, live market or forward
quotes, bank filings (no automated extraction), product feeds, IMF and OECD APIs directly.

## Quality rules
- Real data replaces fixtures per series; the two are never mixed within one series.
- Observations are append-only. A changed value is stored as a new revision.
- `published_at`: World Bank uses its last-updated date, so it cannot reconstruct older
  vintages. ECB and BIS history uses the period end (an approximation); later revisions are
  dated when collected.
- Country inputs older than 4 years are shown but not scored.
- Coverage tiers count only real, recent core indicators: A ≥ 90%, B ≥ 70%, C ≥ 40%, D below.
- World Bank debt and fiscal series are **central** government, and "capital to assets" is not
  a regulatory capital ratio; both are labelled as such.
