-- Task 4 exact passenger facts (DGCA edge-case matrix, PR #37 follow-up).
-- All columns nullable: existing cases were never asked these questions,
-- and null means unknown / not sure, never assumed false or domestic.
ALTER TABLE cases ADD COLUMN notice_minutes_before_departure integer;
ALTER TABLE cases ADD COLUMN missed_connection_same_ticket integer;
ALTER TABLE cases ADD COLUMN alternate_offered integer;
ALTER TABLE cases ADD COLUMN alternate_departure_after_original_minutes integer;
ALTER TABLE cases ADD COLUMN passenger_accepts_alternate integer;
ALTER TABLE cases ADD COLUMN volunteer integer;
ALTER TABLE cases ADD COLUMN confirmed_ticket integer;
ALTER TABLE cases ADD COLUMN reported_on_time integer;
ALTER TABLE cases ADD COLUMN denied_due_overcapacity integer;
ALTER TABLE cases ADD COLUMN booked_connecting_flights integer;
ALTER TABLE cases ADD COLUMN denied_first_leg integer;
ALTER TABLE cases ADD COLUMN final_arrival_delay_minutes integer;
ALTER TABLE cases ADD COLUMN sector_type text;
ALTER TABLE cases ADD COLUMN downgrade_distance_km real;
-- Source date/times behind the derived minutes (airport-local wall
-- clock text), so saved cases stay traceable and editable.
ALTER TABLE cases ADD COLUMN notified_at text;
ALTER TABLE cases ADD COLUMN revised_departure_at text;
ALTER TABLE cases ADD COLUMN revised_communicated_at text;
ALTER TABLE cases ADD COLUMN alternate_departure_at text;
ALTER TABLE cases ADD COLUMN final_arrival_scheduled_at text;
ALTER TABLE cases ADD COLUMN final_arrival_actual_at text;
