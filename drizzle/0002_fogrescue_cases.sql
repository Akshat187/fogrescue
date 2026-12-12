DROP TABLE IF EXISTS entry_details;
--> statement-breakpoint
DROP TABLE IF EXISTS entries;
--> statement-breakpoint
CREATE TABLE cases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  airline TEXT NOT NULL DEFAULT '',
  flight_number TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL DEFAULT '',
  destination TEXT NOT NULL DEFAULT '',
  flight_date TEXT NOT NULL DEFAULT '',
  departure_time TEXT NOT NULL DEFAULT '',
  disruption_type TEXT NOT NULL DEFAULT 'cancelled',
  reason_category TEXT NOT NULL DEFAULT 'fog_weather',
  reason_text TEXT NOT NULL DEFAULT '',
  notice_timing TEXT NOT NULL DEFAULT 'unknown',
  block_time_hours REAL,
  delay_hours REAL,
  checked_in INTEGER,
  contact_provided INTEGER,
  booking_channel TEXT NOT NULL DEFAULT 'unknown',
  payment_method TEXT NOT NULL DEFAULT 'unknown',
  fare_inr INTEGER,
  pnr TEXT,
  passenger_name TEXT NOT NULL DEFAULT '',
  contact_email TEXT NOT NULL DEFAULT '',
  evidence_text TEXT NOT NULL DEFAULT '',
  verdict_json TEXT NOT NULL DEFAULT '{}',
  claim_letter TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft',
  sent_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE case_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  case_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'note',
  title TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  event_date TEXT,
  created_at INTEGER NOT NULL
);
