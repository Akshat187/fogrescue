// Code-level verification regressions (13 Dec 2026 assessment):
// backup plaintext cleanup on failure + restore, PNR in evidence/letters,
// login/reset/AI concurrent rate limits, fog compensation uncertainty,
// scheduler shutdown, privacy export scrubbing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Actions } from "../server/src/actions.ts";
import { createActionContext, createDatabase, dispatchAction } from "../server/src/runtime.ts";
import { createFogRescueServer } from "../server/src/index.ts";
import { runBackup, verifyBackup } from "../server/src/backup.ts";
import { startScheduler } from "../server/src/scheduler.ts";
import { decide } from "../server/src/rules.ts";
import { scrubPnr } from "../server/src/pii.ts";
import { allowAttempt } from "../server/src/ratelimit.ts";

const dir = () => mkdtempSync(join(tmpdir(), "fogrescue-codelevel-"));
const facts = {
  airline: "IndiGo", flightNumber: "6E-2134", origin: "DEL", destination: "HYD",
  flightDate: "2026-12-18", departureTime: "06:15", disruptionType: "cancelled",
  reasonCategory: "fog_weather", reasonText: "fog", noticeTiming: "under_24h",
  blockTimeHours: 2.2, delayHours: null, checkedIn: null, contactProvided: true,
  bookingChannel: "airline_direct", paymentMethod: "credit_card", fareInr: 4500,
  downgraded: null, ticketCostInr: null,
} as const;
const userCtx = (db: ReturnType<typeof createDatabase>) =>
  createActionContext(db, { isAdmin: false, ownerId: null, user: { id: 1, email: "t@test.in", name: "T" } });

test("backup: config errors happen before any plaintext file exists", async () => {
  const d = dir(); const dbPath = join(d, "live.db"); createDatabase(dbPath).close();
  const saved = { ...process.env };
  try {
    // S3 without key: previously snapshot was written, then threw, leaving plaintext.
    delete process.env.FOGRESCUE_BACKUP_KEY;
    Object.assign(process.env, { FOGRESCUE_BACKUP_S3_ENDPOINT: "https://example.invalid", FOGRESCUE_BACKUP_S3_BUCKET: "b", FOGRESCUE_BACKUP_S3_ACCESS_KEY_ID: "k", FOGRESCUE_BACKUP_S3_SECRET_ACCESS_KEY: "s" });
    await assert.rejects(() => runBackup({ dbPath, dir: join(d, "bk") }), /unencrypted/);
    assert.deepEqual(existsSync(join(d, "bk")) ? readdirSync(join(d, "bk")) : [], [], "no plaintext left");
    // Bad key length also fails before snapshot.
    process.env.FOGRESCUE_BACKUP_KEY = Buffer.alloc(8).toString("base64");
    await assert.rejects(() => runBackup({ dbPath, dir: join(d, "bk2") }), /32 bytes/);
    assert.deepEqual(existsSync(join(d, "bk2")) ? readdirSync(join(d, "bk2")) : [], []);
  } finally { for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); rmSync(d, { recursive: true, force: true }); }
});

test("backup: upload failure leaves encrypted file only, restore verifies, no temp plaintext", async () => {
  const d = dir(); const dbPath = join(d, "live.db");
  const database = createDatabase(dbPath);
  process.env.FOGRESCUE_PNR_KEY = Buffer.alloc(32, 11).toString("base64");
  await dispatchAction(Actions, userCtx(database), "createCase", { ...facts, evidenceText: "PNR ABC123", pnr: "ABC123", passengerName: "A", contactEmail: "a@b.c" });
  database.close();
  const saved = { ...process.env };
  try {
    process.env.FOGRESCUE_BACKUP_KEY = Buffer.alloc(32, 9).toString("base64");
    Object.assign(process.env, { FOGRESCUE_BACKUP_S3_ENDPOINT: "http://127.0.0.1:1", FOGRESCUE_BACKUP_S3_BUCKET: "b", FOGRESCUE_BACKUP_S3_ACCESS_KEY_ID: "k", FOGRESCUE_BACKUP_S3_SECRET_ACCESS_KEY: "s" });
    await assert.rejects(() => runBackup({ dbPath, dir: join(d, "bk") }));
    const files = readdirSync(join(d, "bk"));
    assert.ok(files.length >= 1 && files.every((f) => f.endsWith(".enc")), `only .enc remains, got ${files}`);
    assert.equal(verifyBackup(join(d, "bk", files[0]!)).cases, 1, "restore test passes");
    assert.deepEqual(readdirSync(join(d, "bk")).filter((f) => f.startsWith(".")), [], "no temp plaintext");
  } finally { for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k]; Object.assign(process.env, saved); rmSync(d, { recursive: true, force: true }); }
});

test("PNR: evidence + stored letter scrubbed at rest, owner letter rehydrated, legacy upgraded", async () => {
  const d = dir(); const database = createDatabase(join(d, "t.db"));
  process.env.FOGRESCUE_PNR_KEY = Buffer.alloc(32, 11).toString("base64");
  try {
    const created = (await dispatchAction(Actions, userCtx(database), "createCase",
      { ...facts, evidenceText: "SMS cancelled PNR abc123 ref ABC123", pnr: "ABC123", passengerName: "A", contactEmail: "a@b.c" })) as any;
    const row = database.sqlite.prepare("SELECT evidence_text, claim_letter, pnr, pnr_enc FROM cases WHERE id=?").get(created.id) as any;
    assert.doesNotMatch(row.evidence_text, /ABC123/i, "evidence scrubbed any-case");
    assert.doesNotMatch(row.claim_letter, /ABC123/i, "stored letter scrubbed");
    assert.equal(row.pnr, null); assert.ok(row.pnr_enc, "only encrypted copy");
    const got = (await dispatchAction(Actions, userCtx(database), "getCase", { id: created.id, accessToken: created.accessToken })) as any;
    assert.match(got.claimLetter, /PNR ABC123/, "owner letter usable");
    assert.doesNotMatch(got.evidenceText, /ABC123/i);
    // Legacy plaintext row upgrades on owner open.
    database.sqlite.prepare("UPDATE cases SET evidence_text='old ABC123', claim_letter='letter ABC123' WHERE id=?").run(created.id);
    await dispatchAction(Actions, userCtx(database), "getCase", { id: created.id, accessToken: created.accessToken });
    const row2 = database.sqlite.prepare("SELECT evidence_text, claim_letter FROM cases WHERE id=?").get(created.id) as any;
    assert.doesNotMatch(row2.evidence_text + row2.claim_letter, /ABC123/i, "legacy scrubbed in place");
    assert.equal(scrubPnr("x AbC123 y", "ABC123"), "x AB•••• y");
  } finally { database.close(); rmSync(d, { recursive: true, force: true }); }
});

test("AI guard: concurrent calls cannot race past per-device cap", async () => {
  const d = dir(); const database = createDatabase(join(d, "t.db"));
  try {
    const ctx = createActionContext(database);
    const results = await Promise.allSettled(Array.from({ length: 25 }, () =>
      dispatchAction(Actions, ctx, "extractEvidence", { text: "IndiGo 6E-2134 cancelled fog DEL HYD 18 Dec", clientId: "device-race" })));
    const ok = results.filter((r) => r.status === "fulfilled").length;
    assert.equal(ok, 10, "exactly clientHourly cap admitted under concurrency");
    const n = (database.sqlite.prepare("SELECT COUNT(*) AS n FROM ai_calls WHERE client_id='device-race'").get() as any).n;
    assert.equal(n, 10, "recorded calls == admitted calls");
  } finally { database.close(); rmSync(d, { recursive: true, force: true }); }
});

test("auth limiter: atomic under concurrency; login/forgot/reset HTTP limits", async () => {
  const d = dir(); const database = createDatabase(join(d, "t.db"));
  try {
    let allowed = 0;
    for (let i = 0; i < 50; i++) if (allowAttempt(database.sqlite, "login_email_ip", "a@test.in|1.2.3.4", 10, 900_000)) allowed++;
    assert.equal(allowed, 10);
  } finally { database.close(); rmSync(d, { recursive: true, force: true }); }

  const d2 = dir(); const db2 = createDatabase(join(d2, "t.db"));
  process.env.FOGRESCUE_PNR_KEY = Buffer.alloc(32, 11).toString("base64");
  const server = createFogRescueServer(db2);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const post = (path: string, body: unknown) => fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  try {
    await post("/auth/register", { email: "victim@test.in", name: "V", password: "correct-horse" });
    const logins = await Promise.all(Array.from({ length: 20 }, () => post("/auth/login", { email: "victim@test.in", password: "wrong-password" })));
    const statuses = logins.map((r) => r.status);
    assert.equal(statuses.filter((s) => s === 429).length, 10, `10 admitted, 10 limited: ${statuses}`);
    // Forgot: generic 200 always, but tokens stop being created after cap.
    for (let i = 0; i < 8; i++) {
      const r = await post("/auth/forgot", { email: "victim@test.in" });
      assert.equal(r.status, 200);
    }
    const resets = (db2.sqlite.prepare("SELECT COUNT(*) AS n FROM password_resets").get() as any).n;
    assert.equal(resets, 5, "forgot per-email cap 5/hr");
    const resetStatuses: number[] = [];
    for (let i = 0; i < 12; i++) resetStatuses.push((await post("/auth/reset", { token: "bogus", password: "new-password-1" })).status);
    assert.ok(resetStatuses.includes(429), "reset limited");
  } finally { await new Promise<void>((r) => server.close(() => r())); rmSync(d2, { recursive: true, force: true }); }
});

test("fog compensation remains uncertain until cause verified (all extraordinary causes)", () => {
  for (const reasonCategory of ["fog_weather", "atc", "security"] as const) {
    const v = decide({ ...facts, reasonCategory } as never);
    const comp = v.items.find((i) => /Cash compensation/.test(i.title));
    assert.equal(comp?.status, "uncertain", reasonCategory);
    assert.match(comp!.detail, /not yet verified|uncertain/i);
    assert.ok(!v.items.some((i) => i.status === "entitled" && /compensation/i.test(i.title)), "never entitled");
  }
});

test("scheduler stop() prevents first-run timeouts and intervals", async () => {
  let backups = 0, purges = 0;
  const env = { FOGRESCUE_BACKUP_KEY: "x", FOGRESCUE_BACKUP_S3_ENDPOINT: "https://x", FOGRESCUE_BACKUP_S3_BUCKET: "b", FOGRESCUE_BACKUP_S3_ACCESS_KEY_ID: "k", FOGRESCUE_BACKUP_S3_SECRET_ACCESS_KEY: "s" } as NodeJS.ProcessEnv;
  const s = startScheduler({ runBackup: async () => { backups++; }, runPurge: async () => { purges++; }, env, log: () => {}, firstBackupDelayMs: 20, firstPurgeDelayMs: 20 });
  s.stop();
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(backups + purges, 0, "nothing fires after stop");
  // And without stop, first runs do fire (control).
  const s2 = startScheduler({ runBackup: async () => { backups++; }, runPurge: async () => { purges++; }, env, log: () => {}, firstBackupDelayMs: 10, firstPurgeDelayMs: 10 });
  // Poll with a deadline instead of one fixed sleep: on a loaded CI
  // runner timers fire late, and a fixed 60ms window flakes.
  for (let i = 0; i < 200 && (backups < 1 || purges < 1); i++) await new Promise((r) => setTimeout(r, 10));
  s2.stop();
  assert.ok(backups >= 1 && purges >= 1);
});

test("privacy export: PNR scrubbed any-case in title/reason/events/notifications", async () => {
  const d = dir(); const database = createDatabase(join(d, "t.db"));
  process.env.FOGRESCUE_PNR_KEY = Buffer.alloc(32, 11).toString("base64");
  const server = createFogRescueServer(database);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    const reg = await fetch(base + "/auth/register", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "exp@test.in", name: "E", password: "correct-horse" }) });
    const cookie = (reg.headers.get("set-cookie") ?? "").split(";")[0]!;
    const save = await fetch(base + "/actions", { method: "POST", headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ action: "createCase", args: { ...facts, reasonText: "fog abc123", evidenceText: "PNR ABC123", pnr: "ABC123", passengerName: "E", contactEmail: "exp@test.in" } }) });
    assert.equal(save.status, 200);
    // Plant PNR variants in secondary fields as legacy/user text would.
    database.sqlite.exec("UPDATE cases SET title='Trip abc123'; UPDATE case_events SET title='note ABC123', detail='detail abc123'; UPDATE notifications SET title='n ABC123', message='m abc123'");
    const exp = await fetch(base + "/account/export", { headers: { cookie } });
    const text = await exp.text();
    assert.equal(exp.status, 200);
    assert.doesNotMatch(text, /ABC123/i, "no full PNR anywhere in export");
    assert.match(text, /AB••/, "masked form present");
  } finally { await new Promise<void>((r) => server.close(() => r())); rmSync(d, { recursive: true, force: true }); }
});
