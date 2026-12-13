-- Involuntary downgrade facts (CAR para 3.5.1). Nullable: existing cases
-- were never asked, and null means unknown, never assumed.
ALTER TABLE cases ADD COLUMN downgraded integer;
ALTER TABLE cases ADD COLUMN ticket_cost_inr integer;
