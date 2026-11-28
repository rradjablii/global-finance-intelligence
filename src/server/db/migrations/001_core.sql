CREATE TABLE regions (code TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE currencies (code CHAR(3) PRIMARY KEY, name TEXT NOT NULL);

CREATE TABLE countries (
  iso3 CHAR(3) PRIMARY KEY,
  iso2 CHAR(2) NOT NULL UNIQUE,
  iso_numeric CHAR(3) NOT NULL,
  name TEXT NOT NULL,
  region_code TEXT NOT NULL REFERENCES regions(code),
  currency_code CHAR(3) NOT NULL REFERENCES currencies(code),
  phase SMALLINT NOT NULL CHECK (phase BETWEEN 1 AND 3),
  exchange_rate_regime TEXT,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL
);

CREATE TABLE data_providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  url TEXT,
  license TEXT NOT NULL,
  access TEXT NOT NULL
);
CREATE TABLE data_sources (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL REFERENCES data_providers(id),
  name TEXT NOT NULL,
  url TEXT,
  is_fixture BOOLEAN NOT NULL DEFAULT FALSE,
  refresh_frequency TEXT
);
CREATE TABLE data_ingestion_jobs (
  id BIGSERIAL PRIMARY KEY,
  source_id TEXT NOT NULL REFERENCES data_sources(id),
  status TEXT NOT NULL CHECK (status IN ('running','succeeded','failed')),
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ,
  rows_inserted INTEGER NOT NULL DEFAULT 0,
  rows_skipped INTEGER NOT NULL DEFAULT 0,
  message TEXT
);

CREATE TABLE economic_indicators (
  code TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  unit TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT
);

-- Observations are append-only. A revision is a new row with a later published_at.
CREATE TABLE economic_observations (
  id BIGSERIAL PRIMARY KEY,
  indicator_code TEXT NOT NULL REFERENCES economic_indicators(code),
  country_iso3 CHAR(3) NOT NULL REFERENCES countries(iso3),
  value NUMERIC NOT NULL,
  unit TEXT NOT NULL,
  currency_code CHAR(3),
  period_end DATE NOT NULL,
  published_at DATE NOT NULL,
  collected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  source_id TEXT NOT NULL REFERENCES data_sources(id),
  source_url TEXT,
  data_class TEXT NOT NULL CHECK (data_class IN ('verified_official','verified_institutional','third_party','estimated','simulated','missing')),
  verification_status TEXT NOT NULL CHECK (verification_status IN ('verified','unverified','fixture')),
  quality_status TEXT NOT NULL DEFAULT 'ok' CHECK (quality_status IN ('ok','provisional','suspect')),
  UNIQUE (indicator_code, country_iso3, period_end, source_id, published_at, value)
);
CREATE INDEX economic_observations_lookup ON economic_observations (country_iso3, indicator_code, period_end DESC);

CREATE TABLE interest_rate_observations (
  id BIGSERIAL PRIMARY KEY,
  country_iso3 CHAR(3) REFERENCES countries(iso3),
  currency_code CHAR(3) NOT NULL REFERENCES currencies(code),
  rate_type TEXT NOT NULL CHECK (rate_type IN ('policy','interbank_3m','deposit_avg','lending_avg')),
  rate NUMERIC NOT NULL,
  period_end DATE NOT NULL,
  published_at DATE NOT NULL,
  collected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  source_id TEXT NOT NULL REFERENCES data_sources(id),
  source_url TEXT,
  data_class TEXT NOT NULL,
  verification_status TEXT NOT NULL,
  UNIQUE (currency_code, rate_type, period_end, source_id, published_at, rate)
);
CREATE INDEX interest_rate_lookup ON interest_rate_observations (currency_code, rate_type, period_end DESC);

-- rate = units of quote_currency per 1 unit of base_currency.
CREATE TABLE exchange_rates (
  id BIGSERIAL PRIMARY KEY,
  base_currency CHAR(3) NOT NULL REFERENCES currencies(code),
  quote_currency CHAR(3) NOT NULL REFERENCES currencies(code),
  rate_date DATE NOT NULL,
  rate NUMERIC NOT NULL CHECK (rate > 0),
  published_at DATE NOT NULL,
  collected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  source_id TEXT NOT NULL REFERENCES data_sources(id),
  data_class TEXT NOT NULL,
  UNIQUE (base_currency, quote_currency, rate_date, source_id, published_at, rate)
);
CREATE INDEX exchange_rates_lookup ON exchange_rates (quote_currency, rate_date);

CREATE TABLE forward_rates (
  id BIGSERIAL PRIMARY KEY,
  base_currency CHAR(3) NOT NULL REFERENCES currencies(code),
  quote_currency CHAR(3) NOT NULL REFERENCES currencies(code),
  quote_date DATE NOT NULL,
  tenor_months INTEGER NOT NULL CHECK (tenor_months > 0),
  spot_bid NUMERIC NOT NULL, spot_ask NUMERIC NOT NULL,
  forward_bid NUMERIC NOT NULL, forward_ask NUMERIC NOT NULL,
  source_id TEXT NOT NULL REFERENCES data_sources(id),
  data_class TEXT NOT NULL,
  CHECK (spot_bid <= spot_ask AND forward_bid <= forward_ask),
  UNIQUE (base_currency, quote_currency, quote_date, tenor_months, source_id)
);

CREATE TABLE sovereign_securities (
  id TEXT PRIMARY KEY,
  country_iso3 CHAR(3) NOT NULL REFERENCES countries(iso3),
  currency_code CHAR(3) NOT NULL REFERENCES currencies(code),
  name TEXT NOT NULL,
  tenor_months INTEGER NOT NULL,
  yield NUMERIC NOT NULL,
  as_of DATE NOT NULL,
  source_id TEXT NOT NULL REFERENCES data_sources(id),
  data_class TEXT NOT NULL
);

CREATE TABLE deposit_insurance_systems (
  country_iso3 CHAR(3) PRIMARY KEY REFERENCES countries(iso3),
  scheme_name TEXT NOT NULL,
  limit_amount NUMERIC,
  limit_currency CHAR(3),
  source_url TEXT,
  verified_at DATE,
  data_class TEXT NOT NULL
);
