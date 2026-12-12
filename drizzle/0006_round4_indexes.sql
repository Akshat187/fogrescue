-- Round 4: indexes for fog-morning burst traffic (case lists, token
-- lookups, reminder scans, AI rate-limit windows, timeline reads).
CREATE INDEX IF NOT EXISTS cases_status_updated_idx ON cases (status, updated_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS cases_access_token_hash_idx ON cases (access_token_hash);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS cases_created_at_idx ON cases (created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS case_events_case_created_idx ON case_events (case_id, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ai_calls_kind_created_idx ON ai_calls (kind, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS ai_calls_client_created_idx ON ai_calls (client_id, created_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS challenges_expires_idx ON challenges (expires_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS app_events_kind_created_idx ON app_events (kind, created_at);
