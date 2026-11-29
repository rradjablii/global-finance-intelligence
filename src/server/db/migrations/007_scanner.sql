-- Consumer credit is distinct from mortgage ("lending_avg" in the euro area and US).
ALTER TABLE interest_rate_observations DROP CONSTRAINT interest_rate_observations_rate_type_check;
ALTER TABLE interest_rate_observations ADD CONSTRAINT interest_rate_observations_rate_type_check
  CHECK (rate_type IN ('policy','interbank_3m','deposit_avg','lending_avg','consumer_loan'));
-- Published comparison rate (includes standard fees) and the bank's stated eligibility conditions.
ALTER TABLE financial_products ADD COLUMN comparison_rate NUMERIC;
ALTER TABLE financial_products ADD COLUMN conditions TEXT;
