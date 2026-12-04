CREATE TABLE IF NOT EXISTS events (
  day TEXT NOT NULL,
  hour INTEGER NOT NULL,
  dow INTEGER NOT NULL,
  campus TEXT NOT NULL,
  type TEXT NOT NULL,
  role TEXT,
  mode TEXT,
  meters INTEGER,
  minutes INTEGER,
  dest TEXT,
  kind TEXT,
  cell TEXT,
  on_campus INTEGER,
  category TEXT,
  results INTEGER,
  query TEXT,
  name TEXT,
  detail TEXT,
  is_returning INTEGER,
  arrived INTEGER,
  rerouted INTEGER
);
CREATE INDEX IF NOT EXISTS events_campus_day ON events (campus, day);
CREATE TABLE IF NOT EXISTS leads (
  created TEXT NOT NULL,
  kind TEXT,
  name TEXT, email TEXT, organization TEXT, role TEXT, campus TEXT, students INTEGER, message TEXT
);
CREATE TABLE IF NOT EXISTS calendars (id TEXT PRIMARY KEY, token TEXT NOT NULL, campus TEXT, data TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL);
-- GradWay Rewards tables. Safe to run more than once.
CREATE TABLE IF NOT EXISTS rw_settings (campus TEXT PRIMARY KEY, data TEXT NOT NULL, updated TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS rw_accounts (id TEXT PRIMARY KEY, campus TEXT NOT NULL, email_hash TEXT NOT NULL UNIQUE, email_mask TEXT, team TEXT, created TEXT NOT NULL, last_seen TEXT);
CREATE TABLE IF NOT EXISTS rw_sessions (token_hash TEXT PRIMARY KEY, account TEXT NOT NULL, created TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS rw_sessions_account ON rw_sessions (account);
CREATE TABLE IF NOT EXISTS rw_codes (email_hash TEXT PRIMARY KEY, code_hash TEXT, campus TEXT, expires INTEGER, tries INTEGER, sent INTEGER, window INTEGER);
CREATE TABLE IF NOT EXISTS rw_trips (id TEXT PRIMARY KEY, account TEXT NOT NULL, campus TEXT NOT NULL, dest TEXT, dest_lat REAL, dest_lng REAL, from_lat REAL, from_lng REAL, mode TEXT, step_free INTEGER, route_m INTEGER, started INTEGER NOT NULL, finished INTEGER, meters INTEGER, points INTEGER DEFAULT 0, status TEXT NOT NULL, reason TEXT, local_day TEXT, local_hour INTEGER);
CREATE INDEX IF NOT EXISTS rw_trips_account_day ON rw_trips (account, local_day);
CREATE INDEX IF NOT EXISTS rw_trips_campus_day ON rw_trips (campus, local_day);
CREATE TABLE IF NOT EXISTS rw_ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, created TEXT NOT NULL, points INTEGER NOT NULL, kind TEXT NOT NULL, ref TEXT, note TEXT);
CREATE INDEX IF NOT EXISTS rw_ledger_account ON rw_ledger (account);
CREATE TABLE IF NOT EXISTS rw_redemptions (id TEXT PRIMARY KEY, account TEXT, campus TEXT NOT NULL, reward TEXT NOT NULL, label TEXT, cost INTEGER NOT NULL, code TEXT NOT NULL UNIQUE, status TEXT NOT NULL, term TEXT, month TEXT, created TEXT NOT NULL, decided TEXT, expires TEXT, used_at TEXT, used_by TEXT);
CREATE INDEX IF NOT EXISTS rw_redemptions_account ON rw_redemptions (account);
CREATE INDEX IF NOT EXISTS rw_redemptions_campus_month ON rw_redemptions (campus, month);
-- Missing places, student suggestions, approved campus picks and leave-by push notifications. Safe to run more than once.
CREATE TABLE IF NOT EXISTS pl_suggestions (id TEXT PRIMARY KEY, campus TEXT NOT NULL, name TEXT NOT NULL, category TEXT, lat REAL, lng REAL, note TEXT, query TEXT, created TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new', decided TEXT);
CREATE INDEX IF NOT EXISTS pl_suggestions_campus ON pl_suggestions (campus, status);
CREATE TABLE IF NOT EXISTS pl_picks (id TEXT PRIMARY KEY, campus TEXT NOT NULL, data TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS pl_picks_campus ON pl_picks (campus);
CREATE TABLE IF NOT EXISTS pl_limits (key TEXT PRIMARY KEY, n INTEGER NOT NULL, day TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS push_subs (id TEXT PRIMARY KEY, token TEXT NOT NULL, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL, campus TEXT, data TEXT NOT NULL, next_at INTEGER, sent INTEGER DEFAULT 0, created TEXT NOT NULL, updated TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS push_subs_next ON push_subs (next_at);
