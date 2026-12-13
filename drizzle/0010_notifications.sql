-- In-app notifications only (no email/WhatsApp/push sending).
-- owner_id matches cases.owner_id ("user:<id>" or env owner identity).
-- dedupe_key makes reminder generation idempotent.
CREATE TABLE IF NOT EXISTS notifications (
  id integer PRIMARY KEY AUTOINCREMENT,
  owner_id text NOT NULL,
  case_id integer,
  kind text NOT NULL,
  title text NOT NULL,
  message text NOT NULL DEFAULT '',
  dedupe_key text NOT NULL UNIQUE,
  read_at integer,
  created_at integer NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_owner ON notifications(owner_id, read_at, created_at);
