// Task 4 (1 Jan 2027): exact-facts UI/API/persistence. The 14 Task 3
// facts must be enterable, checked, saved, reopened and reproduced
// consistently; unknown stays null; pre-0016 cases open with nulls.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { factsForDisruption, minutesBetweenWall, wallClockMinutes } from "../client/src/App.js";
import { Actions } from "../server/src/actions.js";
import { claimLetter, decide, type Facts } from "../server/src/rules.js";
import { createActionContext, createDatabase, dispatchAction } from "../server/src/runtime.js";

const EXACT_KEYS = [
  "noticeMinutesBeforeDeparture", "missedConnectionSameTicket", "alternateOffered",
  "alternateDepartureAfterOriginalMinutes", "passengerAcceptsAlternate", "volunteer",
  "confirmedTicket", "reportedOnTime", "deniedDueOvercapacity", "bookedConnectingFlights",
  "deniedFirstLeg", "finalArrivalDelayMinutes", "sectorType", "downgradeDistanceKm",
] as const;

const base: Facts = {
  airline: "IndiGo", flightNumber: "6E-2134", origin: "Delhi (DEL)", destination: "Hyderabad (HYD)",
  flightDate: "2026-12-18", departureTime: "10:00", disruptionType: "denied_boarding",
  reasonCategory: "unknown", reasonText: "", noticeTiming: "unknown",
  blockTimeHours: 2.2, delayHours: null, checkedIn: true, contactProvided: true,
  bookingChannel: "airline_direct", paymentMethod: "credit_card", fareInr: 3000,
  downgraded: true, ticketCostInr: 20000, preferredOption: "alternate",
  noticeMinutesBeforeDeparture: 1440, missedConnectionSameTicket: true,
  alternateOffered: true, alternateDepartureAfterOriginalMinutes: 61,
  passengerAcceptsAlternate: true, volunteer: false, confirmedTicket: true,
  reportedOnTime: true, deniedDueOvercapacity: true, bookedConnectingFlights: true,
  deniedFirstLeg: true, finalArrivalDelayMinutes: 180,
  sectorType: "international", downgradeDistanceKm: 4500,
  notifiedAt: "2026-12-17T10:00", revisedDepartureAt: "2026-12-18T17:00",
  revisedCommunicatedAt: "2026-12-18T08:30", alternateDepartureAt: "2026-12-18T11:01",
  finalArrivalScheduledAt: "2026-12-18T15:00", finalArrivalActualAt: "2026-12-18T18:00",
};
const TIMESTAMP_KEYS = [
  "notifiedAt", "revisedDepartureAt", "revisedCommunicatedAt",
  "alternateDepartureAt", "finalArrivalScheduledAt", "finalArrivalActualAt",
] as const;

test("exact facts: all 14 save, reopen, verdict and letter stay consistent", async () => {
  const dir = mkdtempSync(join(process.env.TMPDIR || "/tmp", "fr-exact-"));
  const db = createDatabase(join(dir, "t.db"));
  try {
    const admin = createActionContext(db, { isAdmin: true, ownerId: "owner" });
    const checked = (await dispatchAction(Actions, admin, "checkRights", {
      ...base, evidenceText: "", pnr: "", passengerName: "Asha", contactEmail: "",
    })) as any;
    const created = (await dispatchAction(Actions, admin, "createCase", {
      ...base, evidenceText: "", pnr: "", passengerName: "Asha", contactEmail: "",
    })) as any;
    const detail = (await dispatchAction(Actions, admin, "getCase", {
      id: created.id, accessToken: created.accessToken,
    })) as any;
    for (const k of EXACT_KEYS) assert.equal(detail.facts[k], (base as any)[k], k);
    for (const k of TIMESTAMP_KEYS) assert.equal(detail.facts[k], (base as any)[k], k);
    // Reopened facts reproduce the same verdict items and letter demands.
    const fresh = decide(detail.facts);
    assert.deepEqual(
      fresh.items.map((i: any) => [i.title, i.status, i.clause]),
      checked.verdict.items.map((i: any) => [i.title, i.status, i.clause]),
    );
    assert.equal(detail.verdict.headline, checked.verdict.headline);
    const letter = claimLetter(detail.facts, fresh, { passengerName: "Asha", pnr: "", contactEmail: "", evidenceText: "" });
    // Downgrade + denied boarding together is a consistency preview,
    // so the letter must reproduce exactly, with no firm demands.
    assert.equal(detail.claimLetter, letter);
    // Raw columns hold 1/0/null, never guessed values.
    const row = db.sqlite.prepare(
      "SELECT volunteer, confirmed_ticket, sector_type, downgrade_distance_km FROM cases WHERE id=?",
    ).get(created.id) as any;
    assert.equal(row.volunteer, 0);
    assert.equal(row.confirmed_ticket, 1);
    assert.equal(row.sector_type, "international");
    assert.equal(row.downgrade_distance_km, 4500);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("exact facts: absent answers reopen as null, never false/domestic", async () => {
  const dir = mkdtempSync(join(process.env.TMPDIR || "/tmp", "fr-exact-null-"));
  const db = createDatabase(join(dir, "t.db"));
  try {
    const admin = createActionContext(db, { isAdmin: true, ownerId: "owner" });
    const { ...plain } = base;
    for (const k of EXACT_KEYS) delete (plain as any)[k];
    for (const k of TIMESTAMP_KEYS) delete (plain as any)[k];
    const created = (await dispatchAction(Actions, admin, "createCase", {
      ...plain, downgraded: null, evidenceText: "", pnr: "", passengerName: "", contactEmail: "",
    })) as any;
    const detail = (await dispatchAction(Actions, admin, "getCase", {
      id: created.id, accessToken: created.accessToken,
    })) as any;
    for (const k of EXACT_KEYS) assert.equal(detail.facts[k], null, k);
    for (const k of TIMESTAMP_KEYS) assert.equal(detail.facts[k], null, k);
    // Denied boarding with no exact facts stays uncertain, not entitled.
    assert.ok(!detail.verdict.items.some(
      (i: any) => i.status === "entitled" && /compensation/i.test(i.title),
    ));
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("migration 0016: pre-migration case opens with null exact facts", async () => {
  const dir = mkdtempSync(join(process.env.TMPDIR || "/tmp", "fr-exact-mig-"));
  const migDir = join(dir, "migrations");
  mkdirSync(migDir);
  const src = join(process.cwd(), "drizzle");
  for (const f of readdirSync(src).filter((n) => n.endsWith(".sql") && !n.startsWith("0016"))) {
    copyFileSync(join(src, f), join(migDir, f));
  }
  const prev = process.env.FOGRESCUE_MIGRATIONS_DIR;
  process.env.FOGRESCUE_MIGRATIONS_DIR = migDir;
  try {
    const old = createDatabase(join(dir, "t.db"));
    const cols = (old.sqlite.prepare("PRAGMA table_info(cases)").all() as any[]).map((r) => r.name);
    assert.ok(!cols.includes("sector_type"), "0016 not yet applied");
    old.sqlite.prepare(
      `INSERT INTO cases (title, airline, flight_number, origin, destination, flight_date,
        departure_time, disruption_type, reason_category, access_token, created_at, updated_at)
       VALUES ('old case','IndiGo','6E-1','DEL','HYD','2026-12-18','10:00','cancelled','technical','old-token',1,1)`,
    ).run();
    old.close();
    delete process.env.FOGRESCUE_MIGRATIONS_DIR;
    const db = createDatabase(join(dir, "t.db"));
    try {
      const ledger = (db.sqlite.prepare("SELECT name FROM _fogrescue_migrations").all() as any[]).map((r) => r.name);
      assert.ok(ledger.includes("0016_exact_facts.sql"));
      const guest = createActionContext(db);
      const detail = (await dispatchAction(Actions, guest, "getCase", { id: 1, accessToken: "old-token" })) as any;
      for (const k of EXACT_KEYS) assert.equal(detail.facts[k], null, k);
      for (const k of TIMESTAMP_KEYS) assert.equal(detail.facts[k], null, k);
      assert.equal(detail.facts.airline, "IndiGo");
    } finally {
      db.close();
    }
  } finally {
    if (prev === undefined) delete process.env.FOGRESCUE_MIGRATIONS_DIR;
    else process.env.FOGRESCUE_MIGRATIONS_DIR = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("exact boundaries through checkRights: cancel, alternate, connection", async () => {
  const dir = mkdtempSync(join(process.env.TMPDIR || "/tmp", "fr-exact-b-"));
  const db = createDatabase(join(dir, "t.db"));
  try {
    const guest = createActionContext(db);
    const check = async (facts: Facts) =>
      ((await dispatchAction(Actions, guest, "checkRights", {
        ...facts, evidenceText: "", pnr: "", passengerName: "", contactEmail: "",
      })) as any).verdict.items as any[];
    const comp = (items: any[]) => items.find((i) => /compensation/i.test(i.title));
    // Cancellation notice 1439 entitled / 1440, 1441 not (technical cause).
    for (const [mins, status] of [[1439, "entitled"], [1440, "not_entitled"], [1441, "not_entitled"]] as const) {
      const items = await check({
        ...base, disruptionType: "cancelled", reasonCategory: "technical",
        noticeMinutesBeforeDeparture: mins, missedConnectionSameTicket: false, downgraded: null, sectorType: null, downgradeDistanceKm: null,
      });
      assert.equal(comp(items)?.status, status, `notice ${mins}`);
    }
    // Denied alternate departure 60 / 61 / 1440 / 1441 minute bands.
    const denied = { ...base, downgraded: null, sectorType: null, downgradeDistanceKm: null, bookedConnectingFlights: false, deniedFirstLeg: false, finalArrivalDelayMinutes: null };
    assert.match(comp(await check({ ...denied, alternateDepartureAfterOriginalMinutes: 60 }))?.title ?? "", /No denied-boarding compensation/);
    assert.match(comp(await check({ ...denied, alternateDepartureAfterOriginalMinutes: 61 }))?.title ?? "", /200%/);
    assert.match(comp(await check({ ...denied, alternateDepartureAfterOriginalMinutes: 1440 }))?.title ?? "", /200%/);
    assert.match(comp(await check({ ...denied, alternateDepartureAfterOriginalMinutes: 1441 }))?.title ?? "", /400%/);
    // Connection final arrival 179 / 180 / 181.
    for (const [mins, status] of [[179, "not_entitled"], [180, "entitled"], [181, "entitled"]] as const) {
      const items = await check({ ...base, finalArrivalDelayMinutes: mins });
      const item = items.find((i) => /missed connection/i.test(i.title));
      assert.equal(item?.status, status, `connection ${mins}`);
    }
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("wall-clock maths ignores browser timezone; stale facts stripped on switch", () => {
  // 24h exactly across a DST-style date change stays 1440 wall minutes.
  assert.equal(minutesBetweenWall("2026-12-17T10:00", "2026-12-18T10:00"), 1440);
  assert.equal(minutesBetweenWall("2026-12-18T09:00", "2026-12-18T12:00"), 180);
  assert.equal(wallClockMinutes("2026-02-31T10:00"), null);
  assert.equal(minutesBetweenWall("", "2026-12-18T10:00"), null);
  const asCancelled = factsForDisruption(base as any, "cancelled");
  assert.equal(asCancelled.confirmedTicket, null);
  assert.equal(asCancelled.alternateOffered, null);
  assert.equal(asCancelled.finalArrivalDelayMinutes, null);
  assert.equal(asCancelled.noticeMinutesBeforeDeparture, 1440);
  const asDelayed = factsForDisruption(base as any, "delayed");
  assert.equal(asDelayed.noticeMinutesBeforeDeparture, null);
  assert.equal(asDelayed.deniedDueOvercapacity, null);
  assert.equal(asDelayed.sectorType, "international");
  const noDowngrade = factsForDisruption({ ...base, downgraded: false } as any, "cancelled");
  assert.equal(noDowngrade.sectorType, null);
  assert.equal(noDowngrade.downgradeDistanceKm, null);
  assert.equal(noDowngrade.ticketCostInr, null);
  const unsureDowngrade = factsForDisruption({ ...base, downgraded: null } as any, "delayed");
  assert.equal(unsureDowngrade.downgradeDistanceKm, null);
  assert.equal(unsureDowngrade.ticketCostInr, null);
  assert.equal(unsureDowngrade.sectorType, "international");
});

test("wall-clock strict validation: no normalisation of impossible times", () => {
  assert.notEqual(wallClockMinutes("2026-12-18T00:00"), null);
  assert.notEqual(wallClockMinutes("2026-12-18T23:59"), null);
  assert.equal(wallClockMinutes("2026-12-18T10:60"), null);
  assert.equal(wallClockMinutes("2026-12-18T24:00"), null);
  assert.equal(wallClockMinutes("2026-02-31T10:00"), null);
  assert.equal(wallClockMinutes("2026-13-01T10:00"), null);
  assert.equal(wallClockMinutes("2026-12-18T10:00junk"), null);
  assert.equal(wallClockMinutes("2026-12-18T10:00:30"), null);
  assert.equal(wallClockMinutes("2026-12-18 10:00"), null);
});

test("hidden timestamps clear with parent answer and scenario switch", () => {
  const full = base as any;
  // Alternate No / Not sure clears alternate timestamp + derived minutes.
  for (const v of [false, null]) {
    const r = factsForDisruption({ ...full, alternateOffered: v }, "denied_boarding");
    assert.equal(r.alternateDepartureAt, null);
    assert.equal(r.alternateDepartureAfterOriginalMinutes, null);
    assert.equal(r.passengerAcceptsAlternate, null);
  }
  // Connecting No / Not sure clears final-arrival timestamps + minutes.
  for (const v of [false, null]) {
    const r = factsForDisruption({ ...full, bookedConnectingFlights: v }, "denied_boarding");
    assert.equal(r.finalArrivalScheduledAt, null);
    assert.equal(r.finalArrivalActualAt, null);
    assert.equal(r.finalArrivalDelayMinutes, null);
  }
  // Cancellation -> delay -> cancellation: notified time must not revive.
  const asDelayed = factsForDisruption(full, "delayed");
  assert.equal(asDelayed.notifiedAt, null);
  assert.equal(asDelayed.alternateDepartureAt, null);
  assert.equal(asDelayed.finalArrivalActualAt, null);
  const backToCancelled = factsForDisruption(asDelayed, "cancelled");
  assert.equal(backToCancelled.notifiedAt, null);
  assert.equal(backToCancelled.revisedDepartureAt, null);
  assert.equal(backToCancelled.revisedCommunicatedAt, null);
});

test("API rejects impossible source timestamps, accepts valid ones", async () => {
  const dir = mkdtempSync(join(process.env.TMPDIR || "/tmp", "fr-exact-ts-"));
  const db = createDatabase(join(dir, "t.db"));
  try {
    const guest = createActionContext(db);
    for (const bad of ["2026-12-18T10:60", "2026-12-18T24:00", "2026-02-31T10:00", "2026-12-18T10:00junk"]) {
      await assert.rejects(
        dispatchAction(Actions, guest, "checkRights", {
          ...base, notifiedAt: bad, evidenceText: "", pnr: "", passengerName: "", contactEmail: "",
        }),
        undefined,
        bad,
      );
    }
    for (const good of ["2026-12-18T00:00", "2026-12-18T23:59"]) {
      const ok = (await dispatchAction(Actions, guest, "checkRights", {
        ...base, notifiedAt: good, evidenceText: "", pnr: "", passengerName: "", contactEmail: "",
      })) as any;
      assert.ok(ok.verdict.headline, good);
    }
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
