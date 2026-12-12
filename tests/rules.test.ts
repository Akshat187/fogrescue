// Rules-engine tests (Phase 1). Run with: npm test
// The verdicts asserted here encode DGCA CAR Section 3, Series M, Part IV
// Rev. 4 and Part II Rev. 3 exactly as the production plan requires —
// including the softened fog wording: compensation is excluded only where
// the disruption is clearly attributable to the weather, and the airline
// can be asked to state the recorded cause in writing.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { decide, missingEvidence, refundTimelineText, type Facts } from "../server/src/rules.js";
// Minimal expect shim so the Phase 1 rules tests run under node --test.
function expect(actual: any) {
  return {
    toBe: (e: any) => assert.equal(actual, e),
    toEqual: (e: any) => assert.deepEqual(actual, e),
    toContain: (e: any) => assert.ok(String(actual).includes(e), `expected ${JSON.stringify(actual)} to contain ${JSON.stringify(e)}`),
    toMatch: (e: any) => assert.match(String(actual), e),
    toBeUndefined: () => assert.equal(actual, undefined),
    toBeDefined: () => assert.notEqual(actual, undefined),
    toBeGreaterThan: (e: number) => assert.ok(actual > e),
    toBeGreaterThanOrEqual: (e: number) => assert.ok(actual >= e),
    toBeLessThan: (e: number) => assert.ok(actual < e),
    not: {
      toBe: (e: any) => assert.notEqual(actual, e),
      toContain: (e: any) => assert.ok(!String(actual).includes(e)),
      toMatch: (e: any) => assert.doesNotMatch(String(actual), e),
    },
  };
}

const base: Facts = {
  airline: "IndiGo",
  flightNumber: "6E-2134",
  origin: "Delhi (DEL)",
  destination: "Hyderabad (HYD)",
  flightDate: "2026-12-18",
  departureTime: "06:15",
  disruptionType: "cancelled",
  reasonCategory: "fog_weather",
  reasonText: "low visibility / fog",
  noticeTiming: "under_24h",
  blockTimeHours: 2.2,
  delayHours: null,
  checkedIn: true,
  contactProvided: true,
  bookingChannel: "airline_direct",
  paymentMethod: "credit_card",
  fareInr: 4500,
};

const item = (f: Facts, titlePart: string) =>
  decide(f).items.find((i) => i.title.toLowerCase().includes(titlePart.toLowerCase()));

describe("fog cancellation", () => {
  const v = decide(base);
  test("is flagged extraordinary and carries rules version", () => {
    expect(v.extraordinary).toBe(true);
    expect(v.rulesVersion).toContain("Rev. 4");
    expect(v.verifiedOn.length).toBeGreaterThan(0);
  });
  test("alternate flight and refund are separate entitled outputs", () => {
    expect(item(base, "Alternate flight")?.status).toBe("entitled");
    expect(item(base, "Full refund")?.status).toBe("entitled");
  });
  test("compensation wording is conditional on proven fog cause, not absolute", () => {
    const comp = item(base, "Cash compensation");
    expect(comp?.status).toBe("not_entitled");
    expect(comp?.title).toContain("proven cause");
    expect(comp?.detail).toContain("clearly attributable");
  });
  test("passenger is told to make the airline state the cause in writing", () => {
    const proof = item(base, "state the cause in writing");
    expect(proof?.status).toBe("ask");
    expect(proof?.clause).toContain("1.5");
  });
  test("meals/hotel in fog are uncertain, never promised", () => {
    expect(item(base, "Meals / hotel")?.status).toBe("uncertain");
  });
});

describe("non-weather cancellation with late notice", () => {
  const tech: Facts = { ...base, reasonCategory: "technical", reasonText: "aircraft snag" };
  test("compensation entitled on top of refund, capped by block time and fare", () => {
    const comp = item(tech, "Cash compensation on top");
    expect(comp?.status).toBe("entitled");
    // block 2.2h -> cap ₹10,000; fare ₹4,500 -> lower amount wins
    expect(comp?.detail).toContain("₹4,500");
  });
  test("no compensation when no contact details were on the booking (3.3.3)", () => {
    const comp = item({ ...tech, contactProvided: false }, "Compensation blocked");
    expect(comp?.status).toBe("not_entitled");
  });
  test("unknown contact details make compensation uncertain, not a yes", () => {
    const comp = item({ ...tech, contactProvided: null }, "Cash compensation on top");
    expect(comp?.status).toBe("uncertain");
  });
  test("unknown notice timing yields an uncertain compensation answer", () => {
    const comp = item({ ...tech, noticeTiming: "unknown" }, "depends on when they told you");
    expect(comp?.status).toBe("uncertain");
  });
  test("2+ weeks notice: no extra compensation, choice remains", () => {
    const f: Facts = { ...tech, noticeTiming: "over_2_weeks" };
    expect(item(f, "No extra cash compensation")?.status).toBe("not_entitled");
    expect(item(f, "Full refund")?.status).toBe("entitled");
  });
});

describe("delays", () => {
  const delayed: Facts = { ...base, disruptionType: "delayed", reasonCategory: "technical", delayHours: 3 };
  test("meals switch on at the block-time threshold (2.2h block -> 2h)", () => {
    expect(item(delayed, "Free meals")?.status).toBe("entitled");
    expect(item({ ...delayed, delayHours: 1 }, "Meals not yet due")?.status).toBe("not_entitled");
  });
  test("meals in fog are uncertain under 3.4.4, not entitled", () => {
    const fogDelay: Facts = { ...delayed, reasonCategory: "fog_weather" };
    expect(item(fogDelay, "Free meals")?.status).toBe("uncertain");
  });
  test("domestic delay over 6h: alternate within 6h or full refund", () => {
    expect(item({ ...delayed, delayHours: 7 }, "Alternate flight within 6 hours")?.status).toBe("entitled");
  });
  test("hotel for >6h delay on a 20:00-03:00 departure", () => {
    const night: Facts = { ...delayed, delayHours: 7, departureTime: "21:40" };
    expect(item(night, "Hotel accommodation")?.status).toBe("entitled");
    const day: Facts = { ...delayed, delayHours: 7, departureTime: "10:00" };
    expect(item(day, "Hotel accommodation")).toBeUndefined();
    expect(item(day, "Hotel on overnight-scale")?.status).toBe("ask");
  });
  test("no fixed cash compensation for delay alone", () => {
    expect(item(delayed, "No fixed cash compensation")?.status).toBe("not_entitled");
  });
  test("burden of proof about notice sits with the airline (3.4.5)", () => {
    expect(item(delayed, "must prove when it informed you")?.clause).toContain("3.4.5");
  });
});

describe("denied boarding", () => {
  const db: Facts = { ...base, disruptionType: "denied_boarding", reasonCategory: "overbooking" };
  test("volunteers first, then 200%/400% compensation", () => {
    expect(item(db, "Volunteers must be asked first")?.status).toBe("entitled");
    expect(item(db, "200% or 400%")?.status).toBe("entitled");
    expect(decide(db).extraordinary).toBe(false);
  });
});

describe("refund timelines (CAR Part II Rev. 3)", () => {
  test("credit card: 7 days", () => {
    expect(refundTimelineText(base)).toContain("within 7 days");
  });
  test("cash: immediate at selling office", () => {
    expect(refundTimelineText({ ...base, paymentMethod: "cash" })).toContain("immediate");
  });
  test("agent/portal: 14 working days and airline stays responsible", () => {
    const t = refundTimelineText({ ...base, bookingChannel: "agent_portal" });
    expect(t).toContain("14 working days");
    expect(t).toContain("responsible");
  });
});

describe("missing evidence", () => {
  test("empty facts flag the essentials, never silently pass", () => {
    const missing = missingEvidence({
      ...base,
      airline: "",
      flightNumber: "",
      flightDate: "",
      origin: "",
      destination: "",
      evidenceText: "",
      pnr: "",
    });
    expect(missing).toContain("Airline name");
    expect(missing).toContain("PNR / booking reference");
    expect(missing.length).toBeGreaterThanOrEqual(5);
  });
  test("complete facts flag nothing except case-specific gaps", () => {
    const missing = missingEvidence({ ...base, evidenceText: "sms text", pnr: "X7K2PQ" });
    expect(missing).toEqual([]);
  });
});
