// Task 3 P0: DGCA entitlement edge-case matrix (1 Jan 2027).
// Source verified 1 Jan 2027: DGCA CAR Section 3, Series M, Part IV,
// Issue I, Rev. 4 dated 25 Jan 2023, effective 15 Feb 2023 (full text:
// DGCA CAR PDF D3M_M4_R4_Jan2023; no newer Part IV revision found).
// Every row asserts exact status + clause + amount/explanation at
// -1 / at / +1 minute (or km) around each threshold. Ambiguities are
// listed in docs/DGCA_EDGE_MATRIX.md — never guessed here.
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { decide, evidenceStrength, missingEvidence, type Facts, type VerdictItem } from "../server/src/rules.js";

const base: Facts = {
  airline: "IndiGo", flightNumber: "6E-2134", origin: "Delhi (DEL)",
  destination: "Hyderabad (HYD)", flightDate: "2026-12-18",
  departureTime: "10:00", disruptionType: "cancelled",
  reasonCategory: "technical", reasonText: "aircraft snag",
  noticeTiming: "under_24h", blockTimeHours: 2.2, delayHours: null,
  checkedIn: true, contactProvided: true, bookingChannel: "airline_direct",
  paymentMethod: "credit_card", fareInr: 4500, sectorType: "domestic",
};
const TODAY = "2027-01-01";
const items = (f: Facts) => decide(f, TODAY).items;
const find = (f: Facts, re: RegExp): VerdictItem | undefined =>
  items(f).find((i) => re.test(i.title));
function check(f: Facts, re: RegExp, status: string, clausePart: string, detailPart?: string) {
  const i = find(f, re);
  assert.ok(i, `missing item ${re} in ${items(f).map((x) => x.title).join(" | ")}`);
  assert.equal(i.status, status, `${i.title} status`);
  assert.ok(i.clause.includes(clausePart), `${i.title} clause ${i.clause} lacks ${clausePart}`);
  if (detailPart) assert.ok(i.detail.includes(detailPart), `${i.title} detail lacks ${detailPart}: ${i.detail}`);
  return i;
}
const mins = (m: number) => m / 60;

describe("cancellation notice boundaries (para 3.3.1-3.3.2)", () => {
  // 14 days = 20160 min; 24h = 1440 min. Compensation only <24h.
  const rows: Array<[number, string]> = [
    [20161, "not_entitled"], [20160, "not_entitled"], [20159, "not_entitled"],
    [1441, "not_entitled"], [1440, "not_entitled"], [1439, "entitled"],
    [0, "entitled"],
  ];
  for (const [notice, status] of rows)
    test(`notice ${notice}min -> compensation ${status}, alternate/refund always entitled`, () => {
      const f = { ...base, noticeMinutesBeforeDeparture: notice };
      check(f, /Alternate flight, if/, "entitled", "3.3.1");
      check(f, /Full refund, if/, "entitled", "3.3.1");
      if (status === "entitled")
        check(f, /Cash compensation on top/, "entitled", "3.3.2", "₹4,500");
      else
        check(f, /No extra cash compensation/, "not_entitled", "3.3.1");
    });
  test("exact minutes override a wrong bucket", () => {
    check({ ...base, noticeTiming: "over_2_weeks", noticeMinutesBeforeDeparture: 1439 },
      /Cash compensation on top/, "entitled", "3.3.2");
    check({ ...base, noticeTiming: "under_24h", noticeMinutesBeforeDeparture: 1440 },
      /No extra cash compensation/, "not_entitled", "3.3.1");
  });
  test("exact minutes override unknown bucket at 24h and 14d boundaries (-1/at/+1)", () => {
    const rows: Array<[number, string]> = [
      [1439, "entitled"], [1440, "not_entitled"], [1441, "not_entitled"],
      [20159, "not_entitled"], [20160, "not_entitled"], [20161, "not_entitled"],
    ];
    for (const [notice, status] of rows) {
      const f = { ...base, noticeTiming: "unknown" as const, noticeMinutesBeforeDeparture: notice };
      if (status === "entitled") check(f, /Cash compensation on top/, "entitled", "3.3.2");
      else check(f, /No extra cash compensation/, "not_entitled", "3.3.1");
      assert.ok(!items(f).some((i) => i.status === "uncertain" && /compensation/i.test(i.title)),
        `notice ${notice}min + unknown bucket must not stay uncertain`);
      assert.ok(!evidenceStrength(f).missing.some((m) => /informed you/.test(m)));
      assert.ok(!missingEvidence({ ...f, evidenceText: "sms", pnr: "ABC123" }).some((m) => /informed you/.test(m)));
    }
  });
  test("contact details: adequate entitled, missing blocked, unknown uncertain (3.3.3)", () => {
    check({ ...base, contactProvided: true }, /Cash compensation on top/, "entitled", "3.3.2");
    const blocked = { ...base, contactProvided: false };
    check(blocked, /Compensation blocked/, "not_entitled", "3.3.3", "still get a refund or alternate");
    check(blocked, /Full refund, if/, "entitled", "3.3.1");
    check({ ...base, contactProvided: null }, /Cash compensation on top/, "uncertain", "3.3.2");
  });
  test("missed connection on same ticket triggers 3.3.2 even with 14d notice", () => {
    check({ ...base, noticeMinutesBeforeDeparture: 20160, missedConnectionSameTicket: true },
      /Cash compensation on top/, "entitled", "3.3.2");
    check({ ...base, noticeMinutesBeforeDeparture: 20160, missedConnectionSameTicket: false },
      /No extra cash compensation/, "not_entitled", "3.3.1");
  });
  test("block-time caps at 1h/2h boundaries, lower of cap and fare (3.3.2)", () => {
    const rows: Array<[number, string]> = [
      [59 / 60, "₹5,000"], [1, "₹5,000"], [61 / 60, "₹7,500"],
      [2, "₹7,500"], [121 / 60, "₹10,000"],
    ];
    for (const [block, amount] of rows)
      check({ ...base, blockTimeHours: block, fareInr: 99999 },
        /Cash compensation on top/, "entitled", "3.3.2", amount);
    check({ ...base, blockTimeHours: 3, fareInr: 1234 },
      /Cash compensation on top/, "entitled", "3.3.2", "₹1,234");
  });
  test("alternate within 1h does NOT erase cancellation compensation choice (no 3.2.2 exception in 3.3)", () => {
    const i = check({ ...base, alternateOffered: true, alternateDepartureAfterOriginalMinutes: 60, passengerAcceptsAlternate: false },
      /Cash compensation on top/, "entitled", "3.3.2", "if you take the refund");
    assert.ok(!/within one hour|within 1 hour/.test(i.detail));
  });
  test("refund-only choice keeps compensation on top (3.3.2 + 3.7.1)", () => {
    check({ ...base, preferredOption: "refund" as const },
      /Cash compensation on top/, "entitled", "3.7.1", "signed agreement");
  });
});

describe("fog / extraordinary / unknown cause (para 1.5, 3.3.4, 3.4.4)", () => {
  test("fog cancellation: compensation uncertain (claimed, unproven), refund/alternate entitled, care uncertain", () => {
    const f = { ...base, reasonCategory: "fog_weather" as const, reasonText: "fog" };
    check(f, /Alternate flight, if/, "entitled", "3.3.1");
    check(f, /Full refund, if/, "entitled", "3.3.1");
    check(f, /Cash compensation/, "uncertain", "3.3.4", "clearly attributable");
    check(f, /Meals \/ hotel/, "uncertain", "3.4.4");
    check(f, /MoCA memo/, "uncertain", "MoCA");
  });
  test("unknown cause cancellation: compensation uncertain, never fog-assumed", () => {
    const f = { ...base, reasonCategory: "unknown" as const, reasonText: "" };
    check(f, /Cause not confirmed/, "uncertain", "3.3.4");
    check(f, /Full refund, if/, "entitled", "3.3.1");
  });
  test("operational cause late notice: compensation entitled", () => {
    check({ ...base, reasonCategory: "crew_operations" }, /Cash compensation on top/, "entitled", "3.3.2");
  });
  test("fog delay: meals/hotel uncertain, domestic >6h alternate/refund still entitled", () => {
    const f: Facts = { ...base, disruptionType: "delayed", reasonCategory: "fog_weather",
      reasonText: "fog", delayHours: 7, departureTime: "21:00" };
    check(f, /Free meals/, "uncertain", "3.4.1");
    check(f, /Alternate flight within 6 hours/, "entitled", "3.4.2");
    check(f, /Hotel accommodation/, "uncertain", "3.4.3");
    check(f, /No fixed cash/, "not_entitled", "1.5");
  });
});

describe("delay facilities boundaries (para 3.4.1-3.4.3, 3.8.1)", () => {
  const delayed: Facts = { ...base, disruptionType: "delayed", delayHours: 2 };
  // block 2.5h -> 2h; block >2.5-5h -> 3h; block >5h -> 4h. "or more".
  const mealRows: Array<[number, number, string]> = [
    [2.5, 119, "not_entitled"], [2.5, 120, "entitled"], [2.5, 121, "entitled"],
    [151 / 60, 179, "not_entitled"], [151 / 60, 180, "entitled"],
    [5, 179, "not_entitled"], [5, 180, "entitled"],
    [301 / 60, 239, "not_entitled"], [301 / 60, 240, "entitled"],
  ];
  for (const [block, delayMin, status] of mealRows)
    test(`meals block ${block.toFixed(2)}h delay ${delayMin}min -> ${status}`, () => {
      const f = { ...delayed, blockTimeHours: block, delayHours: mins(delayMin) };
      if (status === "entitled") check(f, /Free meals/, "entitled", "3.4.1");
      else check(f, /Meals not yet due/, "not_entitled", "3.4.1");
    });
  test("check-in: true entitled, false not entitled, null uncertain (3.4.1 prerequisite)", () => {
    check({ ...delayed, checkedIn: true }, /Free meals/, "entitled", "3.4.1");
    check({ ...delayed, checkedIn: false }, /Free meals/, "not_entitled", "3.4.1", "checked in on time");
    check({ ...delayed, checkedIn: null }, /Free meals/, "uncertain", "3.4.1", "confirm check-in");
  });
  test("domestic >6h strict boundary 359/360/361 (3.4.2)", () => {
    for (const [m, status] of [[359, "ask"], [360, "ask"], [361, "entitled"]] as const) {
      const f = { ...delayed, delayHours: mins(m) };
      if (status === "entitled") check(f, /Alternate flight within 6 hours/, "entitled", "3.4.2");
      else check(f, /Past 6 hours/, "ask", "3.4.2");
    }
  });
  test("international >6h: no 3.4.2 choice; unknown sector: uncertain, never assumed domestic", () => {
    check({ ...delayed, delayHours: 7, sectorType: "international" },
      /No para 3.4.2/, "not_entitled", "3.4.2", "domestic flights only");
    check({ ...delayed, delayHours: 7, sectorType: null },
      /Alternate flight within 6 hours/, "uncertain", "3.4.2", "Confirm this is a domestic sector");
  });
  test("hotel >24h strict boundary 1439/1440/1441, any sector (3.4.3)", () => {
    for (const [m, entitled] of [[1439, false], [1440, false], [1441, true]] as const) {
      const f = { ...delayed, delayHours: mins(m), sectorType: "international" as const };
      if (entitled) check(f, /Hotel accommodation/, "entitled", "3.4.3");
      else check(f, /Hotel on overnight/, "ask", "3.4.3");
    }
  });
  test("hotel night window: >6h and departure 20:00-03:00 boundaries", () => {
    const rows: Array<[string, number, boolean]> = [
      ["19:59", 361, false], ["20:00", 361, true], ["02:59", 361, true],
      ["03:00", 361, false], ["21:00", 360, false], ["21:00", 361, true],
    ];
    for (const [dep, m, entitled] of rows) {
      const f = { ...delayed, departureTime: dep, delayHours: mins(m) };
      if (entitled) check(f, /Hotel accommodation/, "entitled", "3.4.3");
      else check(f, /Hotel on overnight/, "ask", "3.4.3");
    }
  });
});

describe("denied boarding boundaries (para 2.6, 2.7, 3.2.1-3.2.3)", () => {
  const db: Facts = { ...base, disruptionType: "denied_boarding",
    reasonCategory: "overbooking", reasonText: "overbooked", fareInr: 3000,
    volunteer: false, confirmedTicket: true, reportedOnTime: true,
    alternateOffered: true, passengerAcceptsAlternate: true };
  const rows: Array<[number, string, string]> = [
    [59, "not_entitled", "within one hour"], [60, "not_entitled", "within one hour"],
    [61, "entitled", "₹6,000"], [1439, "entitled", "₹6,000"],
    [1440, "entitled", "₹6,000"], [1441, "entitled", "₹12,000"],
  ];
  for (const [alt, status, detail] of rows)
    test(`alternate +${alt}min -> ${status} ${detail}`, () => {
      check({ ...db, alternateDepartureAfterOriginalMinutes: alt },
        /Compensation|No denied-boarding/, status, "3.2.2", detail);
    });
  test("caps: 200% capped ₹10,000, 400% capped ₹20,000", () => {
    check({ ...db, fareInr: 99999, alternateDepartureAfterOriginalMinutes: 61 },
      /Compensation: 200%/, "entitled", "3.2.2(a)", "₹10,000");
    check({ ...db, fareInr: 99999, alternateDepartureAfterOriginalMinutes: 1441 },
      /Compensation: 400%/, "entitled", "3.2.2(b)", "₹20,000");
  });
  test("declines alternate / none offered: full refund + 400% (3.2.2c)", () => {
    check({ ...db, passengerAcceptsAlternate: false, alternateDepartureAfterOriginalMinutes: 61 },
      /full refund plus 400%/, "entitled", "3.2.2(c)", "₹12,000");
    check({ ...db, alternateOffered: false, passengerAcceptsAlternate: null },
      /full refund plus 400%/, "entitled", "3.2.2(c)");
  });
  test("volunteer: agreed benefits only, no fixed compensation (2.7/3.2.1)", () => {
    check({ ...db, volunteer: true, alternateDepartureAfterOriginalMinutes: 1441 },
      /Volunteer:/, "not_entitled", "3.2.1", "against their will");
  });
  test("no confirmed ticket or late reporting: not denied boarding (2.6)", () => {
    check({ ...db, confirmedTicket: false }, /Not denied boarding/, "not_entitled", "2.6");
    check({ ...db, reportedOnTime: false }, /Not denied boarding/, "not_entitled", "2.6");
  });
  test("volunteers-first item always cited (3.2.1)", () => {
    check(db, /Volunteers must be asked first/, "entitled", "3.2.1");
  });
  test("zero exact denied facts: compensation uncertain, bands explanation only, zero entitled compensation", () => {
    const zero: Facts = { ...base, disruptionType: "denied_boarding",
      reasonCategory: "overbooking", reasonText: "overbooked", fareInr: 3000 };
    const i = check(zero, /confirm eligibility facts first/, "uncertain", "2.6", "Still to confirm");
    for (const name of ["a confirmed ticket", "timely reporting", "involuntary denial", "For explanation only", "200%", "400%"])
      assert.ok(i.detail.includes(name), `detail names ${name}`);
    assert.ok(!items(zero).some((x) => x.status === "entitled" && /compensation/i.test(x.title)),
      "zero exact facts: no entitled compensation item");
  });
  test("partial denied facts: no firm compensation until confirmed+timely+involuntary established", () => {
    const partial: Facts = { ...base, disruptionType: "denied_boarding",
      reasonCategory: "overbooking", reasonText: "overbooked", fareInr: 3000 };
    const combos: Array<[string, Partial<Facts>]> = [
      ["alternateOffered:false alone", { alternateOffered: false }],
      ["passengerAcceptsAlternate:false alone", { passengerAcceptsAlternate: false }],
      ["alternate +60 alone", { alternateDepartureAfterOriginalMinutes: 60 }],
      ["alternate +61 alone", { alternateDepartureAfterOriginalMinutes: 61 }],
      ["alternate +1441 alone", { alternateDepartureAfterOriginalMinutes: 1441 }],
      ["confirmed+reported, volunteer missing", { confirmedTicket: true, reportedOnTime: true, alternateDepartureAfterOriginalMinutes: 61 }],
      ["confirmed+involuntary, reported missing", { confirmedTicket: true, volunteer: false, alternateOffered: false }],
      ["reported+involuntary, confirmed missing", { reportedOnTime: true, volunteer: false, passengerAcceptsAlternate: false }],
      ["confirmed only + no alternate", { confirmedTicket: true, alternateOffered: false }],
    ];
    for (const [label, extra] of combos) {
      const f = { ...partial, ...extra };
      check(f, /confirm eligibility facts first/, "uncertain", "2.6", "Still to confirm");
      assert.ok(!items(f).some((i) => i.status === "entitled" && /compensation/i.test(i.title)),
        `${label}: no entitled compensation item`);
    }
  });
  test("final-arrival alone is not entitled under 3.2.3; explicit false eligibility is not entitled", () => {
    const partial: Facts = { ...base, disruptionType: "denied_boarding",
      reasonCategory: "overbooking", reasonText: "overbooked", fareInr: 3000 };
    for (const m of [180, 181]) {
      const f = { ...partial, finalArrivalDelayMinutes: m };
      check(f, /Missed connection/, "uncertain", "3.2.3", "Confirm those eligibility facts");
      assert.ok(!items(f).some((i) => i.status === "entitled" && /compensation/i.test(i.title)));
    }
    check({ ...partial, finalArrivalDelayMinutes: 179 }, /Missed connection/, "not_entitled", "3.2.3");
    for (const extra of [{ volunteer: true }, { confirmedTicket: false }, { reportedOnTime: false }] as Array<Partial<Facts>>) {
      const f = { ...partial, ...extra, alternateOffered: false, finalArrivalDelayMinutes: 180 };
      assert.ok(!items(f).some((i) => i.status === "entitled" && /compensation/i.test(i.title)));
      check(f, /Missed connection/, "not_entitled", "3.2.3");
    }
    check({ ...partial, volunteer: true }, /Volunteer:/, "not_entitled", "3.2.1");
    check({ ...partial, confirmedTicket: false }, /Not denied boarding/, "not_entitled", "2.6");
    check({ ...partial, reportedOnTime: false }, /Not denied boarding/, "not_entitled", "2.6");
  });
  test("connecting arrival 179/180/181min late (3.2.3, at least 3h)", () => {
    for (const [m, status] of [[179, "not_entitled"], [180, "entitled"], [181, "entitled"]] as const)
      check({ ...db, alternateDepartureAfterOriginalMinutes: 61, finalArrivalDelayMinutes: m },
        /Missed connection/, status, "3.2.3");
  });
});

describe("downgrading bands (para 3.5.1)", () => {
  const dg: Facts = { ...base, downgraded: true, ticketCostInr: 10000 };
  test("domestic 75% exact", () => {
    check(dg, /Involuntary downgrade/, "entitled", "3.5.1", "₹7,500");
  });
  const rows: Array<[number, string]> = [
    [1499, "₹3,000"], [1500, "₹3,000"], [1501, "₹5,000"],
    [3499, "₹5,000"], [3500, "₹5,000"], [3501, "₹7,500"],
  ];
  for (const [km, amount] of rows)
    test(`international ${km}km -> ${amount}`, () => {
      check({ ...dg, sectorType: "international", downgradeDistanceKm: km },
        /Involuntary downgrade/, "entitled", "3.5.1", amount);
    });
  test("international without distance: bands explained, no invented amount", () => {
    const i = check({ ...dg, sectorType: "international", downgradeDistanceKm: null },
      /Involuntary downgrade/, "entitled", "3.5.1", "30%");
    assert.ok(!/₹7,500 on a/.test(i.detail));
  });
});
