CREATE TABLE model_definitions (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT);
CREATE TABLE model_versions (
  model_id TEXT NOT NULL REFERENCES model_definitions(id),
  version TEXT NOT NULL,
  config JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (model_id, version)
);
CREATE TABLE model_runs (
  id BIGSERIAL PRIMARY KEY,
  model_id TEXT NOT NULL,
  version TEXT NOT NULL,
  weights JSONB,
  run_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (model_id, version) REFERENCES model_versions(model_id, version)
);
CREATE TABLE model_results (
  run_id BIGINT NOT NULL REFERENCES model_runs(id) ON DELETE CASCADE,
  subject_id TEXT NOT NULL,
  score INTEGER,
  coverage DOUBLE PRECISION NOT NULL,
  confidence DOUBLE PRECISION NOT NULL,
  detail JSONB NOT NULL,
  PRIMARY KEY (run_id, subject_id)
);

CREATE TABLE risk_scenarios (id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT, shock JSONB NOT NULL);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner','analyst','viewer')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE user_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  preferences JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE saved_research (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL CHECK (item_type IN ('country','bank','product','opportunity','scenario')),
  item_id TEXT NOT NULL,
  label TEXT NOT NULL,
  snapshot JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, item_type, item_id)
);
CREATE TABLE opportunities (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE opportunity_calculations (
  id BIGSERIAL PRIMARY KEY,
  opportunity_id TEXT NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  assumptions JSONB NOT NULL,
  result JSONB NOT NULL,
  calculated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE reports (
  id TEXT PRIMARY KEY,
  workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  content JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
