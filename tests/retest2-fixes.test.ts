import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { parsePanicText, scrubPanicText } from "../client/src/panic.ts";
import { Actions } from "../server/src/actions.js";
import { extractEvidenceFallback } from "../server/src/fallbacks.js";
import { scrubEvidence } from "../server/src/pii.js";
import { createActionContext, createDatabase, dispatchAction } from "../server/src/runtime.js";

process.env.FOGRESCUE_PNR_KEY = Buffer.alloc(32, 7).toString("base64");
const facts = {
  airline: "IndiGo", flightNumber: "6E-2341", origin: "DEL", destination: "HYD",
  flightDate: "2026-12-16", departureTime: "06:15", disruptionType: "delayed",
  reasonCategory: "fog_weather", reasonText: "low visibility / fog", noticeTiming: "unknown",
  blockTimeHours: 2, delayHours: 4, checkedIn: true, contactProvided: true,
  bookingChannel: "airline_direct", paymentMethod: "credit_card", fareInr: 4500,
  downgraded: null, ticketCostInr: null, preferredOption: "refund",
};

test("delay: revised time never overwrites scheduled; delay derived, latest update wins", () => {
  const sms = "IndiGo 6E-2341 DEL to HYD delayed due fog. Revised departure 10:15. Scheduled departure 06:15.";
  const p = parsePanicText(sms, "2026-12-16");
  assert.equal(p.departureTime, "06:15");
  assert.equal(p.revisedDepartureTime, "10:15");
  assert.equal(p.delayHours, 4);
  const appended = parsePanicText(sms + "\n--- newer airline update ---\nRevised departure 12:45 due fog.", "2026-12-16");
  assert.equal(appended.departureTime, "06:15");
  assert.equal(appended.revisedDepartureTime, "12:45");
  assert.equal(appended.delayHours, 6.5);
  const overnight = parsePanicText("Flight 6E-2341 delayed, scheduled 23:30, revised departure 02:30", "2026-12-16");
  assert.equal(overnight.delayHours, 3);
  const explicit = parsePanicText("Flight 6E-2341 delayed by 4 hours 30 minutes due fog", "2026-12-16");
  assert.equal(explicit.delayHours, 4.5);
  const fb = extractEvidenceFallback(sms);
  assert.equal(fb.departureTime, "06:15");
  assert.equal(fb.revisedDepartureTime, "10:15");
  assert.equal(fb.delayHours, 4);
});

test("phone scrub: grouped/landline formats, flight facts untouched", () => {
  for (const t of ["call +91 98765 43210", "91-9876543210", "098765 43210", "+91-98-7654-3210", "phone: 011-41551234"]) {
    assert.doesNotMatch(scrubEvidence(t), /\d{5}/, t);
    assert.doesNotMatch(scrubPanicText(t), /\d{5}/, t);
  }
  const once = scrubEvidence("PNR X7K2PQ call 9876543210");
  assert.equal(scrubEvidence(once), once, "scrubbing is idempotent");
  assert.match(scrubEvidence("flight 6E-2341 on 16/12/2026 delay 4 hours fare 4500"), /6E-2341/);
});

test("notes/reply scrubbed, family stale cleared, stage/deadline agree, AirSewa provenance", async () => {
  const dir = mkdtempSync(join(process.cwd(), ".fogrescue-test-"));
  const db = createDatabase(join(dir, "t.db"));
  const ctx = createActionContext(db, { isAdmin: false, ownerId: null, user: { id: 1, email: "t@test.in", name: "T" } } as any);
  try {
    const created = (await dispatchAction(Actions, ctx, "createCase", {
      ...facts, evidenceText: "Delayed due fog. Call +91 98765 43210. PNR X7K2PQ.",
      pnr: "X7K2PQ", passengerName: "Test Passenger", contactEmail: "t@test.in",
    })) as any;
    await dispatchAction(Actions, ctx, "addCaseNote", { id: created.id, title: "Called 9876543210", detail: "Agent phone: 011-41551234, email a@example.in" });
    const reply = (await dispatchAction(Actions, ctx, "analyseReply", {
      id: created.id, replyText: "Dear passenger, call us on +91 98765 43210. Refund will be processed as per policy in 30 days. No meals will be provided.",
    })) as any;
    assert.doesNotMatch(JSON.stringify(reply), /98765|41551234/);
    let detail = (await dispatchAction(Actions, ctx, "getCase", { id: created.id })) as any;
    assert.doesNotMatch(JSON.stringify(detail.events), /98765|41551234|a@example/);
    // Reply before any claim sent: honest stage, no fabricated deadline anchor.
    assert.equal(detail.status, "reply_received");
    assert.equal(detail.sentAt, null);

    // Jumping to a post-sent stage starts deadlines from that stage date.
    await dispatchAction(Actions, ctx, "updateCaseStatus", { id: created.id, status: "waiting", note: "sent, call 9876543210", date: "2026-12-10" });
    detail = (await dispatchAction(Actions, ctx, "getCase", { id: created.id })) as any;
    assert.match(detail.sentAt, /^2026-12-10/);
    assert.doesNotMatch(JSON.stringify(detail.events), /9876543210/);
    const reminders = (await dispatchAction(Actions, ctx, "getReminders", { accessTokens: [] })) as any;
    assert.ok(JSON.stringify(reminders).includes("2026-12-17"), "refund deadline = sent + 7d");
    // Back to pre-sent clears the anchor; future stage dates rejected.
    await dispatchAction(Actions, ctx, "updateCaseStatus", { id: created.id, status: "claim_ready", note: "", date: "" });
    detail = (await dispatchAction(Actions, ctx, "getCase", { id: created.id })) as any;
    assert.equal(detail.sentAt, null);
    await assert.rejects(() => dispatchAction(Actions, ctx, "updateCaseStatus", { id: created.id, status: "sent", note: "", date: "2999-01-01" }), /future/);
    await dispatchAction(Actions, ctx, "updateCaseStatus", { id: created.id, status: "sent", note: "", date: "2026-12-10" });

    const pack = (await dispatchAction(Actions, ctx, "airSewaPack", { id: created.id })) as any;
    assert.match(pack.content, /Where each part came from \(provenance\)/);
    assert.match(pack.content, /not independently verified/);
    assert.match(pack.content, /Claim sent to airline: 2026-12-10/);
    assert.match(pack.content, /Passenger choice recorded: full refund/);
    assert.doesNotMatch(pack.content, /98765|41551234|a@example/);

    // Family: stale delay/ETA cleared on status change and identity change.
    const watch = (await dispatchAction(Actions, ctx, "createFamilyWatch", {
      airline: "IndiGo", flightNumber: "6E2341", origin: "DEL", destination: "HYD",
      flightDate: "2026-12-16", departureTime: "06:15", status: "delayed", delayHours: 4,
      etaText: "arriving 12:30", reasonCategory: "fog_weather",
    })) as any;
    await dispatchAction(Actions, ctx, "updateFamilyWatch", { id: watch.id, status: "on_time" });
    let list = (await dispatchAction(Actions, ctx, "listFamilyWatches", {})) as any;
    assert.equal(list.watches[0].delayHours, null);
    assert.equal(list.watches[0].etaText, "");
    await dispatchAction(Actions, ctx, "updateFamilyWatch", { id: watch.id, status: "delayed", delayHours: 2, etaText: "arriving 11:00" });
    await dispatchAction(Actions, ctx, "updateFamilyWatch", { id: watch.id, flightNumber: "6E9999" });
    list = (await dispatchAction(Actions, ctx, "listFamilyWatches", {})) as any;
    assert.equal(list.watches[0].status, "unknown");
    assert.equal(list.watches[0].delayHours, null);
    assert.equal(list.watches[0].etaText, "");
    const fam = (await dispatchAction(Actions, ctx, "getFamilyWatch", { shareToken: watch.shareToken })) as any;
    assert.equal(fam.watch.delayHours, null);
    assert.equal(fam.watch.etaText, "");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
