import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const cases = sqliteTable("cases", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  airline: text("airline").notNull().default(""),
  flightNumber: text("flight_number").notNull().default(""),
  origin: text("origin").notNull().default(""),
  destination: text("destination").notNull().default(""),
  flightDate: text("flight_date").notNull().default(""),
  departureTime: text("departure_time").notNull().default(""),
  disruptionType: text("disruption_type", {
    enum: ["cancelled", "delayed", "denied_boarding"],
  })
    .notNull()
    .default("cancelled"),
  reasonCategory: text("reason_category", {
    enum: ["fog_weather", "atc", "technical", "crew_operations", "overbooking", "security", "other", "unknown"],
  })
    .notNull()
    .default("fog_weather"),
  reasonText: text("reason_text").notNull().default(""),
  noticeTiming: text("notice_timing", {
    enum: ["over_2_weeks", "2_weeks_to_24h", "under_24h", "at_airport", "unknown"],
  })
    .notNull()
    .default("unknown"),
  blockTimeHours: real("block_time_hours"),
  delayHours: real("delay_hours"),
  checkedIn: integer("checked_in"),
  contactProvided: integer("contact_provided"),
  bookingChannel: text("booking_channel", { enum: ["airline_direct", "agent_portal", "unknown"] })
    .notNull()
    .default("unknown"),
  paymentMethod: text("payment_method", { enum: ["credit_card", "cash", "other", "unknown"] })
    .notNull()
    .default("unknown"),
  fareInr: integer("fare_inr"),
  // Involuntary downgrade (migration 0009): 1/0/null + full ticket cost
  // including taxes (para 3.5.1 base).
  downgraded: integer("downgraded"),
  ticketCostInr: integer("ticket_cost_inr"),
  preferredOption: text("preferred_option", { enum: ["alternate", "refund", "undecided"] }).notNull().default("undecided"),
  // Task 4 exact facts (migration 0016): all nullable; null = passenger
  // was not asked / not sure, never assumed. Booleans stored 1/0/null.
  noticeMinutesBeforeDeparture: integer("notice_minutes_before_departure"),
  missedConnectionSameTicket: integer("missed_connection_same_ticket"),
  alternateOffered: integer("alternate_offered"),
  alternateDepartureAfterOriginalMinutes: integer("alternate_departure_after_original_minutes"),
  passengerAcceptsAlternate: integer("passenger_accepts_alternate"),
  volunteer: integer("volunteer"),
  confirmedTicket: integer("confirmed_ticket"),
  reportedOnTime: integer("reported_on_time"),
  deniedDueOvercapacity: integer("denied_due_overcapacity"),
  bookedConnectingFlights: integer("booked_connecting_flights"),
  deniedFirstLeg: integer("denied_first_leg"),
  finalArrivalDelayMinutes: integer("final_arrival_delay_minutes"),
  sectorType: text("sector_type", { enum: ["domestic", "international"] }),
  downgradeDistanceKm: real("downgrade_distance_km"),
  // Source timestamps for the derived exact facts (migration 0016).
  notifiedAt: text("notified_at"),
  revisedDepartureAt: text("revised_departure_at"),
  revisedCommunicatedAt: text("revised_communicated_at"),
  alternateDepartureAt: text("alternate_departure_at"),
  finalArrivalScheduledAt: text("final_arrival_scheduled_at"),
  finalArrivalActualAt: text("final_arrival_actual_at"),
  pnr: text("pnr"),
  // Phase 2 owner binding (standalone): the env-configured owner identity
  // (FOGRESCUE_OWNER_ID) when the case was created/opened in owner mode
  // (valid admin token). Null for guest cases, which stay bound to their
  // access token only. Standalone FogRescue has no user accounts; this
  // column is the slot a real auth session would populate (see DEPLOY.md).
  ownerId: text("owner_id"),
  // Phase 2: PNR encrypted at rest (AES-256-GCM, "v1.<iv>.<ciphertext+tag>",
  // base64; key from FOGRESCUE_PNR_KEY, never stored in the DB). New cases
  // store the PNR here and leave `pnr` null; legacy rows with a plaintext
  // `pnr` still read through the same helper.
  pnrEnc: text("pnr_enc"),
  // Unguessable per-case capability token, generated at creation and
  // returned only to the creator's browser. Every case-scoped action must
  // present a token the caller already holds; tokens are never minted or
  // disclosed for rows the caller cannot already open.
  // Round 3: new cases store ONLY the SHA-256 hash of the token in
  // `access_token_hash` and leave this column null, so a leaked database
  // alone cannot open any case. Rows created before that keep the plaintext
  // here until their first successful open, when they are upgraded in place.
  accessToken: text("access_token"),
  accessTokenHash: text("access_token_hash"),
  passengerName: text("passenger_name").notNull().default(""),
  contactEmail: text("contact_email").notNull().default(""),
  evidenceText: text("evidence_text").notNull().default(""),
  verdictJson: text("verdict_json").notNull().default("{}"),
  claimLetter: text("claim_letter").notNull().default(""),
  status: text("status", {
    enum: ["draft", "claim_ready", "sent", "waiting", "reply_received", "follow_up", "airsewa_ready", "resolved", "closed"],
  })
    .notNull()
    .default("draft"),
  sentAt: integer("sent_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// One row per AI inference call. Powers the Phase 1 cost/abuse guard:
// hourly per-feature caps and a daily total kill switch in actions.ts.
export const aiCalls = sqliteTable("ai_calls", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind").notNull(),
  // Round 3: opaque per-device id (random UUID kept in the visitor's
  // browser, sent with AI requests). Powers the per-device rate limit so
  // one heavy device cannot exhaust the shared caps; empty for rows logged
  // before the column existed or when the client sent none.
  clientId: text("client_id").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Round 3: one row per FAILED access-token presentation against an existing
// case. loadOwnedCase refuses all token access to a case for an hour after
// 10 failures, so a leaked case id cannot be brute-forced. Rows are swept
// by purgeOldCases after a day.
export const accessAttempts = sqliteTable("access_attempts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  caseId: integer("case_id").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Phase 2 key/value store, kept for schema compatibility with the hosted
// artifact. Standalone FogRescue deliberately does NOT store the PNR
// encryption key here (or anywhere in the database): the key comes from
// the FOGRESCUE_PNR_KEY environment variable only.
export const appConfig = sqliteTable("app_config", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

// Phase 2 privacy-safe product analytics: one row per meaningful product
// event (rights check run, case created, reply checked…). Stores ONLY the
// event kind and timestamp — never PNR, names, message text, or case ids —
// so the owner dashboard can show usage without holding personal data.
export const appEvents = sqliteTable("app_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Phase 2 CAPTCHA-ready human checks. When AI usage bursts past a soft
// threshold, AI actions require a solved challenge: the server issues a
// one-time question here and verifies the answer before running the model.
// This is the exact integration slot a Cloudflare Turnstile token check
// replaces on a public deployment (see DEPLOY.md) — same request field,
// same server gate.
export const challenges = sqliteTable("challenges", {
  id: text("id").primaryKey(),
  question: text("question").notNull(),
  answer: integer("answer").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
  expiresAt: integer("expires_at").notNull(),
  usedAt: integer("used_at"),
});

export const caseEvents = sqliteTable("case_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  caseId: integer("case_id").notNull(),
  kind: text("kind").notNull().default("note"),
  title: text("title").notNull(),
  detail: text("detail").notNull().default(""),
  eventDate: text("event_date"),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
});

// Phase 1: passenger-reported problems (wrong rule / bounced grievance
// email). Stores only kind + airline + a PII-masked short detail; the UI
// warns users not to paste PNR/name/phone, and the server masks anyway.
export const issueReports = sqliteTable("issue_reports", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind", { enum: ["wrong_rule", "bounced_email", "other"] }).notNull(),
  airline: text("airline").notNull().default(""),
  detail: text("detail").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Real accounts (migration 0008_users_sessions.sql). These definitions must
// match that migration exactly — column names, types, nullability, defaults,
// uniqueness, and the sessions user index — so the Drizzle schema and the
// applied database cannot drift (FR-007; tests/phase1-foundation.test.ts
// compares both against a freshly migrated database). Timestamps are plain
// epoch-millisecond integers, exactly as auth.ts writes them (Date.now()).
export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  email: text("email").notNull().unique(),
  name: text("name").notNull().default(""),
  passwordHash: text("password_hash").notNull(),
  createdAt: integer("created_at").notNull(),
});

// HttpOnly session cookies: only the SHA-256 hash of the session token is
// stored, so a leaked database alone cannot impersonate a user.
export const sessions = sqliteTable(
  "sessions",
  {
    tokenHash: text("token_hash").primaryKey(),
    userId: integer("user_id").notNull(),
    expiresAt: integer("expires_at").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("idx_sessions_user").on(table.userId)],
);

// Single-use password-reset tokens, hashed at rest like sessions;
// used_at is null until the token is redeemed.
export const passwordResets = sqliteTable("password_resets", {
  tokenHash: text("token_hash").primaryKey(),
  userId: integer("user_id").notNull(),
  expiresAt: integer("expires_at").notNull(),
  usedAt: integer("used_at"),
});

// In-app notifications (migration 0010). In-app only: nothing is emailed,
// messaged, or pushed. dedupe_key keeps reminder generation idempotent.
export const notifications = sqliteTable(
  "notifications",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    ownerId: text("owner_id").notNull(),
    caseId: integer("case_id"),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    message: text("message").notNull().default(""),
    dedupeKey: text("dedupe_key").notNull().unique(),
    readAt: integer("read_at"),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("idx_notifications_owner").on(table.ownerId, table.readAt, table.createdAt)],
);

// Atomic auth rate limiting (migration 0011): hashed buckets only.
export const authAttempts = sqliteTable(
  "auth_attempts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    bucketHash: text("bucket_hash").notNull(),
    kind: text("kind").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [index("idx_auth_attempts_bucket_created").on(table.bucketHash, table.createdAt)],
);

// Document intelligence (migration 0012): metadata only — file bytes are
// validated in memory and discarded; no path, no public URL. extracted_text
// is PII-masked before storage. Unique (case_id, sha256) = duplicate guard.
export const caseDocuments = sqliteTable(
  "case_documents",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    caseId: integer("case_id").notNull(),
    ownerId: text("owner_id"),
    category: text("category").notNull().default("other"),
    fileName: text("file_name").notNull().default(""),
    mimeType: text("mime_type").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    extractedText: text("extracted_text").notNull().default(""),
    createdAt: integer("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("idx_case_documents_case_sha").on(table.caseId, table.sha256),
    index("idx_case_documents_case").on(table.caseId, table.createdAt),
  ],
);

// Notification/copilot/language preferences (migration 0012), keyed by the
// same owner identity cases use. In-app only; nothing is emailed/pushed.
export const userPreferences = sqliteTable("user_preferences", {
  ownerId: text("owner_id").primaryKey(),
  language: text("language").notNull().default("en"),
  deadlineReminders: integer("deadline_reminders").notNull().default(1),
  caseUpdates: integer("case_updates").notNull().default(1),
  weatherAlerts: integer("weather_alerts").notNull().default(0),
  copilotEnabled: integer("copilot_enabled").notNull().default(1),
  updatedAt: integer("updated_at").notNull(),
});

// Family watcher (migration 0013): saved flight (NO PNR column by design)
// + hashed, expiring, revocable family share token. Status is reported by
// traveller/airline unless a provider supplies it; never fabricated.
export const familyWatches = sqliteTable("family_watches", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  ownerId: text("owner_id").notNull(),
  airline: text("airline").notNull().default(""),
  flightNumber: text("flight_number").notNull().default(""),
  origin: text("origin").notNull().default("DEL"),
  destination: text("destination").notNull().default(""),
  flightDate: text("flight_date").notNull().default(""),
  departureTime: text("departure_time").notNull().default(""),
  status: text("status", { enum: ["unknown","on_time","delayed","cancelled","denied_boarding"] }).notNull().default("unknown"),
  statusSource: text("status_source").notNull().default("passenger_reported"),
  delayHours: real("delay_hours"),
  etaText: text("eta_text").notNull().default(""),
  reasonCategory: text("reason_category").notNull().default("unknown"),
  providerStatus: text("provider_status"),
  providerFetchedAt: integer("provider_fetched_at"),
  shareTokenHash: text("share_token_hash").notNull().unique(),
  shareExpiresAt: integer("share_expires_at").notNull(),
  revokedAt: integer("revoked_at"),
  createdAt: integer("created_at").notNull(),
  updatedAt: integer("updated_at").notNull(),
}, (t)=>[index("idx_family_watches_owner").on(t.ownerId, t.flightDate)]);
