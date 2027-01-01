import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { copilotSteps } from "../server/src/master.ts";
import { analyseReplyFallback, extractEvidenceFallback } from "../server/src/fallbacks.ts";
import { decide } from "../server/src/rules.ts";
import { parsePanicText } from "../client/src/panic.ts";

const app = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
const dash = readFileSync(new URL("../client/src/Dashboard.tsx", import.meta.url), "utf8");
const panicFlow = readFileSync(new URL("../client/src/PanicFlow.tsx", import.meta.url), "utf8");

test("dashboard next step is not stale after reply check", () => {
  const overdue = [{ caseId: 1, kind: "follow_up", dueAt: "2026-12-10", overdue: true, message: "7 days since claim" }];
  const follow = copilotSteps([{ id: 1, title: "6E DEL-HYD", status: "follow_up", sentAt: new Date(), updatedAt: new Date() }], overdue);
  assert.match(follow[0]!.action, /Send the follow-up/);
  assert.equal(follow[0]!.urgency, "now");
  const replied = copilotSteps([{ id: 1, title: "x", status: "reply_received", sentAt: new Date(), updatedAt: new Date() }], overdue);
  assert.match(replied[0]!.action, /Check the airline reply/);
  const waiting = copilotSteps([{ id: 1, title: "x", status: "waiting", sentAt: new Date(), updatedAt: new Date() }], overdue);
  assert.match(waiting[0]!.action, /Chase the airline/);
  assert.match(dash, /refetchOnMount: "always"/);
});

test("english follow-up is specific: flight, route, date, choice, fare, clauses", () => {
  const v = decide({ airline: "IndiGo", flightNumber: "6E-1234", origin: "DEL", destination: "HYD", flightDate: "2026-12-16", departureTime: "06:15", disruptionType: "delayed", reasonCategory: "fog_weather", reasonText: "fog", noticeTiming: "unknown", blockTimeHours: 2.2, delayHours: 7.5, fareInr: 4500, bookingChannel: "airline_direct", paymentMethod: "credit_card", checkedIn: true, contactProvided: true, downgraded: false, ticketCostInr: null, preferredOption: "refund", sectorType: "domestic" } as never);
  const r = analyseReplyFallback("Due to fog no compensation is payable. As per policy we regret the inconvenience.", v, "Test Passenger",
    { airline: "IndiGo", flightNumber: "6E-1234", origin: "DEL", destination: "HYD", flightDate: "2026-12-16", disruptionType: "delayed", preferredOption: "refund", fareInr: 4500 });
  assert.match(r.followUpDraft, /Subject: Follow-up/);
  assert.match(r.followUpDraft, /6E-1234/);
  assert.match(r.followUpDraft, /DEL to HYD/);
  assert.match(r.followUpDraft, /2026-12-16/);
  assert.match(r.followUpDraft, /chosen option is a full refund/);
  assert.match(r.followUpDraft, /₹4,500/);
  assert.match(r.followUpDraft, /3\.4\.2/);
  assert.match(r.followUpDraft, /AirSewa/);
});

test("name/PNR/email do not stale verdict; Hindi copy refreshes identity", () => {
  assert.match(app, /const fingerprint = JSON\.stringify\(\{ facts: submitFacts, evidence: submitEvidence \}\)/);
  assert.doesNotMatch(app, /fingerprint = JSON\.stringify\(\{ facts, evidence, pnr/);
  assert.match(app, /result\.identity !== identity/);
  assert.match(app, /fresh\.hindiLetter/);
});

test("time inference: am/pm, STD/ETD, compact delay (client + server)", () => {
  const sms = "IndiGo 6E-1234 DEL to HYD on 16 Dec 2026 delayed due to fog. STD 6:15 am, ETD 1:45 pm.";
  const p = parsePanicText(sms, "2026-12-16");
  assert.equal(p.departureTime, "06:15");
  assert.equal(p.revisedDepartureTime, "13:45");
  assert.equal(p.delayHours, 7.5);
  const s = extractEvidenceFallback(sms);
  assert.equal(s.departureTime, "06:15");
  assert.equal(s.revisedDepartureTime, "13:45");
  assert.equal(s.delayHours, 7.5);
  const compact = parsePanicText("Flight 6E-1234 delayed by 7h30m due to fog, DEL to HYD today", "2026-12-16");
  assert.equal(compact.delayHours, 7.5);
  const mins = parsePanicText("Flight 6E-1234 DEL to HYD, 90-minute delay due to fog today", "2026-12-16");
  assert.equal(mins.delayHours, 1.5);
  const nowAt = parsePanicText("IndiGo 6E-1234 DEL-HYD scheduled departure 06:15, will now depart at 13:45 due to fog today", "2026-12-16");
  assert.equal(nowAt.delayHours, 7.5);
});

test("route confirm layout wraps as chips, not one overflowing line", () => {
  assert.match(panicFlow, /flex flex-wrap items-center gap-1\.5/);
  assert.match(panicFlow, /summaryLine\(parsed, todayIso\)\.split/);
  assert.match(panicFlow, /break-words/);
});
