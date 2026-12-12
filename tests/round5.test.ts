// Round 5: Skeptic Mode, rule trace, AirSewa readiness, security audit
// (constant-time compare, strict AI-output clamping, no VITE_ secrets).
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { decide, evidenceReadiness, airSewaPack, type Facts } from "../server/src/rules.js";
import { constantTimeEqual, sanitizeExtracted, sanitizeReply } from "../server/src/actions.js";

const base: Facts = {
  airline: "IndiGo", flightNumber: "6E-2134", origin: "Delhi (DEL)", destination: "Hyderabad (HYD)",
  flightDate: "2026-12-18", departureTime: "06:15", disruptionType: "cancelled",
  reasonCategory: "fog_weather", reasonText: "low visibility / fog", noticeTiming: "under_24h",
  blockTimeHours: 2.2, delayHours: null, checkedIn: true, contactProvided: true,
  bookingChannel: "airline_direct", paymentMethod: "credit_card", fareInr: 4500,
};

test("skeptic: fog is claimed_unverified, DGCA still requires alternate/refund", () => {
  const v = decide(base);
  assert.equal(v.skeptic.causeStatus, "claimed_unverified");
  assert.ok(v.skeptic.airlineClaims.some((c) => c.includes("not independently verified")));
  assert.ok(v.skeptic.dgcaRequires.some((c) => /Alternate flight/i.test(c)));
  assert.ok(v.skeptic.dgcaRequires.some((c) => /Full refund/i.test(c)));
  assert.ok(v.skeptic.note.includes("removes cash compensation only"));
  assert.ok(!/fog.*cash compensation is payable/i.test(v.skeptic.note));
});
test("skeptic: unknown cause is not_stated, never assumed fog", () => {
  const v = decide({ ...base, reasonCategory: "unknown", reasonText: "" });
  assert.equal(v.skeptic.causeStatus, "not_stated");
  assert.ok(v.skeptic.note.includes("cannot be decided"));
});
test("skeptic: technical cause is stated, normal rules", () => {
  const v = decide({ ...base, reasonCategory: "technical", reasonText: "technical snag" });
  assert.equal(v.skeptic.causeStatus, "stated");
  assert.equal(v.extraordinary, false);
});
test("rule trace: 3 steps parsed -> cause -> clause", () => {
  const v = decide(base);
  assert.equal(v.ruleTrace.length, 3);
  assert.ok(v.ruleTrace[0]!.detail.includes("6E-2134"));
  assert.ok(v.ruleTrace[1]!.detail.includes("unverified"));
  assert.ok(v.ruleTrace[2]!.detail.includes("CAR Part IV"));
});
test("readiness: complete case scores high, empty scores low", () => {
  const full = evidenceReadiness({ ...base, evidenceText: "sms", pnr: "X7K2PQ", passengerName: "A", hasAirlineReply: true });
  assert.equal(full.score, 100); assert.equal(full.level, "ready");
  const empty = evidenceReadiness({ ...base, flightNumber: "", flightDate: "", origin: "", destination: "", reasonCategory: "unknown", noticeTiming: "unknown", evidenceText: "", pnr: "" });
  assert.ok(empty.score <= 25); assert.equal(empty.level, "not_ready");
  assert.ok(empty.checklist.some((c) => !c.done && c.label.includes("PNR")));
});
test("airsewa pack includes readiness score and checklist", () => {
  const pack = airSewaPack(base, decide(base), { passengerName: "A", pnr: "X7K2PQ", contactEmail: "", evidenceText: "sms", status: "sent", events: [] });
  assert.ok(pack.includes("Evidence readiness"));
  assert.ok(pack.includes("[x] PNR"));
});
test("constantTimeEqual: equal, different, different-length", () => {
  assert.equal(constantTimeEqual("abc123", "abc123"), true);
  assert.equal(constantTimeEqual("abc123", "abc124"), false);
  assert.equal(constantTimeEqual("short", "a-much-longer-token-value"), false);
  assert.equal(constantTimeEqual("", ""), true);
});
test("sanitizeExtracted clamps markup, bad flight/time/pnr, whitelists uncertain", () => {
  const out = sanitizeExtracted({
    airline: "<script>IndiGo</script>" + "x".repeat(200), flightNumber: "not a flight!!",
    origin: "Delhi", destination: "Hyderabad", flightDate: "2026-13-45", departureTime: "99:99",
    pnr: "x7k2pq!", disruptionType: "cancelled", reasonCategory: "fog_weather",
    reasonText: "fog\u0000< b >", noticeTiming: "unknown", uncertainFields: ["airline", "evilField", 42],
  });
  assert.ok(!out.airline.includes("<") && out.airline.length <= 80);
  assert.equal(out.flightNumber, null);
  assert.equal(out.flightDate, null);
  assert.equal(out.departureTime, null);
  assert.equal(out.pnr, "X7K2PQ");
  assert.ok(out.uncertainFields.includes("flightNumber"));
  assert.ok(!out.uncertainFields.includes("evilField"));
});
test("sanitizeExtracted keeps valid values", () => {
  const out = sanitizeExtracted({ airline: "IndiGo", flightNumber: "6e-2134", origin: "DEL", destination: "HYD", flightDate: "2026-12-18", departureTime: "06:15", pnr: null, disruptionType: "cancelled", reasonCategory: "fog_weather", reasonText: "fog", noticeTiming: "under_24h", uncertainFields: [] });
  assert.equal(out.flightNumber, "6E-2134");
  assert.equal(out.departureTime, "06:15");
  assert.deepEqual(out.uncertainFields, []);
});
test("sanitizeReply caps lists and lengths, strips control chars", () => {
  const out = sanitizeReply({ assessment: "partial", offered: Array(20).fill("<b>refund</b>"), gaps: ["x".repeat(500)], explanation: "e".repeat(5000), followUpDraft: "hi\u0001there" + "y".repeat(9000) });
  assert.equal(out.offered.length, 10);
  assert.ok(!out.offered[0].includes("<"));
  assert.ok(out.gaps[0].length <= 300);
  assert.ok(out.explanation.length <= 2000);
  assert.ok(out.followUpDraft.length <= 6000 && !out.followUpDraft.includes("\u0001"));
});
test("client source has no VITE_ vars or import.meta.env secrets", () => {
  const dir = join(process.cwd(), "client/src");
  const files = readdirSync(dir, { recursive: true }) as string[];
  for (const f of files) {
    if (!/\.(ts|tsx)$/.test(f)) continue;
    const src = readFileSync(join(dir, f), "utf8");
    assert.ok(!src.includes("VITE_"), f);
    assert.ok(!src.includes("import.meta.env"), f);
  }
  const viteCfg = readFileSync(join(process.cwd(), "client/vite.config.ts"), "utf8");
  assert.ok(!viteCfg.includes("define:"), "no env define injection");
});
