CREATE TABLE banks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  country_iso3 CHAR(3) NOT NULL REFERENCES countries(iso3),
  headquarters TEXT,
  website TEXT,
  classification TEXT,
  operating_currencies TEXT[] NOT NULL DEFAULT '{}',
  international_presence TEXT,
  foreign_customers TEXT NOT NULL DEFAULT 'unknown' CHECK (foreign_customers IN ('yes','no','unknown')),
  external_credit_score NUMERIC CHECK (external_credit_score BETWEEN 0 AND 100),
  source_id TEXT NOT NULL REFERENCES data_sources(id),
  source_url TEXT,
  data_class TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX banks_country ON banks (country_iso3);

CREATE TABLE bank_ownership (
  bank_id TEXT PRIMARY KEY REFERENCES banks(id) ON DELETE CASCADE,
  ownership_type TEXT NOT NULL,
  parent_name TEXT,
  parent_bank_id TEXT REFERENCES banks(id)
);

-- Amounts in millions of `currency_code`. NULL means not available.
CREATE TABLE bank_statements (
  id BIGSERIAL PRIMARY KEY,
  bank_id TEXT NOT NULL REFERENCES banks(id) ON DELETE CASCADE,
  fiscal_year INTEGER NOT NULL,
  currency_code CHAR(3) NOT NULL REFERENCES currencies(code),
  total_assets NUMERIC, total_liabilities NUMERIC, total_equity NUMERIC,
  total_deposits NUMERIC, total_loans NUMERIC, net_interest_income NUMERIC,
  net_profit NUMERIC, operating_income NUMERIC, operating_expenses NUMERIC,
  cash_and_equivalents NUMERIC, risk_weighted_assets NUMERIC, cet1_capital NUMERIC,
  tier1_capital NUMERIC, total_capital NUMERIC, non_performing_loans NUMERIC,
  loan_loss_reserves NUMERIC, loan_loss_provisions NUMERIC, interest_earning_assets NUMERIC,
  hqla NUMERIC, net_cash_outflows_30d NUMERIC, available_stable_funding NUMERIC,
  required_stable_funding NUMERIC, leverage_exposure NUMERIC, top20_deposits NUMERIC,
  published_at DATE NOT NULL,
  collected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  source_id TEXT NOT NULL REFERENCES data_sources(id),
  source_url TEXT,
  data_class TEXT NOT NULL,
  UNIQUE (bank_id, fiscal_year, published_at, source_id)
);

-- Materialised for audit; recomputable from bank_statements.
CREATE TABLE bank_ratios (
  statement_id BIGINT NOT NULL REFERENCES bank_statements(id) ON DELETE CASCADE,
  ratio_key TEXT NOT NULL,
  value DOUBLE PRECISION,
  computed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (statement_id, ratio_key)
);

CREATE TABLE financial_products (
  id TEXT PRIMARY KEY,
  bank_id TEXT REFERENCES banks(id) ON DELETE CASCADE,
  issuer_name TEXT NOT NULL,
  country_iso3 CHAR(3) NOT NULL REFERENCES countries(iso3),
  category TEXT NOT NULL CHECK (category IN ('savings','term_deposit','current_account','personal_loan','business_loan','mortgage','corporate_deposit','government_bond','money_market','other')),
  name TEXT NOT NULL,
  currency_code CHAR(3) NOT NULL REFERENCES currencies(code),
  interest_rate NUMERIC,
  rate_basis TEXT NOT NULL DEFAULT 'APR' CHECK (rate_basis IN ('APR','APY')),
  compounding TEXT NOT NULL DEFAULT 'annual',
  rate_type TEXT CHECK (rate_type IN ('fixed','floating')),
  is_promotional BOOLEAN NOT NULL DEFAULT FALSE,
  maturity_months INTEGER,
  min_amount NUMERIC,
  max_amount NUMERIC,
  upfront_fee NUMERIC,
  annual_fee NUMERIC,
  withdrawal_restrictions TEXT,
  early_termination TEXT,
  tax_treatment TEXT,
  repayment_terms TEXT,
  deposit_insured TEXT NOT NULL DEFAULT 'unknown' CHECK (deposit_insured IN ('yes','no','unknown','not_applicable')),
  effective_date DATE,
  last_verified_at DATE,
  source_id TEXT NOT NULL REFERENCES data_sources(id),
  source_url TEXT,
  data_class TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX financial_products_filter ON financial_products (category, currency_code, country_iso3);

CREATE TABLE product_eligibility (
  product_id TEXT NOT NULL REFERENCES financial_products(id) ON DELETE CASCADE,
  residency TEXT NOT NULL CHECK (residency IN ('resident','non_resident')),
  customer_type TEXT NOT NULL CHECK (customer_type IN ('individual','business')),
  status TEXT NOT NULL CHECK (status IN ('eligible','not_eligible','unknown')),
  note TEXT,
  PRIMARY KEY (product_id, residency, customer_type)
);
