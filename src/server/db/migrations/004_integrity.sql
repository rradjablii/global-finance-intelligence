CREATE FUNCTION forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: insert a revision instead', TG_TABLE_NAME;
END $$;

CREATE TRIGGER economic_observations_append_only BEFORE UPDATE OR DELETE ON economic_observations
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER interest_rates_append_only BEFORE UPDATE OR DELETE ON interest_rate_observations
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
CREATE TRIGGER exchange_rates_append_only BEFORE UPDATE OR DELETE ON exchange_rates
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Fixture sources may only carry the 'simulated' class, and nothing else may.
CREATE FUNCTION enforce_fixture_class() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE fixture BOOLEAN;
BEGIN
  SELECT is_fixture INTO fixture FROM data_sources WHERE id = NEW.source_id;
  IF fixture AND NEW.data_class <> 'simulated' THEN
    RAISE EXCEPTION 'fixture source % must use data_class simulated', NEW.source_id;
  END IF;
  IF NOT fixture AND NEW.data_class = 'simulated' THEN
    RAISE EXCEPTION 'simulated data must come from a fixture source, got %', NEW.source_id;
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['economic_observations','interest_rate_observations','exchange_rates','forward_rates','sovereign_securities','banks','bank_statements','financial_products'] LOOP
    EXECUTE format('CREATE TRIGGER %I BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION enforce_fixture_class()', t || '_fixture_class', t);
  END LOOP;
END $$;
