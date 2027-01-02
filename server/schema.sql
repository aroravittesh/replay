-- Runs every time the server starts, so everything here must be safe to repeat

CREATE TABLE IF NOT EXISTS users (
  id         INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email      TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Accounts: password is a salted scrypt hash, never plain text
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT;

-- Login sessions: one random token per sign-in, kept in an httpOnly cookie
CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  user_id    INT NOT NULL REFERENCES users ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Monthly AI usage per user, so a shared key behind the proxy can't run away
CREATE TABLE IF NOT EXISTS ai_usage (
  user_id INT  NOT NULL REFERENCES users ON DELETE CASCADE,
  month   TEXT NOT NULL,
  calls   INT  NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, month)
);

-- Cloud backup: one JSON snapshot per user of their projects, baselines and run history (never
-- secrets). The desktop app pushes it when its data changes and pulls it on sign-in, so a wiped or
-- new machine gets everything back. Only the hosted server reads/writes this.
CREATE TABLE IF NOT EXISTS backups (
  user_id    INT PRIMARY KEY REFERENCES users ON DELETE CASCADE,
  data       JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Desktop-only local settings (one machine, one user): which AI to use, the cloud token, or an
-- own OpenAI key. Never used on the hosted server. A simple key/value store.
CREATE TABLE IF NOT EXISTS app_settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id         INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id   INT NOT NULL REFERENCES users ON DELETE CASCADE,
  name       TEXT NOT NULL,
  url        TEXT NOT NULL,
  clicks     BOOLEAN NOT NULL DEFAULT false,
  allow      TEXT[] NOT NULL DEFAULT '{}',
  login      JSONB,                        -- steps with $NAMES in them, never real passwords
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Login values the user entered in the app (e.g. {"LOGIN_USER":"…","LOGIN_PASS":"…"}). Stored
-- locally, injected into the run's vars so the login steps' $NAMES resolve. Never sent to the UI.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS secrets JSONB;

-- The NAME of a command in .env that resets the test data, like $REPLAY_RESET_SHOP. Never the command
ALTER TABLE projects ADD COLUMN IF NOT EXISTS reset TEXT;

-- Stable id that survives across machines, so the cloud backup can restore a project without
-- duplicating it on a machine that already has it.
ALTER TABLE projects ADD COLUMN IF NOT EXISTS uuid UUID NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX IF NOT EXISTS projects_uuid ON projects (uuid);

-- learn: explore a working site and save a baseline.   check: run the baseline and report bugs
CREATE TABLE IF NOT EXISTS runs (
  id          INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id  INT NOT NULL REFERENCES projects ON DELETE CASCADE,
  kind        TEXT NOT NULL CHECK (kind IN ('learn', 'check')),
  status      TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'error')),
  target_url  TEXT NOT NULL,
  vars        JSONB NOT NULL DEFAULT '{}',
  log         TEXT[] NOT NULL DEFAULT '{}',
  error       TEXT,
  exploration JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at  TIMESTAMPTZ,
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS runs_queue ON runs (id) WHERE status = 'queued';
CREATE INDEX IF NOT EXISTS runs_project ON runs (project_id, id DESC);

-- Learning again retires the old tests instead of deleting them, so old results still make sense
CREATE TABLE IF NOT EXISTS tests (
  id           INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id   INT NOT NULL REFERENCES projects ON DELETE CASCADE,
  learned_in   INT NOT NULL REFERENCES runs ON DELETE CASCADE,
  name         TEXT NOT NULL,
  source       TEXT NOT NULL CHECK (source IN ('ai', 'observed')),
  steps        JSONB NOT NULL,
  known_errors JSONB NOT NULL DEFAULT '[]',
  active       BOOLEAN NOT NULL DEFAULT true
);
CREATE INDEX IF NOT EXISTS tests_active ON tests (project_id) WHERE active;

CREATE TABLE IF NOT EXISTS results (
  id       INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id   INT NOT NULL REFERENCES runs ON DELETE CASCADE,
  test_id  INT REFERENCES tests ON DELETE SET NULL,
  position INT NOT NULL,
  name     TEXT NOT NULL,
  status   TEXT NOT NULL CHECK (status IN ('passed', 'failed', 'flaky')),
  detail   JSONB NOT NULL,                 -- the full result: steps, error, evidence, screenshot path
  UNIQUE (run_id, position)
);

CREATE TABLE IF NOT EXISTS bugs (
  id       INT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id   INT NOT NULL REFERENCES runs ON DELETE CASCADE,
  title    TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('high', 'medium', 'low')),
  detail   JSONB NOT NULL,
  verdict  TEXT CHECK (verdict IN ('real', 'false_alarm'))   -- your judgement: how often is Replay right?
);
CREATE INDEX IF NOT EXISTS bugs_run ON bugs (run_id);
