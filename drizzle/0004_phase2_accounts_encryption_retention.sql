ALTER TABLE cases ADD COLUMN owner_id TEXT;
--> statement-breakpoint
ALTER TABLE cases ADD COLUMN pnr_enc TEXT;
--> statement-breakpoint
CREATE TABLE app_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE app_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX app_events_created_at_idx ON app_events (created_at);
--> statement-breakpoint
CREATE TABLE challenges (
  id TEXT PRIMARY KEY,
  question TEXT NOT NULL,
  answer INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);
--> statement-breakpoint
CREATE INDEX cases_owner_id_idx ON cases (owner_id);
