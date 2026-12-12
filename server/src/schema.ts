import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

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
  pnr: text("pnr"),
  // Unguessable per-case capability token, generated at creation and
  // returned only to the creator's browser. Every case-scoped action must
  // present a token the caller already holds; tokens are never minted or
  // disclosed for rows the caller cannot already open.
  accessToken: text("access_token"),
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

// One row per AI (ctx.inference) call. Powers the Phase 1 cost/abuse guard:
// hourly per-feature caps and a daily total kill switch in actions.ts.
export const aiCalls = sqliteTable("ai_calls", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  kind: text("kind").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" })
    .notNull()
    .$defaultFn(() => new Date()),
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
