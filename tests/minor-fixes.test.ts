import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { outcomeSplitSummary } from "../client/src/App.tsx";
import { Actions } from "../server/src/actions.js";
import { copilotSteps } from "../server/src/master.ts";
import { createActionContext, createDatabase, dispatchAction } from "../server/src/runtime.js";

process.env.FOGRESCUE_PNR_KEY = Buffer.alloc(32, 9).toString("base64");

test("outcome split: alternate-or-refund is one either/or choice, not two owed counts", () => {
  const summary = outcomeSplitSummary([
    { title: "Alternate flight or full refund", status: "entitled" },
    { title: "Meals and refreshments", status: "ask" },
    { title: "Refund timeline", status: "ask" },
  ]);
  const refund = summary.find((x) => x.bucket === "refund")!;
  const rebook = summary.find((x) => x.bucket === "rebook")!;
  assert.equal(refund.eitherOr, 1); assert.equal(rebook.eitherOr, 1);
  assert.equal(refund.separate, 0, "refund timeline is not a second refund outcome");
  assert.equal(rebook.separate, 0);
  const app = readFileSync("client/src/App.tsx", "utf8");
  assert.match(app, /Either\/or — your choice/);
  assert.match(app, /setPnr\(p \|\| ""\)/, "new extraction clears a stale PNR");
  assert.match(app, /analysis below is stale/, "edited reply marks analysis stale");
  assert.match(app, /setAnalysis\(null\); \/\/ a manual stage change/);
});

test("next action: reply_received checks first; sent/waiting always has a step", () => {
  const now = new Date("2026-12-20T00:00:00Z");
  const steps = copilotSteps([
    { id: 1, title: "A", status: "reply_received", sentAt: now, updatedAt: now },
    { id: 2, title: "B", status: "waiting", sentAt: now, updatedAt: now },
    { id: 3, title: "C", status: "follow_up", sentAt: now, updatedAt: now },
  ], [], now);
  assert.match(steps.find((s) => s.caseId === 1)!.action, /Check the airline reply/);
  assert.match(steps.find((s) => s.caseId === 2)!.action, /Wait for the airline reply/);
  assert.match(steps.find((s) => s.caseId === 3)!.action, /Send the follow-up/);
});

test("reply check never moves stage backwards or reopens finished cases", async () => {
  const dir = mkdtempSync(join(process.cwd(), ".fogrescue-test-"));
  const db = createDatabase(join(dir, "t.db"));
  const ctx = createActionContext(db, { isAdmin: false, ownerId: null, user: { id: 1, email: "t@test.in", name: "T" } } as any);
  const facts = {
    airline: "IndiGo", flightNumber: "6E-2341", origin: "DEL", destination: "HYD",
    flightDate: "2026-12-16", departureTime: "06:15", disruptionType: "delayed",
    reasonCategory: "fog_weather", reasonText: "fog", noticeTiming: "unknown",
    blockTimeHours: 2, delayHours: 4, checkedIn: true, contactProvided: true,
    bookingChannel: "airline_direct", paymentMethod: "credit_card", fareInr: 4500,
    downgraded: null, ticketCostInr: null, preferredOption: "refund",
  };
  try {
    const created = (await dispatchAction(Actions, ctx, "createCase", {
      ...facts, evidenceText: "Delayed due fog.", pnr: "", passengerName: "T", contactEmail: "t@test.in",
    })) as any;
    const weakReply = "Dear passenger, refund will be processed as per policy in 30 days. No meals will be provided.";
    await dispatchAction(Actions, ctx, "updateCaseStatus", { id: created.id, status: "airsewa_ready", note: "", date: "2026-12-10" });
    await dispatchAction(Actions, ctx, "analyseReply", { id: created.id, replyText: weakReply });
    let detail = (await dispatchAction(Actions, ctx, "getCase", { id: created.id })) as any;
    assert.equal(detail.status, "airsewa_ready", "weak reply must not downgrade AirSewa-ready");
    await dispatchAction(Actions, ctx, "updateCaseStatus", { id: created.id, status: "closed", note: "", date: "" });
    await dispatchAction(Actions, ctx, "analyseReply", { id: created.id, replyText: weakReply });
    detail = (await dispatchAction(Actions, ctx, "getCase", { id: created.id })) as any;
    assert.equal(detail.status, "closed", "reply check must not reopen a closed case");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
