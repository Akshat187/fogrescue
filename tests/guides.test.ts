import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { jurisdictionForDeparture, outcomeBucket } from "../client/src/App.tsx";
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("jurisdiction router: DGCA for India, EU/UK routed away, no EU amounts for India", () => {
  assert.equal(jurisdictionForDeparture("Delhi (DEL)").kind, "dgca");
  assert.equal(jurisdictionForDeparture("Hyderabad").kind, "dgca");
  assert.equal(jurisdictionForDeparture("Frankfurt (FRA)").kind, "eu");
  assert.equal(jurisdictionForDeparture("London (LHR)").kind, "uk");
  assert.equal(jurisdictionForDeparture("").kind, "unknown");
  assert.match(jurisdictionForDeparture("Delhi (DEL)").note, /EU compensation amounts do not apply/);
  assert.match(jurisdictionForDeparture("Frankfurt (FRA)").note, /does not calculate EU amounts/);
});

test("outcome split buckets: cash/refund/rebook/care/expenses separate", () => {
  assert.equal(outcomeBucket("Cash compensation"), "cash");
  assert.equal(outcomeBucket("Full refund"), "refund");
  assert.equal(outcomeBucket("Alternate flight"), "rebook");
  assert.equal(outcomeBucket("Meals and hotel"), "care");
  assert.equal(outcomeBucket("Written reason"), "expenses");
});

test("honest guides: problem entry, baggage, airline/airport, no fees/fake trust", () => {
  const app = read("../client/src/App.tsx");
  assert.match(app, /What went wrong\?/);
  assert.match(app, /Baggage lost \/ delayed \/ damaged/);
  assert.match(app, /id="baggage-guide"/);
  assert.match(app, /Property Irregularity Report \(PIR\)/);
  assert.match(app, /Airline &amp; airport rights pages/);
  assert.match(app, /Search airline or airport/);
  assert.match(app, /charges no fee and takes no assignment/);
  assert.match(app, /Case tracker:/);
  assert.doesNotMatch(app, /€\d|no win, no fee|success rate of|passengers helped/i);
});
