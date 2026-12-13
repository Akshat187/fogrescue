-- PR #3: last provider-confirmed status per family watch, so repeated
-- family-page polling notifies the owner once per confirmed transition.
ALTER TABLE family_watches ADD COLUMN provider_status TEXT;
--> statement-breakpoint
ALTER TABLE family_watches ADD COLUMN provider_fetched_at INTEGER;
