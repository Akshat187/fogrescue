// Deadline-engine tests (Phase 2). Run with: npm test
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { addWorkingDays, caseReminders, purgeDateFor, refundDueDate } from "../server/src/deadlines.js";
// Minimal expect shim so the artifact deadlines tests run under node --test.
function expect(actual: any) {
  return {
    toBe: (e: any) => assert.equal(actual, e),
    toEqual: (e: any) => assert.deepEqual(actual, e),
    toBeNull: () => assert.equal(actual, null),
  };
}

const d = (s: string) => new Date(`${s}T00:00:00Z`);

describe("refundDueDate", () => {
  test("credit card: 7 calendar days", () => {
    expect(refundDueDate(d("2026-12-01"), "airline_direct", "credit_card")?.toISOString().slice(0, 10)).toBe("2026-12-08");
  });
  test("cash: same day (immediate at the selling office)", () => {
    expect(refundDueDate(d("2026-12-01"), "airline_direct", "cash")?.toISOString().slice(0, 10)).toBe("2026-12-01");
  });
  test("agent/portal: 14 working days, skipping weekends", () => {
    // 1 Dec 2026 is a Tuesday; 14 working days lands on Monday 21 Dec 2026.
    expect(refundDueDate(d("2026-12-01"), "agent_portal", "credit_card")?.toISOString().slice(0, 10)).toBe("2026-12-21");
  });
  test("unknown payment: no computable date", () => {
    expect(refundDueDate(d("2026-12-01"), "unknown", "unknown")).toBeNull();
  });
});

describe("addWorkingDays", () => {
  test("Friday + 1 working day = Monday", () => {
    // 4 Dec 2026 is a Friday.
    expect(addWorkingDays(d("2026-12-04"), 1).toISOString().slice(0, 10)).toBe("2026-12-07");
  });
});

describe("purgeDateFor", () => {
  test("resolved case purges 180 days after last update", () => {
    expect(purgeDateFor({ status: "resolved", updatedAt: d("2026-12-01") })?.toISOString().slice(0, 10)).toBe("2027-05-30");
  });
  test("open case never purges", () => {
    expect(purgeDateFor({ status: "waiting", updatedAt: d("2026-12-01") })).toBeNull();
  });
});

describe("caseReminders", () => {
  const base = { bookingChannel: "airline_direct", paymentMethod: "credit_card", updatedAt: d("2026-12-01") };
  test("fresh sent case: only the upcoming refund deadline", () => {
    const r = caseReminders({ ...base, status: "sent", sentAt: d("2026-12-01") }, d("2026-12-03"));
    expect(r.map((x) => x.kind)).toEqual(["refund_due"]);
    expect(r[0]?.overdue).toBe(false);
  });
  test("10 days without a reply: overdue refund + follow-up nudge", () => {
    const r = caseReminders({ ...base, status: "waiting", sentAt: d("2026-12-01") }, d("2026-12-11"));
    expect(r.map((x) => x.kind)).toEqual(["refund_due", "follow_up"]);
    expect(r[0]?.overdue).toBe(true);
  });
  test("35 days unresolved: escalation nudge appears", () => {
    const r = caseReminders({ ...base, status: "follow_up", sentAt: d("2026-12-01") }, d("2027-01-05"));
    expect(r.some((x) => x.kind === "escalate")).toBe(true);
  });
  test("resolved case near retention limit: auto-delete warning only", () => {
    const r = caseReminders({ ...base, status: "resolved", sentAt: d("2026-12-01"), updatedAt: d("2026-12-01") }, d("2027-05-20"));
    expect(r.map((x) => x.kind)).toEqual(["auto_delete"]);
  });
  test("draft case: no reminders", () => {
    expect(caseReminders({ ...base, status: "draft", sentAt: null }, d("2026-12-11"))).toEqual([]);
  });
});
