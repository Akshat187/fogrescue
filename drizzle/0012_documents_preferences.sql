-- Master round (13 Dec 2026): document intelligence + notification prefs.
-- Documents: METADATA ONLY. File bytes are validated in memory (magic
-- bytes, size, SHA-256) and then discarded; extracted text is stored
-- PII-masked. There is no file path and no public URL for any document.
CREATE TABLE IF NOT EXISTS case_documents (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id INTEGER NOT NULL,
  owner_id TEXT,
  category TEXT NOT NULL DEFAULT 'other',
  file_name TEXT NOT NULL DEFAULT '',
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  extracted_text TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS idx_case_documents_case_sha ON case_documents(case_id, sha256);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_case_documents_case ON case_documents(case_id, created_at);
--> statement-breakpoint
-- Per-account preferences (in-app notifications + copilot + language).
-- owner_id is the same identity cases use ('user:<id>' / 'owner:<id>').
CREATE TABLE IF NOT EXISTS user_preferences (
  owner_id TEXT PRIMARY KEY,
  language TEXT NOT NULL DEFAULT 'en',
  deadline_reminders INTEGER NOT NULL DEFAULT 1,
  case_updates INTEGER NOT NULL DEFAULT 1,
  weather_alerts INTEGER NOT NULL DEFAULT 0,
  copilot_enabled INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);
