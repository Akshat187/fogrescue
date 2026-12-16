// Remaining-checks round (16 Dec 2026): the five areas the final live
// retest could not verify — share-PDF contents, boarding-pass/screenshot
// scan, evidence-locker upload, email reminders, account export/delete —
// exercised end-to-end with fictional data only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Actions } from "../server/src/actions.ts";
import { createActionContext, createDatabase, dispatchAction } from "../server/src/runtime.ts";
import { registerUser } from "../server/src/auth.ts";
import { exportMyData, deleteMyAccount } from "../server/src/privacy.ts";
import { buildBrandedPdf } from "../client/src/pdf.ts";
import { parseBoardingPass, parsePanicText } from "../client/src/panic.ts";
import { cleanOcrText, validateScreenshotFile } from "../client/src/ocr.ts";

const FACTS = {
  airline: "IndiGo", flightNumber: "6E-1234", origin: "DEL", destination: "HYD",
  flightDate: "2026-12-16", departureTime: "06:15", disruptionType: "delayed",
  reasonCategory: "fog_weather", reasonText: "fog", noticeTiming: "under_24h",
  blockTimeHours: 2.2, delayHours: 7.5, checkedIn: true, contactProvided: true,
  bookingChannel: "airline_direct", paymentMethod: "credit_card", fareInr: 8500,
  downgraded: null, ticketCostInr: null, evidenceText: "", pnr: "ZQ8K4M",
  passengerName: "Test Passenger", contactEmail: "test@example.in",
};
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 2)]);

function fresh() {
  process.env.FOGRESCUE_PNR_KEY = Buffer.alloc(32, 7).toString("base64");
  const dir = mkdtempSync(join(tmpdir(), "fogrescue-remaining-"));
  const db = createDatabase(join(dir, "t.db"));
  const user = registerUser(db.sqlite, { name: "Test Passenger", email: "test@example.in", password: "password123" });
  const ctx = createActionContext(db, { isAdmin: false, ownerId: null, user: { id: user.id, email: user.email, name: user.name } });
  return { dir, db, user, ctx, cleanup: () => { try { db.close(); } catch {} rmSync(dir, { recursive: true, force: true }); } };
}

test("remaining: share PDF contents carry verdict, never PNR/name/email; Hindi marked, not blank", async () => {
  const { db, ctx, cleanup } = fresh();
  try {
    const r: any = await dispatchAction(Actions, ctx, "shareReport", { ...FACTS, language: "en" });
    assert.match(r.report, /6E-1234/);
    assert.doesNotMatch(r.report, /ZQ8K4M|Test Passenger|test@example\.in/);
    const pdf = new TextDecoder().decode(buildBrandedPdf("FogRescue rights report", r.report));
    assert.ok(pdf.startsWith("%PDF-1.4") && pdf.endsWith("%%EOF"));
    assert.match(pdf, /FogRescue/);
    assert.doesNotMatch(pdf, /ZQ8K4M|Test Passenger|test@example\.in/);
    // Non-ASCII must not silently vanish from a downloaded PDF.
    const hindi = new TextDecoder().decode(buildBrandedPdf("Letter", "प्रिय एयरलाइन, मेरी उड़ान रद्द हुई। José refund"));
    assert.match(hindi, /\[Hindi text - see FogRescue app\]/);
    assert.match(hindi, /Jose refund/);
    void db;
  } finally { cleanup(); }
});

test("remaining: boarding-pass scan + screenshot OCR text parse locally, PNR/name dropped", () => {
  const payload = "M1" + "PASSENGER/TEST".padEnd(20) + "E" + "ZQ8K4M ".padEnd(7)
    + "DEL" + "HYD" + "6E ".padEnd(3) + "1234 ".padEnd(5) + "350" + "Y014A";
  const p = parseBoardingPass(payload, "2026-12-16");
  assert.equal(p?.flightNumber, "6E-1234");
  assert.equal(p?.origin, "DEL"); assert.equal(p?.destination, "HYD");
  assert.doesNotMatch(JSON.stringify(p), /PASSENGER|ZQ8K4M/);
  // Screenshot gate + OCR cleanup, then the same on-device parser.
  assert.equal(validateScreenshotFile({ type: "image/png", size: 1024 }), null);
  assert.match(validateScreenshotFile({ type: "application/pdf", size: 1024 }) ?? "", /PNG, JPG or WebP/);
  assert.match(validateScreenshotFile({ type: "image/png", size: 9 * 1024 * 1024 }) ?? "", /8 MB/);
  const ocr = cleanOcrText("IndiGo 6E-1234 DEL to HYD 16 Dec 2026 delayed due to fog. PNR ZQ8K4M");
  const parsed = parsePanicText(ocr, "2026-12-16");
  assert.equal(parsed.flightNumber, "6E-1234");
  assert.equal(parsed.disruptionType, "delayed");
});

test("remaining: evidence upload, in-app reminders (no email), export, delete — fictional account", async () => {
  const { db, user, ctx, cleanup } = fresh();
  try {
    const created: any = await dispatchAction(Actions, ctx, "createCase", FACTS);
    const doc: any = await dispatchAction(Actions, ctx, "addDocument", {
      id: created.id, accessToken: "", fileName: "delay-sms.png",
      contentBase64: PNG.toString("base64"), extractedText: "Delayed due to fog. PNR ZQ8K4M phone 9876543210",
    });
    assert.ok(doc.document.id > 0);
    assert.doesNotMatch(JSON.stringify(doc), /ZQ8K4M|9876543210/);
    // Mark sent -> deadline reminders materialise in-app; nothing is emailed.
    await dispatchAction(Actions, ctx, "updateCaseStatus", { id: created.id, accessToken: "", status: "sent" });
    const reminders: any = await dispatchAction(Actions, ctx, "getReminders", { accessTokens: [] });
    assert.ok(reminders.reminders.length >= 1, "deadline reminders exist");
    const notes: any = await dispatchAction(Actions, ctx, "listNotifications", {});
    assert.ok(Array.isArray(notes.notifications));
    const actionsSrc = readFileSync(new URL("../server/src/actions.ts", import.meta.url), "utf8");
    assert.match(actionsSrc, /Nothing is emailed or pushed/);
    // Export: complete, PNR masked everywhere, documents included.
    const exported = exportMyData(db.sqlite, user);
    const json = JSON.stringify(exported);
    assert.doesNotMatch(json, /ZQ8K4M/);
    assert.equal(exported.cases.length, 1);
    assert.equal((exported.cases[0] as any).documents.length, 1);
    // Delete: wrong password refused, correct password removes everything.
    assert.throws(() => deleteMyAccount(db.sqlite, user, { password: "wrong", confirm: "DELETE" }), /Password is incorrect/);
    const res = deleteMyAccount(db.sqlite, user, { password: "password123", confirm: "DELETE" });
    assert.equal(res.deletedCases, 1);
    for (const t of ["users", "cases", "case_documents", "notifications"])
      assert.equal((db.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as any).n, 0, t);
  } finally { cleanup(); }
});
