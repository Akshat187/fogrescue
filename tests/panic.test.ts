import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  parseBoardingPass, parseFlightNumberInput, parsePanicText, scrubPanicText,
} from "../client/src/panic.ts";
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const TODAY = "2026-12-16";

test("panic: SMS parsed on-device, PNR stripped from kept evidence", () => {
  const sms = "Dear Passenger, your IndiGo flight 6E-2341 from Delhi (DEL) to Mumbai (BOM) on 16 Dec 2026, departing 06:15, has been cancelled due to low visibility / fog. PNR: X7K2PQ. Call 9876543210.";
  const p = parsePanicText(sms, TODAY);
  assert.equal(p.airline, "IndiGo");
  assert.equal(p.flightNumber, "6E-2341");
  assert.equal(p.origin, "DEL");
  assert.equal(p.destination, "BOM");
  assert.equal(p.flightDate, "2026-12-16");
  assert.equal(p.departureTime, "06:15");
  assert.equal(p.disruptionType, "cancelled");
  assert.equal(p.reasonCategory, "fog_weather");
  assert.deepEqual(p.missing, []);
  const kept = scrubPanicText(sms);
  assert.doesNotMatch(kept, /X7K2PQ|9876543210/);
  assert.match(kept, /PNR: \[removed\]/);
});

test("panic: flight number + day chips, route/reason honestly missing", () => {
  const p = parseFlightNumberInput("6e 2341", TODAY);
  assert.equal(p?.flightNumber, "6E-2341");
  assert.equal(p?.airline, "IndiGo");
  assert.equal(p?.flightDate, TODAY);
  assert.equal(p?.disruptionType, null);
  assert.ok(p?.missing.some((x) => x.startsWith("What happened")));
  assert.equal(parseFlightNumberInput("hello", TODAY), null);
  const delayed = parsePanicText("AI-202 DEL to HYD today delayed, technical snag", TODAY);
  assert.equal(delayed.origin, "DEL");
  assert.equal(delayed.destination, "HYD");
  assert.equal(delayed.disruptionType, "delayed");
  assert.equal(delayed.reasonCategory, "technical");
});

test("panic: boarding pass parsed locally, name/PNR never returned", () => {
  // BCBP: name + PNR occupy the head of the payload; parser must skip them.
  const payload = "M1" + "BHATNAGAR/AKSHAT".padEnd(20) + "E" + "ABC123 ".padEnd(7)
    + "DEL" + "BOM" + "6E ".padEnd(3) + "2341 ".padEnd(5) + "350" + "Y014A";
  const p = parseBoardingPass(payload, TODAY);
  assert.equal(p?.flightNumber, "6E-2341");
  assert.equal(p?.origin, "DEL");
  assert.equal(p?.destination, "BOM");
  assert.equal(p?.flightDate, "2026-12-16");
  assert.doesNotMatch(JSON.stringify(p), /BHATNAGAR|ABC123/);
  assert.equal(parseBoardingPass("not a boarding pass", TODAY), null);
});

test("panic UI: one small step, confirm gate, no PNR ask, on-device copy", () => {
  const flow = read("../client/src/PanicFlow.tsx");
  const app = read("../client/src/App.tsx");
  assert.match(flow, /Breathe\. <em/);
  assert.match(flow, /No long form\. No PNR\./);
  assert.match(flow, /Just the flight number/);
  assert.match(flow, /Paste the airline SMS/);
  assert.match(flow, /Scan boarding pass/);
  assert.match(flow, /Is this your flight\?/);
  assert.match(flow, /Yes, that's mine — show my rights/);
  assert.match(flow, /Why no PNR\?/);
  assert.match(app, /<PanicFlow/);
  assert.doesNotMatch(flow, /api\.extractEvidence/);
});
