import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { cleanOcrText, validateScreenshotFile, OCR_MAX_BYTES } from "../client/src/ocr.js";
import { Actions } from "../server/src/actions.js";
import { createFogRescueServer } from "../server/src/index.js";
import { claimLetter, decide, missingEvidence, type Facts } from "../server/src/rules.js";
import { createActionContext, createDatabase, dispatchAction } from "../server/src/runtime.js";

const base: Facts = {
  airline: "IndiGo", flightNumber: "6E-2134", origin: "DEL", destination: "HYD",
  flightDate: "2026-12-18", departureTime: "06:15", disruptionType: "cancelled",
  reasonCategory: "fog_weather", reasonText: "low visibility / fog", noticeTiming: "under_24h",
  blockTimeHours: 2, delayHours: null, checkedIn: true, contactProvided: true,
  bookingChannel: "airline_direct", paymentMethod: "credit_card", fareInr: 6000,
  downgraded: null, ticketCostInr: null,
};

test("Hindi verdict mirrors fog verdict: alternate/refund, no fog cash, disclaimer", () => {
  const v = decide(base);
  assert.match(v.hindi.headline, /कोहरे/);
  assert.ok(v.hindi.lines.some((l) => /दूसरी.*उड़ान/.test(l) && /3\.3\.1/.test(l)));
  assert.ok(v.hindi.lines.some((l) => /नकद मुआवज़ा नहीं/.test(l)));
  assert.ok(v.hindi.lines.some((l) => /7 दिनों/.test(l)));
  assert.match(v.hindi.disclaimer, /अस्वीकरण/);
  assert.ok(!v.items.some((i) => i.status === "entitled" && /Cash compensation on top/.test(i.title)));
});

test("Hindi claim letter cites clauses, keeps PNR only in letter, no fog cash claim", () => {
  const letter = claimLetter(base, decide(base), {
    passengerName: "Asha Rao", pnr: "X7K2PQ", contactEmail: "a@example.in",
    evidenceText: "cancelled due to fog", language: "hi",
  });
  assert.match(letter, /^विषय:/);
  assert.match(letter, /प्रिय IndiGo/);
  assert.match(letter, /PNR X7K2PQ/);
  assert.match(letter, /para 1\.5 \/ 3\.3\.4/);
  assert.match(letter, /Asha Rao/);
});

test("downgrade: 75% domestic of ticket cost incl taxes, human review, missing cost flagged", () => {
  const v = decide({ ...base, downgraded: true, ticketCostInr: 20000, sectorType: "domestic" });
  const item = v.items.find((i) => /downgrade/i.test(i.title));
  assert.equal(item?.status, "entitled");
  assert.match(item!.clause, /3\.5\.1/);
  assert.match(item!.detail, /₹15,000/);
  assert.match(item!.detail, /75% of your ticket cost/);
  assert.match(v.humanReview ?? "", /Downgrade reimbursement/);
  assert.ok(v.hindi.lines.some((l) => /75%/.test(l) && /₹15,000/.test(l)));
  assert.ok(missingEvidence({ ...base, downgraded: true, ticketCostInr: null, evidenceText: "x", pnr: "X7K2PQ" })
    .some((m) => /ticket cost including taxes/i.test(m)));
  assert.ok(!decide({ ...base, downgraded: false }).items.some((i) => /downgrade/i.test(i.title)));
  assert.ok(!decide(base).items.some((i) => /downgrade/i.test(i.title)));
});

test("OCR validation: type/size limits and text cleaning", () => {
  assert.equal(validateScreenshotFile({ type: "image/png", size: 1024 }), null);
  assert.equal(validateScreenshotFile({ type: "image/jpeg", size: OCR_MAX_BYTES }), null);
  assert.match(validateScreenshotFile({ type: "application/pdf", size: 1024 }) ?? "", /PNG, JPG or WebP/);
  assert.match(validateScreenshotFile({ type: "image/png", size: OCR_MAX_BYTES + 1 }) ?? "", /8 MB/);
  assert.match(validateScreenshotFile({ type: "image/png", size: 0 }) ?? "", /empty/);
  assert.equal(cleanOcrText("  Flight   6E-2134\r\n\r\n\r\ncancelled  "), "Flight 6E-2134\n\ncancelled");
  assert.equal(cleanOcrText("x".repeat(4000)).length, 3000);
});

test("checkRights returns Hindi letter; downgrade case persists through migration 0009", async () => {
  const dir = mkdtempSync(join(process.env.TMPDIR || "/tmp", "fr-hindi-"));
  const db = createDatabase(join(dir, "t.db"));
  try {
    const guest = createActionContext(db);
    const checked = (await dispatchAction(Actions, guest, "checkRights", {
      ...base, downgraded: true, ticketCostInr: 20000, evidenceText: "fog", pnr: "X7K2PQ",
    })) as any;
    assert.match(checked.hindiLetter, /^विषय:/);
    assert.match(checked.verdict.hindi.headline, /कोहरे/);
    const admin = createActionContext(db, { isAdmin: true, ownerId: "owner" });
    const created = (await dispatchAction(Actions, admin, "createCase", {
      ...base, downgraded: true, ticketCostInr: 20000, evidenceText: "fog",
      pnr: "", passengerName: "Asha", contactEmail: "",
    })) as any;
    const detail = (await dispatchAction(Actions, admin, "getCase", { id: created.id, accessToken: created.accessToken })) as any;
    assert.equal(detail.facts.downgraded, true);
    assert.equal(detail.facts.ticketCostInr, 20000);
    assert.match(detail.claimLetterHindi, /75%/);
    assert.match(detail.verdict.hindi.headline, /कोहरे/);
    const report = (await dispatchAction(Actions, guest, "shareReport", { ...base, language: "hi" })) as any;
    assert.match(report.report, /मेरे DGCA/);
    assert.ok(!report.report.includes("X7K2PQ"));
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("CSP allows only jsDelivr for OCR engine/lang, keeps frame deny", async () => {
  const dir = mkdtempSync(join(process.env.TMPDIR || "/tmp", "fr-csp-"));
  const db = createDatabase(join(dir, "t.db"));
  const server = createFogRescueServer(db);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  try {
    const res = await fetch(`http://127.0.0.1:${(server.address() as any).port}/healthz`);
    const csp = res.headers.get("content-security-policy") ?? "";
    assert.match(csp, /worker-src 'self' blob: https:\/\/cdn\.jsdelivr\.net/);
    assert.match(csp, /connect-src 'self' https:\/\/cdn\.jsdelivr\.net/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.ok(!csp.includes("*"));
  } finally {
    await new Promise<void>((res, rej) => server.close((e) => (e ? rej(e) : res())));
    rmSync(dir, { recursive: true, force: true });
  }
});
