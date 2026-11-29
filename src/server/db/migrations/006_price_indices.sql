-- Monthly consumer price index and published inflation forecasts, append-only.
-- area is an ISO3 country code, or 'EMU' for the euro area.
CREATE TABLE price_indices (
  id BIGSERIAL PRIMARY KEY,
  area CHAR(3) NOT NULL,
  period_end DATE NOT NULL,
  value NUMERIC NOT NULL CHECK (value > 0),
  published_at DATE NOT NULL,
  collected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  source_id TEXT NOT NULL REFERENCES data_sources(id),
  UNIQUE (area, period_end, source_id, published_at, value)
);
CREATE INDEX price_indices_lookup ON price_indices (area, period_end);

CREATE TABLE inflation_forecasts (
  id BIGSERIAL PRIMARY KEY,
  area CHAR(3) NOT NULL,
  year INTEGER NOT NULL,
  value NUMERIC NOT NULL,
  published_at DATE NOT NULL,
  collected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  source_id TEXT NOT NULL REFERENCES data_sources(id),
  UNIQUE (area, year, source_id, published_at, value)
);
CREATE INDEX inflation_forecasts_lookup ON inflation_forecasts (area, year);

CREATE TRIGGER price_indices_append_only BEFORE UPDATE OR DELETE ON price_indices FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER inflation_forecasts_append_only BEFORE UPDATE OR DELETE ON inflation_forecasts FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
