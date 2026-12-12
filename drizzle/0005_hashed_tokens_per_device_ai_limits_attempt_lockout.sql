ALTER TABLE cases ADD COLUMN access_token_hash TEXT;
--> statement-breakpoint
ALTER TABLE ai_calls ADD COLUMN client_id TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE TABLE access_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX access_attempts_case_idx ON access_attempts (case_id, created_at);
