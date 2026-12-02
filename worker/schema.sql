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
