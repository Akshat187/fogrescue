ALTER TABLE cases ADD COLUMN access_token TEXT;
--> statement-breakpoint
CREATE TABLE ai_calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX ai_calls_created_at_idx ON ai_calls (created_at);
