-- Missing places, student suggestions, approved campus picks and leave-by push notifications. Safe to run more than once.
CREATE TABLE IF NOT EXISTS pl_suggestions (id TEXT PRIMARY KEY, campus TEXT NOT NULL, name TEXT NOT NULL, category TEXT, lat REAL, lng REAL, note TEXT, query TEXT, created TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'new', decided TEXT);
CREATE INDEX IF NOT EXISTS pl_suggestions_campus ON pl_suggestions (campus, status);
CREATE TABLE IF NOT EXISTS pl_picks (id TEXT PRIMARY KEY, campus TEXT NOT NULL, data TEXT NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS pl_picks_campus ON pl_picks (campus);
CREATE TABLE IF NOT EXISTS pl_limits (key TEXT PRIMARY KEY, n INTEGER NOT NULL, day TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS push_subs (id TEXT PRIMARY KEY, token TEXT NOT NULL, endpoint TEXT NOT NULL UNIQUE, p256dh TEXT NOT NULL, auth TEXT NOT NULL, campus TEXT, data TEXT NOT NULL, next_at INTEGER, sent INTEGER DEFAULT 0, created TEXT NOT NULL, updated TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS push_subs_next ON push_subs (next_at);
