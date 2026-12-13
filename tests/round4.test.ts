// Round 4 production fixes: PII masking, evidence strength, dispute-weather
// letter, night-hotel/compensation audit scenarios, .ics deadlines, nodal
// directory, backup + restore test, WAL/indexes/health.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { maskPii, extractPnrLocal } from "../server/src/pii.js";
import { claimLetter, decide, evidenceStrength, type Facts } from "../server/src/rules.js";
import { buildIcs, caseCalendarEvents } from "../server/src/calendar.js";
import { contactsForAirline, mailtoLink } from "../server/src/nodal.js";
import { runBackup, verifyBackup, s3ConfigFromEnv } from "../server/src/backup.js";
import { Actions } from "../server/src/actions.js";
import { createActionContext, createDatabase, dispatchAction } from "../server/src/runtime.js";

process.env.FOGRESCUE_PNR_KEY = Buffer.alloc(32, 7).toString("base64");

const base: Facts = {
  airline: "IndiGo", flightNumber: "6E-2134", origin: "Delhi (DEL)", destination: "Hyderabad (HYD)",
  flightDate: "2026-12-18", departureTime: "06:15", disruptionType: "cancelled",
  reasonCategory: "fog_weather", reasonText: "low visibility / fog", noticeTiming: "under_24h",
  blockTimeHours: 2.2, delayHours: null, checkedIn: true, contactProvided: true,
  bookingChannel: "airline_direct", paymentMethod: "credit_card", fareInr: 4500,
};
const item = (f: Facts, part: string) => decide(f).items.find((i) => i.title.toLowerCase().includes(part.toLowerCase()));
function tempDir(): string { return mkdtempSync(join(process.cwd(), ".fogrescue-test-")); }

// ---- PII masking (6) ----
test("maskPii removes PNR, phone, email, name; extracts PNR locally", () => {
  const text = "Dear Mr. Aarav Sharma, flight 6E-2134 cancelled due to fog. PNR: X7K2PQ. Call +91 98765 43210 or mail aarav.sharma@example.com. Passenger: Aarav Sharma";
  const { masked, pnr } = maskPii(text);
  assert.equal(pnr, "X7K2PQ");
  for (const secret of ["X7K2PQ", "98765", "aarav.sharma@example.com", "Aarav Sharma"]) assert.ok(!masked.includes(secret), secret);
  assert.ok(masked.includes("6E-2134") && masked.includes("fog"));
});
test("maskPii handles booking reference label and bare mobile", () => {
  const { masked, pnr } = maskPii("Booking Ref: AB12CD, contact 9812345678, flight AI-202 delayed");
  assert.equal(pnr, "AB12CD");
  assert.ok(!masked.includes("AB12CD") && !masked.includes("9812345678"));
});
test("extractPnrLocal ignores pure numbers and absent PNR", () => {
  assert.equal(extractPnrLocal("PNR: 123456 refund of Rs 4500"), null);
  assert.equal(extractPnrLocal("flight cancelled due to fog"), null);
});
test("maskPii leaves flight facts untouched", () => {
  const { masked, maskedCount } = maskPii("IndiGo 6E-2134 DEL to HYD on 18 Dec 2026 cancelled due to low visibility");
  assert.equal(maskedCount, 0);
  assert.ok(masked.includes("6E-2134"));
});
test("extractEvidence still returns PNR (local) while masking for AI", async () => {
  const dir = tempDir();
  const database = createDatabase(join(dir, "t.db"));
  try {
    const ctx = createActionContext(database);
    const r = (await dispatchAction(Actions, ctx, "extractEvidence", {
      text: "Dear Ms. Priya Nair, your IndiGo flight 6E-2134 from Delhi (DEL) to Hyderabad (HYD) on 18 Dec 2026 departing 06:15 is cancelled due to fog. PNR: X7K2PQ. Phone 9876543210.",
    })) as any;
    assert.equal(r.pnr, "X7K2PQ");
    assert.equal(r.flightNumber, "6E-2134");
  } finally { database.close(); rmSync(dir, { recursive: true, force: true }); }
});

// ---- Evidence strength (3) ----
test("evidence strength strong when facts complete", () => {
  const e = evidenceStrength(base);
  assert.equal(e.level, "strong"); assert.equal(e.score, 100); assert.deepEqual(e.missing, []);
  assert.equal(decide(base).evidenceStrength.level, "strong");
});
test("evidence strength weak when deciding facts missing", () => {
  const e = evidenceStrength({ ...base, airline: "", flightNumber: "", flightDate: "", reasonCategory: "unknown", noticeTiming: "unknown", blockTimeHours: null });
  assert.equal(e.level, "weak"); assert.ok(e.missing.length >= 5);
});
test("evidence strength medium with two gaps", () => {
  const e = evidenceStrength({ ...base, blockTimeHours: null, noticeTiming: "unknown" });
  assert.equal(e.level, "medium");
});

// ---- Dispute-weather letter (2) ----
test("fog claim letter asks for recorded cause + METAR/ATC proof, claims no cash", () => {
  const letter = claimLetter(base, decide(base), { passengerName: "A", pnr: "X7K2PQ", contactEmail: "a@b.c", evidenceText: "" });
  assert.match(letter, /METAR\/RVR/);
  assert.match(letter, /other flights were operating/);
  assert.match(letter, /crew duty limits, aircraft rotation/);
  assert.match(letter, /not claiming it on that basis/);
});
test("non-fog letter has no dispute-weather paragraph", () => {
  const f = { ...base, reasonCategory: "technical" as const, reasonText: "technical snag" };
  const letter = claimLetter(f, decide(f), { passengerName: "A", pnr: "", contactEmail: "", evidenceText: "" });
  assert.ok(!letter.includes("METAR"));
});

// ---- Night hotel + compensation audit (8) ----
const delayed = (over: Partial<Facts>): Facts => ({ ...base, disruptionType: "delayed", reasonCategory: "technical", reasonText: "technical", delayHours: 7, ...over });
test("night departure 21:30 + 7h delay -> hotel entitled", () => {
  assert.equal(item(delayed({ departureTime: "21:30" }), "Hotel accommodation")?.status, "entitled");
});
test("night departure 02:30 + 7h delay -> hotel entitled", () => {
  assert.equal(item(delayed({ departureTime: "02:30" }), "Hotel accommodation")?.status, "entitled");
});
test("day departure 10:00 + 7h delay -> hotel only ask", () => {
  assert.equal(item(delayed({ departureTime: "10:00" }), "Hotel on overnight")?.status, "ask");
});
test("exactly 6h night delay -> hotel not yet (needs over 6)", () => {
  assert.equal(item(delayed({ departureTime: "23:00", delayHours: 6 }), "Hotel on overnight")?.status, "ask");
});
test("25h delay any hour -> hotel entitled", () => {
  assert.equal(item(delayed({ departureTime: "10:00", delayHours: 25 }), "Hotel accommodation")?.status, "entitled");
});
test("fog night delay hotel uncertain, never entitled", () => {
  assert.equal(item(delayed({ departureTime: "23:00", reasonCategory: "fog_weather" }), "Hotel accommodation")?.status, "uncertain");
});
test("compensation cap by block time: 1h->5000, 2h->7500, 3h->10000, fare caps lower", () => {
  const tech = { ...base, reasonCategory: "technical" as const, reasonText: "technical", fareInr: 50000 };
  assert.match(item({ ...tech, blockTimeHours: 1 }, "Cash compensation on top")!.detail, /₹5,000/);
  assert.match(item({ ...tech, blockTimeHours: 2 }, "Cash compensation on top")!.detail, /₹7,500/);
  assert.match(item({ ...tech, blockTimeHours: 3 }, "Cash compensation on top")!.detail, /₹10,000/);
  assert.match(item({ ...tech, blockTimeHours: 3, fareInr: 3200 }, "Cash compensation on top")!.detail, /₹3,200/);
});
test("compensation notice windows: 2wk-24h and over-2wk -> none; at airport -> payable", () => {
  const tech = { ...base, reasonCategory: "technical" as const, reasonText: "technical" };
  assert.equal(item({ ...tech, noticeTiming: "2_weeks_to_24h" }, "No extra cash")?.status, "not_entitled");
  assert.equal(item({ ...tech, noticeTiming: "over_2_weeks" }, "No extra cash")?.status, "not_entitled");
  assert.ok(item({ ...tech, noticeTiming: "at_airport" }, "Cash compensation on top"));
});

// ---- Calendar .ics (3) ----
test("ics has refund/follow-up/airsewa all-day events with alarms, no PNR", () => {
  const events = caseCalendarEvents({ caseId: 9, title: "IndiGo 6E-2134", sentAt: new Date("2026-12-18T10:00:00+05:30"), bookingChannel: "airline_direct", paymentMethod: "credit_card" });
  assert.equal(events.length, 3);
  const ics = buildIcs(events, new Date("2026-12-18T00:00:00Z"));
  assert.match(ics, /BEGIN:VCALENDAR/);
  assert.equal((ics.match(/BEGIN:VEVENT/g) ?? []).length, 3);
  assert.match(ics, /DTSTART;VALUE=DATE:20261225/); // refund +7d IST
  assert.match(ics, /DTSTART;VALUE=DATE:20270117/); // airsewa +30d
  assert.ok(!ics.includes("X7K2PQ"));
});
test("ics empty before claim sent; agent refund uses working days", () => {
  assert.equal(caseCalendarEvents({ caseId: 1, title: "x", sentAt: null, bookingChannel: "airline_direct", paymentMethod: "credit_card" }).length, 0);
  const ev = caseCalendarEvents({ caseId: 1, title: "x", sentAt: new Date("2026-12-18T10:00:00+05:30"), bookingChannel: "agent_portal", paymentMethod: "credit_card" });
  assert.ok(ev[0]!.dateKey > "2026-12-25");
});
test("caseCalendar action requires sent status and token", async () => {
  const dir = tempDir();
  const database = createDatabase(join(dir, "t.db"));
  try {
    const ctx = createActionContext(database, { isAdmin: false, ownerId: null, user: { id: 1, email: "t@test.in", name: "T" } });
    const created = (await dispatchAction(Actions, ctx, "createCase", { ...base, evidenceText: "msg", pnr: "X7K2PQ", passengerName: "A", contactEmail: "a@b.c" })) as any;
    await assert.rejects(() => dispatchAction(Actions, ctx, "caseCalendar", { id: created.id, accessToken: created.accessToken }), /Mark the claim as sent/);
    await dispatchAction(Actions, ctx, "updateCaseStatus", { id: created.id, accessToken: created.accessToken, status: "sent", note: "", date: "" });
    const cal = (await dispatchAction(Actions, ctx, "caseCalendar", { id: created.id, accessToken: created.accessToken })) as any;
    assert.equal(cal.eventCount, 3);
    assert.match(cal.content, /BEGIN:VCALENDAR/);
    await assert.rejects(() => dispatchAction(Actions, createActionContext(database), "caseCalendar", { id: created.id, accessToken: "wrong" }));
  } finally { database.close(); rmSync(dir, { recursive: true, force: true }); }
});

// ---- Nodal directory (3) ----
test("verified contacts for 4 airlines, aliases work", () => {
  assert.equal(contactsForAirline("IndiGo")?.nodalOfficer, "nodalofficer@goindigo.in");
  assert.equal(contactsForAirline("air india")?.nodalOfficer, "nodalofficer@airindia.com");
  assert.equal(contactsForAirline("Akasa")?.nodalOfficer, "nodalofficer@akasaair.com");
  assert.equal(contactsForAirline("SpiceJet")?.appellateAuthority, "appellateauthority@spicejet.com");
});
test("unknown airline gets null, never an invented email", () => {
  assert.equal(contactsForAirline("Some New Airline"), null);
  assert.equal(contactsForAirline(""), null);
});
test("mailto prefills and caps body", () => {
  const link = mailtoLink("nodalofficer@goindigo.in", "Claim 6E-2134", "x".repeat(9000));
  assert.ok(link.startsWith("mailto:nodalofficer@goindigo.in?subject=Claim%206E-2134"));
  assert.ok(decodeURIComponent(link).includes("Letter continues"));
});

// ---- Backup / WAL / health (5) ----
test("backup snapshot verifies; encrypted backup restore-tests; plaintext removed", async () => {
  const dir = tempDir();
  const dbPath = join(dir, "live.db");
  const database = createDatabase(dbPath);
  const ctx = createActionContext(database, { isAdmin: false, ownerId: null, user: { id: 1, email: "t@test.in", name: "T" } });
  await dispatchAction(Actions, ctx, "createCase", { ...base, evidenceText: "msg", pnr: "X7K2PQ", passengerName: "A", contactEmail: "a@b.c" });
  database.close();
  const prevKey = process.env.FOGRESCUE_BACKUP_KEY;
  try {
    delete process.env.FOGRESCUE_BACKUP_KEY;
    const plain = await runBackup({ dbPath, dir: join(dir, "backups") });
    assert.equal(plain.encrypted, false); assert.equal(plain.cases, 1);
    assert.equal(verifyBackup(plain.file).cases, 1);
    process.env.FOGRESCUE_BACKUP_KEY = Buffer.alloc(32, 9).toString("base64");
    const enc = await runBackup({ dbPath, dir: join(dir, "backups"), now: new Date(Date.now() + 1000) });
    assert.equal(enc.encrypted, true);
    assert.ok(enc.file.endsWith(".enc"));
    assert.ok(!existsSync(enc.file.replace(/\.enc$/, "")));
    assert.equal(verifyBackup(enc.file).cases, 1);
    assert.ok(!readFileSync(enc.file).includes("X7K2PQ"));
  } finally {
    if (prevKey === undefined) delete process.env.FOGRESCUE_BACKUP_KEY; else process.env.FOGRESCUE_BACKUP_KEY = prevKey;
    rmSync(dir, { recursive: true, force: true });
  }
});
test("s3 config: none -> null, partial -> hard error, full -> config", () => {
  assert.equal(s3ConfigFromEnv({}), null);
  assert.throws(() => s3ConfigFromEnv({ FOGRESCUE_BACKUP_S3_BUCKET: "b" }), /Partial S3/);
  const cfg = s3ConfigFromEnv({ FOGRESCUE_BACKUP_S3_ENDPOINT: "https://x.r2.cloudflarestorage.com/", FOGRESCUE_BACKUP_S3_BUCKET: "b", FOGRESCUE_BACKUP_S3_ACCESS_KEY_ID: "k", FOGRESCUE_BACKUP_S3_SECRET_ACCESS_KEY: "s" });
  assert.equal(cfg?.region, "auto"); assert.equal(cfg?.endpoint, "https://x.r2.cloudflarestorage.com");
});
test("upload without encryption key is refused", async () => {
  const dir = tempDir();
  const dbPath = join(dir, "live.db");
  createDatabase(dbPath).close();
  const saved = { ...process.env };
  try {
    delete process.env.FOGRESCUE_BACKUP_KEY;
    Object.assign(process.env, { FOGRESCUE_BACKUP_S3_ENDPOINT: "https://example.invalid", FOGRESCUE_BACKUP_S3_BUCKET: "b", FOGRESCUE_BACKUP_S3_ACCESS_KEY_ID: "k", FOGRESCUE_BACKUP_S3_SECRET_ACCESS_KEY: "s" });
    await assert.rejects(() => runBackup({ dbPath, dir: join(dir, "backups") }), /unencrypted/);
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
    rmSync(dir, { recursive: true, force: true });
  }
});
test("WAL mode, round-4 indexes, health probe", () => {
  const dir = tempDir();
  const dbPath = join(dir, "live.db");
  const database = createDatabase(dbPath);
  try {
    const h = database.health();
    assert.equal(h.ok, true); assert.equal(h.journalMode, "wal");
    const raw = new DatabaseSync(dbPath, { readOnly: true });
    const idx = (raw.prepare("SELECT name FROM sqlite_master WHERE type='index'").all() as Array<{ name: string }>).map((r) => r.name);
    raw.close();
    for (const name of ["cases_status_updated_idx", "cases_access_token_hash_idx", "case_events_case_created_idx", "ai_calls_kind_created_idx"])
      assert.ok(idx.includes(name), name);
  } finally { database.close(); rmSync(dir, { recursive: true, force: true }); }
});
