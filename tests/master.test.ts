// Master-round tests (13 Dec 2026): Turnstile fail-closed, structured-log
// PII scrubbing, document intelligence, dashboard/copilot/preferences,
// anonymised community analytics, migration rollback/idempotency,
// concurrency, and static accessibility guards. Browser-level checks
// live in e2e-browser/ (Playwright) — see docs/TESTING.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Actions } from "../server/src/actions.ts";
import { createActionContext, createDatabase, dispatchAction } from "../server/src/runtime.ts";
import { logEvent, scrubLogValue } from "../server/src/logger.ts";
import { requireTurnstile, turnstileSiteKey, turnstileStatus, verifyTurnstile } from "../server/src/turnstile.ts";
import { categoriseDocument, documentEvidenceScore, sniffDocumentType, validateDocument } from "../server/src/documents.ts";
import { communityAnalytics, copilotSteps, notificationAllowed, DEFAULT_PREFERENCES } from "../server/src/master.ts";

const FACTS = {
  airline: "IndiGo", flightNumber: "6E-2134", origin: "DEL", destination: "HYD",
  flightDate: "2026-12-18", departureTime: "06:15", disruptionType: "cancelled",
  reasonCategory: "fog_weather", reasonText: "fog", noticeTiming: "under_24h",
  blockTimeHours: 2.2, delayHours: null, checkedIn: null, contactProvided: true,
  bookingChannel: "airline_direct", paymentMethod: "credit_card", fareInr: 4500,
  downgraded: null, ticketCostInr: null, evidenceText: "", pnr: "",
  passengerName: "", contactEmail: "",
};
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 1)]);
const PDF = Buffer.from("%PDF-1.7\n%fake-but-magic-valid\n%%EOF");

function freshDb() {
  process.env.FOGRESCUE_PNR_KEY = Buffer.alloc(32, 7).toString("base64");
  const dir = mkdtempSync(join(tmpdir(), "fogrescue-master-"));
  const db = createDatabase(join(dir, "t.db"));
  const user = (id: number) => createActionContext(db, { isAdmin: false, ownerId: null, user: { id, email: `u${id}@test.in`, name: "U" } });
  return { dir, db, user, cleanup: () => { try { db.close(); } catch {} rmSync(dir, { recursive: true, force: true }); } };
}

// ---- Turnstile ---------------------------------------------------------------
test("turnstile: all-or-none env, partial config fails closed", async () => {
  assert.equal(turnstileStatus({}), "disabled");
  assert.equal(turnstileStatus({ FOGRESCUE_TURNSTILE_SITE_KEY: "site" }), "misconfigured");
  assert.equal(turnstileStatus({ FOGRESCUE_TURNSTILE_SECRET_KEY: "secret" }), "misconfigured");
  const both = { FOGRESCUE_TURNSTILE_SITE_KEY: "site", FOGRESCUE_TURNSTILE_SECRET_KEY: "secret" };
  assert.equal(turnstileStatus(both), "enabled");
  assert.equal(turnstileSiteKey(both), "site");
  assert.equal(turnstileSiteKey({ FOGRESCUE_TURNSTILE_SITE_KEY: "site" }), null, "site key hidden when misconfigured");
  await assert.rejects(() => verifyTurnstile("x".repeat(20), { env: { FOGRESCUE_TURNSTILE_SITE_KEY: "site" } }), /not set up correctly/);
  assert.equal(await verifyTurnstile(undefined, { env: {} }), true, "disabled = arithmetic gate applies");
  assert.equal(await verifyTurnstile(undefined, { env: both }), false, "enabled + no token = refused");
  assert.equal(await verifyTurnstile("short", { env: both }), false);
});

test("turnstile: siteverify success only; rejection/transport failure fail closed", async () => {
  const env = { FOGRESCUE_TURNSTILE_SITE_KEY: "site", FOGRESCUE_TURNSTILE_SECRET_KEY: "s3cret" };
  let seenBody = "";
  const okFetch = async (_url: string, init: any) => {
    seenBody = init.body;
    return { ok: true, status: 200, json: async () => ({ success: true }) };
  };
  assert.equal(await verifyTurnstile("t".repeat(30), { env, fetchFn: okFetch as any }), true);
  assert.match(seenBody, /secret=s3cret/);
  const noFetch = async () => ({ ok: true, status: 200, json: async () => ({ success: false, "error-codes": ["timeout-or-duplicate"] }) });
  assert.equal(await verifyTurnstile("t".repeat(30), { env, fetchFn: noFetch as any }), false);
  const downFetch = async () => { throw new Error("network down"); };
  assert.equal(await verifyTurnstile("t".repeat(30), { env, fetchFn: downFetch as any }), false, "transport failure never fails open");
  const http500 = async () => ({ ok: false, status: 500, json: async () => ({}) });
  assert.equal(await verifyTurnstile("t".repeat(30), { env, fetchFn: http500 as any }), false);
  await assert.rejects(() => requireTurnstile(undefined, { env }), /Human check needed/);
});

test("turnstile: AI action refused when misconfigured, allowed when disabled", async () => {
  const { db, cleanup } = freshDb();
  const prevSite = process.env.FOGRESCUE_TURNSTILE_SITE_KEY;
  const prevSecret = process.env.FOGRESCUE_TURNSTILE_SECRET_KEY;
  try {
    process.env.FOGRESCUE_TURNSTILE_SITE_KEY = "site-only";
    delete process.env.FOGRESCUE_TURNSTILE_SECRET_KEY;
    await assert.rejects(
      () => dispatchAction(Actions, createActionContext(db), "extractEvidence",
        { text: "IndiGo 6E-2134 Delhi to Hyderabad cancelled due to fog on 18 Dec 2026." }),
      /not set up correctly/,
    );
    delete process.env.FOGRESCUE_TURNSTILE_SITE_KEY;
    const r: any = await dispatchAction(Actions, createActionContext(db), "extractEvidence",
      { text: "IndiGo 6E-2134 Delhi to Hyderabad cancelled due to fog on 18 Dec 2026." });
    assert.equal(r.airline, "IndiGo");
    const cfg: any = await dispatchAction(Actions, createActionContext(db), "getPublicConfig", {});
    assert.equal(cfg.turnstileSiteKey, null);
  } finally {
    if (prevSite === undefined) delete process.env.FOGRESCUE_TURNSTILE_SITE_KEY; else process.env.FOGRESCUE_TURNSTILE_SITE_KEY = prevSite;
    if (prevSecret === undefined) delete process.env.FOGRESCUE_TURNSTILE_SECRET_KEY; else process.env.FOGRESCUE_TURNSTILE_SECRET_KEY = prevSecret;
    cleanup();
  }
});

// ---- Structured logs -----------------------------------------------------------
test("logger: JSON lines, sensitive keys redacted, PII masked in strings", () => {
  const lines: string[] = [];
  logEvent("info", "http_request", {
    method: "POST", path: "/actions", action: "createCase", status: 200, ms: 12,
    email: "passenger@example.in", password: "hunter2", pnr: "ABC123",
    note: "Call +91 98765 43210 or mail passenger@example.in, PNR ABC123",
    nested: { token: "tok-123", count: 3 },
  }, (l) => lines.push(l));
  assert.equal(lines.length, 1);
  const parsed = JSON.parse(lines[0]!);
  assert.equal(parsed.level, "info");
  assert.equal(parsed.event, "http_request");
  assert.equal(parsed.action, "createCase");
  assert.equal(parsed.email, "[redacted]");
  assert.equal(parsed.password, "[redacted]");
  assert.equal(parsed.pnr, "[redacted]");
  assert.equal(parsed.nested.token, "[redacted]");
  assert.equal(parsed.nested.count, 3);
  assert.ok(!lines[0]!.includes("passenger@example.in"));
  assert.ok(!lines[0]!.includes("98765"));
  assert.ok(!lines[0]!.includes("ABC123"));
  const err = scrubLogValue(new Error("failed for passenger@example.in")) as any;
  assert.ok(!JSON.stringify(err).includes("passenger@example.in"));
});

// ---- Documents -----------------------------------------------------------------
test("documents: magic-byte type check beats file name; size and encoding validated", () => {
  assert.equal(sniffDocumentType(PNG), "image/png");
  assert.equal(sniffDocumentType(PDF), "application/pdf");
  assert.equal(sniffDocumentType(Buffer.from("plain evidence text\n")), "text/plain");
  assert.equal(sniffDocumentType(Buffer.from([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00])), null, "EXE rejected");
  const v = validateDocument({ fileName: "ticket.pdf", contentBase64: PNG.toString("base64"), extractedText: "E-ticket PNR ABC123 for passenger@example.in" });
  assert.equal(v.mimeType, "image/png", "real type wins over .pdf name");
  assert.equal(v.category, "ticket");
  assert.ok(!v.storedText.includes("passenger@example.in"));
  assert.ok(!v.storedText.includes("ABC123"));
  assert.throws(() => validateDocument({ fileName: "x.exe", contentBase64: Buffer.from([0x4d, 0x5a, 0x90, 0x00]).toString("base64") }), /not supported/);
  assert.throws(() => validateDocument({ fileName: "x.png", contentBase64: "!!!not-base64!!!" }), /could not be read/);
  assert.throws(() => validateDocument({ fileName: "../etc/passwd", contentBase64: PNG.toString("base64") }) && validateDocument({ fileName: "a".repeat(200), contentBase64: PNG.toString("base64") }), /normal file name/);
  const traversal = validateDocument({ fileName: "../../ticket.png", contentBase64: PNG.toString("base64") });
  assert.equal(traversal.safeFileName, "ticket.png", "path components stripped");
});

test("documents: categorisation + evidence score are deterministic and explainable", () => {
  assert.equal(categoriseDocument("sms.png", "Your flight has been cancelled due to fog"), "cancellation_notice");
  assert.equal(categoriseDocument("pass.jpg", "Boarding pass Gate 12 Seat 14A"), "boarding_pass");
  assert.equal(categoriseDocument("bank.png", "Refund amount credited, UTR 123"), "refund_proof");
  assert.equal(categoriseDocument("random.png", "hello world"), "other");
  const score = documentEvidenceScore(["ticket", "cancellation_notice", "boarding_pass"]);
  assert.equal(score.score, 70);
  assert.equal(score.level, "strong");
  assert.deepEqual(documentEvidenceScore([]).missing.length, 3);
});

test("documents: attach/list/delete with ownership, duplicate refusal, no stored bytes or URL", async () => {
  const { db, user, cleanup } = freshDb();
  try {
    const u1 = user(1); const u2 = user(2);
    const created: any = await dispatchAction(Actions, u1, "createCase", { ...FACTS, pnr: "ABC123" });
    const add = (ctx: any, name: string, buf: Buffer, text = "") =>
      dispatchAction(Actions, ctx, "addDocument", { id: created.id, accessToken: "", fileName: name, contentBase64: buf.toString("base64"), extractedText: text });
    const r1: any = await add(u1, "cancel-sms.png", PNG, "Flight cancelled due to fog. PNR ABC123");
    assert.equal(r1.document.category, "cancellation_notice");
    assert.ok(!JSON.stringify(r1).includes("ABC123"), "PNR never echoed");
    assert.ok(!("url" in r1.document) && !("path" in r1.document), "no public URL / file path");
    await assert.rejects(() => add(u1, "again.png", PNG, "Flight cancelled"), /duplicate/);
    await assert.rejects(() => add(u2, "theirs.png", PDF), /no longer exists/, "other user cannot attach");
    const list: any = await dispatchAction(Actions, u1, "listDocuments", { id: created.id, accessToken: "" });
    assert.equal(list.documents.length, 1);
    assert.ok(!list.documents[0].extractedText.includes("ABC123"));
    assert.ok(list.timeline.some((t: any) => t.kind === "document"));
    assert.equal(list.evidence.score, 30);
    // Raw row: metadata only, no byte column exists.
    const cols = (db.sqlite.prepare("PRAGMA table_info(case_documents)").all() as any[]).map((c) => c.name);
    assert.ok(!cols.some((c: string) => /blob|bytes_content|path|url/i.test(c)), `unexpected columns: ${cols}`);
    await assert.rejects(
      () => dispatchAction(Actions, u2, "deleteDocument", { id: created.id, accessToken: "", documentId: r1.document.id }),
      /no longer exists/,
    );
    const del: any = await dispatchAction(Actions, u1, "deleteDocument", { id: created.id, accessToken: "", documentId: r1.document.id });
    assert.equal(del.ok, true);
    const after: any = await dispatchAction(Actions, u1, "listDocuments", { id: created.id, accessToken: "" });
    assert.equal(after.documents.length, 0);
  } finally { cleanup(); }
});

test("documents: concurrent duplicate uploads — exactly one wins", async () => {
  const { user, cleanup } = freshDb();
  try {
    const u1 = user(1);
    const created: any = await dispatchAction(Actions, u1, "createCase", FACTS);
    const attempt = () => dispatchAction(Actions, u1, "addDocument", {
      id: created.id, accessToken: "", fileName: "ticket.pdf",
      contentBase64: PDF.toString("base64"), extractedText: "E-ticket itinerary",
    }).then(() => "ok").catch((e: Error) => e.message);
    const results = await Promise.all([attempt(), attempt(), attempt(), attempt(), attempt()]);
    assert.equal(results.filter((r) => r === "ok").length, 1, JSON.stringify(results));
    assert.ok(results.filter((r) => /duplicate/.test(r)).length >= 4);
  } finally { cleanup(); }
});

// ---- Dashboard / copilot / preferences -----------------------------------------
test("copilot: deterministic next steps by status and overdue reminders", () => {
  const now = new Date("2026-12-20T00:00:00Z");
  const steps = copilotSteps([
    { id: 1, title: "A", status: "claim_ready", sentAt: null, updatedAt: now },
    { id: 2, title: "B", status: "waiting", sentAt: now, updatedAt: now },
    { id: 3, title: "C", status: "resolved", sentAt: now, updatedAt: now },
    { id: 4, title: "D", status: "follow_up", sentAt: now, updatedAt: now },
  ], [
    { caseId: 2, kind: "escalate", dueAt: "2026-12-19T00:00:00Z", overdue: true, message: "30 days passed" },
  ], now);
  assert.equal(steps.length, 3, "resolved case produces no step");
  assert.equal(steps[0]!.caseId, 2);
  assert.equal(steps[0]!.urgency, "now");
  assert.match(steps[0]!.action, /AirSewa/);
  assert.match(steps.find((s) => s.caseId === 1)!.action, /send your claim letter/);
  assert.equal(notificationAllowed("refund_due", { ...DEFAULT_PREFERENCES, deadlineReminders: false }), false);
  assert.equal(notificationAllowed("case_created", { ...DEFAULT_PREFERENCES, caseUpdates: false }), false);
});

test("dashboard + preferences: prefs persist, gate notifications and copilot", async () => {
  const { db, user, cleanup } = freshDb();
  try {
    const u1 = user(1);
    const guestPrefs: any = await dispatchAction(Actions, createActionContext(db), "getPreferences", {});
    assert.equal(guestPrefs.signedIn, false);
    assert.equal(guestPrefs.preferences.deadlineReminders, true);
    await assert.rejects(
      () => dispatchAction(Actions, createActionContext(db), "updatePreferences",
        { language: "en", deadlineReminders: true, caseUpdates: true, weatherAlerts: false, copilotEnabled: true }),
      /log in/,
    );
    // Turn case updates off BEFORE creating a case: no case_saved notification.
    await dispatchAction(Actions, u1, "updatePreferences",
      { language: "hi", deadlineReminders: false, caseUpdates: false, weatherAlerts: true, copilotEnabled: false });
    const created: any = await dispatchAction(Actions, u1, "createCase", FACTS);
    const notifs: any = await dispatchAction(Actions, u1, "listNotifications", {});
    assert.equal(notifs.notifications.length, 0, "caseUpdates off suppresses case_saved");
    const dash: any = await dispatchAction(Actions, u1, "getDashboard", { accessTokens: [] });
    assert.equal(dash.totalCases, 1);
    assert.equal(dash.openCases, 1);
    assert.equal(dash.copilot.length, 0, "copilot off = no steps");
    assert.equal(dash.preferences.language, "hi");
    // Re-enable copilot: claim_ready case yields a send-letter step.
    await dispatchAction(Actions, u1, "updatePreferences",
      { language: "en", deadlineReminders: true, caseUpdates: true, weatherAlerts: false, copilotEnabled: true });
    const dash2: any = await dispatchAction(Actions, u1, "getDashboard", { accessTokens: [] });
    assert.equal(dash2.copilot.length, 1);
    assert.match(dash2.copilot[0].action, /claim letter/);
    assert.equal(dash2.copilot[0].caseId, created.id);
    const prefs: any = await dispatchAction(Actions, u1, "getPreferences", {});
    assert.equal(prefs.preferences.copilotEnabled, true);
    // Isolation: another user sees an empty dashboard.
    const other: any = await dispatchAction(Actions, user(2), "getDashboard", { accessTokens: [] });
    assert.equal(other.totalCases, 0);
  } finally { cleanup(); }
});

// ---- Community analytics ---------------------------------------------------------
test("community: aggregate-only, small cells suppressed, unverified labelled, no PII", async () => {
  const rows = Array.from({ length: 6 }, () => ({
    airline: "IndiGo", origin: "DEL", disruptionType: "cancelled",
    reasonCategory: "fog_weather", status: "claim_ready", month: "2026-12",
  })).concat([{
    airline: "TinyAir", origin: "IXJ", disruptionType: "delayed",
    reasonCategory: "technical", status: "draft", month: "2026-12",
  }]);
  const agg = communityAnalytics(rows);
  assert.equal(agg.verified, false);
  assert.match(agg.disclaimer, /unverified/);
  assert.equal(agg.totalCases, 7);
  assert.deepEqual(agg.byAirline, [{ label: "IndiGo", count: 6 }], "cell of 1 suppressed");
  assert.ok(!JSON.stringify(agg).match(/pnr|email|passengerName|caseId/i));
  assert.equal(communityAnalytics(rows.slice(0, 3)).totalCases, null, "total suppressed below threshold");

  const { user, cleanup } = freshDb();
  try {
    const u1 = user(1);
    for (let i = 0; i < 5; i++) await dispatchAction(Actions, u1, "createCase", { ...FACTS, pnr: "" });
    const viaUser: any = await dispatchAction(Actions, u1, "communityAnalytics", {});
    assert.equal(viaUser.totalCases, 5);
    assert.equal(viaUser.verified, false);
    assert.ok(!JSON.stringify(viaUser).includes("@test.in"));
  } finally { cleanup(); }
});

// ---- Migrations: rollback, idempotency, upgrade ----------------------------------
test("migrations: failing migration rolls back fully; ledger not advanced", () => {
  const dir = mkdtempSync(join(tmpdir(), "fogrescue-mig-"));
  const migDir = join(dir, "migrations");
  mkdirSync(migDir);
  writeFileSync(join(migDir, "0001_ok.sql"), "CREATE TABLE t1 (id INTEGER);");
  writeFileSync(join(migDir, "0002_bad.sql"),
    "CREATE TABLE t2 (id INTEGER);\n--> statement-breakpoint\nINSERT INTO nonexistent_table VALUES (1);");
  const prev = process.env.FOGRESCUE_MIGRATIONS_DIR;
  process.env.FOGRESCUE_MIGRATIONS_DIR = migDir;
  try {
    assert.throws(() => createDatabase(join(dir, "t.db")), /nonexistent_table|no such table/);
    const raw = new DatabaseSync(join(dir, "t.db"));
    const tables = (raw.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as any[]).map((r) => r.name);
    assert.ok(tables.includes("t1"), "earlier migration kept");
    assert.ok(!tables.includes("t2"), "failed migration rolled back (no partial DDL)");
    const ledger = (raw.prepare("SELECT name FROM _fogrescue_migrations").all() as any[]).map((r) => r.name);
    assert.deepEqual(ledger, ["0001_ok.sql"]);
    raw.close();
    // Fix the migration and re-run: applies cleanly (forward recovery).
    writeFileSync(join(migDir, "0002_bad.sql"), "CREATE TABLE t2 (id INTEGER);");
    const db = createDatabase(join(dir, "t.db"));
    const names = (db.sqlite.prepare("SELECT name FROM _fogrescue_migrations ORDER BY name").all() as any[]).map((r) => r.name);
    assert.deepEqual(names, ["0001_ok.sql", "0002_bad.sql"]);
    db.close();
  } finally {
    if (prev === undefined) delete process.env.FOGRESCUE_MIGRATIONS_DIR; else process.env.FOGRESCUE_MIGRATIONS_DIR = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("migrations: re-opening an up-to-date DB is a no-op and preserves data (0012 upgrade)", async () => {
  const { dir, db, user, cleanup } = freshDb();
  try {
    const u1 = user(1);
    await dispatchAction(Actions, u1, "createCase", FACTS);
    const before = (db.sqlite.prepare("SELECT COUNT(*) AS n FROM _fogrescue_migrations").get() as any).n;
    assert.ok(before >= 12);
    db.close();
    const reopened = createDatabase(join(dir, "t.db"));
    const after = (reopened.sqlite.prepare("SELECT COUNT(*) AS n FROM _fogrescue_migrations").get() as any).n;
    assert.equal(after, before, "no migration re-applied");
    assert.equal((reopened.sqlite.prepare("SELECT COUNT(*) AS n FROM cases").get() as any).n, 1);
    const tables = (reopened.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as any[]).map((r) => r.name);
    assert.ok(tables.includes("case_documents") && tables.includes("user_preferences"));
    reopened.close();
  } finally { cleanup(); }
});

// ---- Concurrency -------------------------------------------------------------------
test("concurrency: parallel dashboard/community/notification reads stay consistent", async () => {
  const { user, cleanup } = freshDb();
  try {
    const u1 = user(1);
    await dispatchAction(Actions, u1, "createCase", FACTS);
    const results = await Promise.all(Array.from({ length: 30 }, (_, i) =>
      i % 3 === 0
        ? dispatchAction(Actions, u1, "getDashboard", { accessTokens: [] })
        : i % 3 === 1
          ? dispatchAction(Actions, u1, "listNotifications", {})
          : dispatchAction(Actions, u1, "communityAnalytics", {}),
    )) as any[];
    assert.equal(results.length, 30);
    const notifCounts = results.filter((r) => r.notifications).map((r) => r.notifications.length);
    assert.ok(notifCounts.every((n) => n === notifCounts[0]), "notification materialisation idempotent under concurrency");
  } finally { cleanup(); }
});

// ---- Accessibility (static guards; browser/axe in e2e-browser) ----------------------
test("accessibility: skip link, landmarks, labels, focus, reduced motion, lang", () => {
  const app = readFileSync(join(process.cwd(), "client/src/App.tsx"), "utf8");
  const dash = readFileSync(join(process.cwd(), "client/src/Dashboard.tsx"), "utf8");
  const css = readFileSync(join(process.cwd(), "client/src/theme.css"), "utf8");
  const html = readFileSync(join(process.cwd(), "client/index.html"), "utf8");
  assert.match(html, /<html lang="en">/);
  assert.match(html, /name="viewport"/);
  assert.match(app, /Skip to main content/);
  assert.match(app, /id="main-content"/);
  assert.match(app, /aria-label="FogRescue sections"/);
  assert.match(app, /aria-current=/);
  assert.match(dash, /aria-labelledby="copilot-heading"/);
  assert.match(dash, /<fieldset/);
  assert.match(dash, /<legend/);
  assert.match(dash, /aria-live="polite"/);
  assert.match(dash, /role="alert"/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /prefers-reduced-motion:reduce/);
  // No image without alt/aria-hidden in the new surfaces.
  assert.ok(!/<img(?![^>]*(alt=|aria-hidden))/.test(dash));
});
