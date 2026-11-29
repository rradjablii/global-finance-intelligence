# Financial methodology

Rates are decimal fractions internally; time is in years. Money arithmetic uses decimal.js
(34 digits, banker's rounding, rounded to cents at output). Statistics and simulation use
floating point.

## FX convention
**S = units of domestic currency per 1 unit of foreign currency.** A rise in S is foreign
appreciation. Stored rates are units of currency per EUR; crosses are derived from them.

## Interest
- Growth factor: simple `1 + r·t`; periodic `(1 + r/m)^(m·t)`; continuous `e^(r·t)`.
- APY = growth over one year − 1; APR is its inverse.
- Day count (library): ACT/360, ACT/365, 30/360. Product returns use months/12.
- Deposit: net = gross − tax on positive interest − fees; real = `(1+net)/(1+inflation) − 1`.
- Loan: level monthly payment `P·r/(1−(1+r)^−n)` with r = annual/12; each line rounded to
  cents, last payment absorbs the residual. Effective cost = annualised IRR of net proceeds
  against payments.
- Spread: `P·(deposit − borrow)·t − tax on interest − costs`. **Not arbitrage profit.**

## Carry
```
Domestic return = (1 + foreign return) × (S1 / S0) − 1
Net return      = Domestic return − domestic borrowing cost − other costs
Break-even S1   = S0 × (1 + borrowing + costs) / (1 + foreign return)
```
Tax applies to positive foreign interest only. The scanner funds at the base-currency policy
rate plus a margin and invests at the other policy rate. It ranks by net return **after
repeating any adverse annualised move of the last 36 months**, divided by 36-month annualised
volatility. A favourable trend is not credited, and the trend is not a forecast.

## Carry trade finder
Borrow in one market, deposit in another, one year, before tax and fees.
`net = (1 + deposit) × (1 + relative move) − 1 − loan`, where the relative move is the deposit
currency measured in the funding currency. Scenarios: no move; last 12 months repeated; any
adverse 36-month annualised trend repeated (used for ranking); worst historical 12 months.
"In base terms" is `(1 + rate) × (1 + 12-month move) − 1`; hedged uses a theoretical forward
from policy rates. Bases: national averages, or policy / 3-month rate with a loan margin
(the deposit side then earns the benchmark itself).

## Real-return engine (`src/core/accrual.ts`, `realreturn.ts`, `inflation.ts`)
Exchange rates here are **base currency per unit of deposit currency**.

**Deposit schedule.** Periodic compounding applies `(1 + r/m)` per contractual period, with a
fractional exponent for stubs; simple interest uses the chosen day count; custom schedules
capitalise at listed dates. Withholding is deducted whenever interest is credited. Paid-out
interest earns the reinvestment rate (simple). A mid-period rate change splits the period.
Early withdrawal ends the schedule at that date, optionally at a penalty rate for the whole
holding and/or forfeiting a share of interest, plus a fixed charge. With periodic payouts the
penalty rate is applied to the whole period as a clawback.

**Conversion and cost.**
```
principal = (capital − entry fees) / (spot0 × (1 + spread in))
foreign end = balance − foreign fees − monthly fee × months started
final = foreign end × spot1 × (1 − spread out) − exit fees − home tax − currency-gain tax
home tax = max(0, rate × interest × spot1 − credited withholding)   (assessed at maturity)
nominal = final / capital − 1
real = (1 + nominal) / (CPI1/CPI0) − 1;   real profit = final / (CPI1/CPI0) − capital
```
Decomposition: interest and withholding at spot0; currency effect = (principal + interest −
withholding − foreign fees) × (spot1 − spot0); taxes; costs. The four sum exactly to nominal
profit. Break-even rates solve final = capital, and final = capital × CPI factor.

**Inflation.** Finished periods use index levels of the start and end months, or nothing.
Future periods use IMF forecasts compounded by calendar days, the latest published
year-on-year rate held constant, or the user's figure, each labelled.

**Currency scenarios.** Unchanged; recent trend (annualised change over 36 months); ±1σ of the
last 60 monthly returns scaled by √t; user-defined. None is a forecast. Pegged currencies
show near-zero volatility and are flagged, since devaluation risk is invisible in history.

**Comparison ranking.** "Cautious" = unchanged rate, or the recent trend if that is worse.
No composite score is formed.

**Carry.** Borrow `L` funding units, convert at the cross with spread, deposit, convert back.
`profit = (deposit balance × end cross − L × (1 + rb × t)) × funding rate to base − fees − tax`
on positive profit. With margin, returns are on equity and real equity return is
`(1 + R)/CPI − 1`; without, return is on notional and only the profit is deflated.
Covered: the end cross is a forward quote, or the CIP estimate
`S × (1 + r_fund t)/(1 + r_invest t)` less half the spread, labelled theoretical.

**Not modelled:** margin calls, collateral, credit approval, amortising funding, progressive
or treaty tax rules, bid/ask from markets, hedge mismatch under variable rates.

**Precision.** Interest accrual uses 34-digit decimals; conversion and statistics use double
precision. Rounding is for display only.

## Opportunity discovery (`services/scanner.ts`, `core/cashflow.ts`, `core/risk.ts`)
**Sources.** Deposits: bank-published products and government securities (offers), national
average deposit rates (leads). Loans: bank-published personal or business loans excluding
purpose-restricted ones, consumer-credit averages (euro area, US), World Bank average lending
rates elsewhere, and a user's own offer. Mortgage, policy and market rates are never used.
Products whose published conditions mention residency or citizenship are excluded for people
living elsewhere (a text match, so confirm with the bank).

**Offers vs leads.** A result counts as an opportunity only if every side is a published
offer, a government security or the user's own offer. Anything using an average is listed
separately as a research lead.

**Borrow and deposit.** Net loan proceeds are converted and deposited. Each monthly payment is
converted at that month's rate; the deposit returns at maturity; any debt then outstanding is
repaid from it. Every flow is deflated to the start: `real = Σ flow_m / CPI^(m/H)`. Cost uses
the published comparison rate where available. "Own money needed" is the peak cumulative
shortfall. The annual figure is real profit per year on the amount borrowed; no internal rate
of return is shown for flows where it is meaningless. Own-money cases use the deposit engine
and are compared with holding cash.

**Headline basis (cautious).** Adverse 36-month currency trends repeat; favourable ones are
ignored. **Pessimistic** is the worse of that and −1σ over the term; for pegged pairs it is an
assumed 20% devaluation. Break-even is the deposit-currency move giving zero real profit.

**Risk** is the worst single factor: no conversion Low; volatility <5% Low, <10% Moderate,
<20% High, else Very high; pegged High; a fall over 10% a year Very high; country score ≥60
Low, ≥45 Moderate, ≥30 High, else Very high; unconfirmed deposit protection or use of an
average Moderate; rate far above the money market High; borrowing at least Moderate, and High
with currency exposure.

**Ranking** is by cautious real profit among results within the chosen risk limit, at most two
per currency pair. Liquidity and bank score are shown or warned about, not ranked on.

**Limits.** Conversion spread is an assumption; tax is zero unless entered; fees outside a
comparison rate, early-repayment charges, collateral, credit approval and investment-use
restrictions are not modelled.

## Covered interest parity
`F = S × (1 + r_d·t) / (1 + r_f·t)`. The two round trips use the correct bid/ask side and
subtract transaction costs. No forward quotes are connected, so the scanner currently shows nothing here. Only 3-month tenors are scanned; money-market bid/ask is assumed
at mid ±15bp and cost at 2bp. Collateral, funding, counterparty risk and access are ignored,
so a positive value is a theoretical deviation, never an executable opportunity.

## Statistics
Volatility = sample SD × √periods. Sharpe = excess mean / SD, annualised. Sortino uses
downside deviation over all observations. VaR 95% = loss at the 5th percentile (linear
interpolation, historical); Expected Shortfall = mean loss at or beyond it; both need ≥ 20
returns. Max drawdown = largest peak-to-trough fall. Correlation is Pearson; regression is OLS.

## Monte Carlo
Exchange rate follows geometric Brownian motion, monthly steps, seeded generator. No jumps,
fat tails or rate uncertainty. At most 25,000 paths and 3,000,000 steps per request.

## Backtest
Monthly. Each decision uses the latest observation whose publication date is on or before the
decision date, including the revision known then. Position held when differential >
threshold; switching cost on each change. See DATA_SOURCES.md for publication-date limits.

## Bank ratios
CET1, Tier 1, total capital over RWA; NPL / loans; reserves / NPL; provisions / average
loans; LCR; NSFR; loans / deposits; net profit / average assets and equity; NII / average
earning assets; expenses / operating income; Tier 1 / leverage exposure; top-20 deposits /
deposits; deposits / liabilities. A missing input gives no ratio. Average-balance ratios need
the immediately preceding year.

## Scores (version 1.0.0)
0–100, **higher = safer** (so a high Country Risk Score means *low* risk). Each metric maps
linearly from a "worst" to a "best" bound and is clamped; bounds are in
`src/core/scoring.ts` and are judgemental, not statistically calibrated.

| Bank Stability | % | Country Risk | % |
|---|---|---|---|
| Capital | 25 | Sovereign | 25 |
| Asset quality | 20 | Fiscal | 20 |
| Liquidity | 20 | External | 20 |
| Profitability | 15 | Macro stability | 15 |
| Funding | 10 | Currency & convertibility | 10 |
| External creditworthiness | 10 | Institutions | 10 |

- Coverage = share of model weight backed by data. **Below 60% no score is published.**
- Confidence = coverage weighted by data class (official 1, institutional 0.9, third party
  0.7, estimated 0.5; the test-only simulated class 0.3).
- The score reweights over components that have data, so missing components do not count as zero.
- Government debt appears in both Sovereign and Fiscal, which gives it extra influence.
- USD currency volatility is measured against EUR.
- Custom weights: bank page in the UI; `?weights=` on the country and bank APIs.

## Opportunity ranking
Net return: deposit return after fees and your tax rate, conversion cost each way, annualised.
Foreign currency assumes an unchanged spot, or if hedged a theoretical forward from policy
rates. Products are excluded (with a reason) when ineligible, below minimum, too long or
missing data. A loan without a published term uses the effective annual equivalent of its
advertised rate, excluding fees. Unknown eligibility is kept and flagged unless you require confirmation.

```
Risk penalty = 0.5 × FX volatility (if unhedged)
             + 3% × (100 − bank score)/100
             + 2% × (100 − country score)/100
             + 0.25% if not insured (government securities exempt)
Risk-adjusted return = net return − risk penalty
```
This is a **research heuristic with chosen weights**, not an expected-loss model. It does not
price liquidity, lock-up or capital controls separately (they appear as warnings or through
the country score).

| Ranking | Rule |
|---|---|
| Highest return | net return |
| Lowest risk | smallest penalty |
| Risk-adjusted | net − penalty |
| Best deposits | insured, non-promotional, bank score ≥ 50, by risk-adjusted |
| Borrowing | effective cost + 0.5 × FX volatility if foreign |
| Spreads | positive deposit − personal or business loan combinations (home loans excluded) |
| Carry, parity | as above |

## Risk matrix and stress
Matrix dimensions are simple linear mappings of the indicators listed on the page.
Geopolitical risk is not assessed. Stress applies instantaneous shocks:
`((1 + r'·t)(1 + fx) − 1)/t`, where r' includes the rate shift for floating products and a
liquidity cost. Score penalties are illustrative. Parameters are in `src/core/stress.ts`.

## General limitations
No tax rules by country, no transfer fees beyond the conversion cost, no credit approval or
collateral modelling, no intraday or live prices.
