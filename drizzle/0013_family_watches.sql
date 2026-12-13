-- Family watcher: saved flight + hashed expiring share token. No PNR column.
CREATE TABLE IF NOT EXISTS family_watches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id TEXT NOT NULL,
  airline TEXT NOT NULL DEFAULT '',
  flight_number TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL DEFAULT 'DEL',
  destination TEXT NOT NULL DEFAULT '',
  flight_date TEXT NOT NULL DEFAULT '',
  departure_time TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'unknown',
  status_source TEXT NOT NULL DEFAULT 'passenger_reported',
  delay_hours REAL,
  eta_text TEXT NOT NULL DEFAULT '',
  reason_category TEXT NOT NULL DEFAULT 'unknown',
  share_token_hash TEXT NOT NULL UNIQUE,
  share_expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS idx_family_watches_owner ON family_watches(owner_id, flight_date);
