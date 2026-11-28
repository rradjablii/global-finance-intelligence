-- Country-level rates: two countries sharing a currency may report equal values.
ALTER TABLE interest_rate_observations DROP CONSTRAINT interest_rate_observations_currency_code_rate_type_period_e_key;
CREATE UNIQUE INDEX interest_rate_unique ON interest_rate_observations
  (currency_code, COALESCE(country_iso3, ''), rate_type, period_end, source_id, published_at, rate);

-- Some regulators publish liquidity ratios without their components.
ALTER TABLE bank_statements ADD COLUMN reported_lcr NUMERIC;
ALTER TABLE bank_statements ADD COLUMN reported_nsfr NUMERIC;

-- Product terms change in place; every observed rate is also kept here.
CREATE TABLE product_rate_history (
  product_id TEXT NOT NULL REFERENCES financial_products(id) ON DELETE CASCADE,
  observed_at DATE NOT NULL,
  interest_rate NUMERIC,
  source_url TEXT,
  UNIQUE (product_id, observed_at, interest_rate)
);
