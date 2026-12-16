-- Passenger alternate/refund choice must persist with the case so the
-- claim letter and AirSewa pack state the choice actually recorded.
ALTER TABLE cases ADD COLUMN preferred_option TEXT NOT NULL DEFAULT 'undecided';
