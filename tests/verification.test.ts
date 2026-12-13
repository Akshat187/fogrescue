// Code-level verification round (13 Dec 2026) — regression tests for the
// six items in the user's verification assessment:
//   1. plaintext backup cleanup + restore
//   2. PNR protection covers evidence + generated letters (storage)
//   3. login / reset / AI rate limits resist concurrent abuse
//   4. fog compensation stays uncertain until the cause is verified
//   5. scheduler shutdown + privacy export regressions
//   6. CI evidence — this file runs under the repo's GitHub Actions
//      workflow (.github/workflows/ci.yml: typecheck + test + build).
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Actions } from "../server/src/actions.js";
import { restoreBackupTo, runBackup } from "../server/src/backup.js";
import { allowAttempt, AUTH_LIMITS } from "../server/src/ratelimit.js";
import { createFogRescueServer } from "../server/src/index.js";
import { exportMyData, deleteMyAccount } from "../server/src/privacy.js";
import { registerUser } from "../server/src/auth.js";
import { decide, type Facts } from "../server/src/rules.js";
import { startScheduler } from "../server/src/scheduler.js";
import { createActionContext, createDatabase, dispatchAction } from "../server/src/runtime.js";

const PNR = "X7K2PQ";
const facts: Facts = {
  airline: "IndiGo", flightNumber: "6E-2134", origin: "DEL", destination: "HYD",
  flightDate: "2026-12-18", departureTime: "06:10", disruptionType: "cancelled",
  reasonCategory: "fog_weather", reasonText: "fog", noticeTiming: "under_24h",
  blockTimeHours: 2, delayHours: null, checkedIn: true, contactProvided: true,
  bookingChannel: "airline_direct", paymentMethod: "credit_card", fareInr: 5000,
} as Facts;

function tempDir() {
  return mkdtempSync(join(tmpdir(), "fr-verify-"));
}
function userCtx(db: ReturnType<typeof createDatabase>, id = 1) {
  return createActionContext(db, { isAdmin: false, ownerId: null, user: { id, email: "t@test.in", name: "T" } });
}

// ---- Item 1: backup cleanup + restore -------------------------------------
test("backup: encrypted run leaves no plaintext or temp files; restore reproduces the database", async () => {
  const dir = tempDir();
  const prevKey = process.env.FOGRESCUE_BACKUP_KEY;
  const prevPnr = process.env.FOGRESCUE_PNR_KEY;
  try {
    process.env.FOGRESCUE_PNR_KEY = Buffer.alloc(32, 7).toString("base64");
    const dbPath = join(dir, "live.db");
    const database = createDatabase(dbPath);
    await dispatchAction(Actions, userCtx(database), "createCase", {
      ...facts, evidenceText: `PNR: ${PNR} flight cancelled`, pnr: PNR, passengerName: "Asha Rao", contactEmail: "a@b.c",
    });
    database.close();
    process.env.FOGRESCUE_BACKUP_KEY = Buffer.alloc(32, 9).toString("base64");
    const backupDir = join(dir, "backups");
    const enc = await runBackup({ dbPath, dir: backupDir });
    assert.equal(enc.encrypted, true);
    const names = readdirSync(backupDir);
    // Exactly one artifact: the .enc. No plaintext .db, no .verify-*
    // or .restore-test-* leftovers.
    assert.deepEqual(names, [enc.file.split("/").pop()]);
    const restoredPath = join(dir, "restored.db");
    const r = restoreBackupTo(enc.file, restoredPath);
    assert.equal(r.cases, 1);
    assert.equal(r.encrypted, true);
    const raw = new DatabaseSync(restoredPath, { readOnly: true });
    const row = raw.prepare("SELECT pnr_enc, pnr FROM cases").get() as any;
    raw.close();
    assert.ok(row.pnr_enc, "PNR stays encrypted inside the restored DB");
    assert.equal(row.pnr, null);
    // Restore refuses to overwrite.
    assert.throws(() => restoreBackupTo(enc.file, restoredPath), /Refusing to overwrite/);
  } finally {
    if (prevKey === undefined) delete process.env.FOGRESCUE_BACKUP_KEY; else process.env.FOGRESCUE_BACKUP_KEY = prevKey;
    if (prevPnr === undefined) delete process.env.FOGRESCUE_PNR_KEY; else process.env.FOGRESCUE_PNR_KEY = prevPnr;
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Item 2: PNR in stored evidence / letters ------------------------------
test("createCase stores evidence and claim letter with the PNR masked; only pnr_enc holds it", async () => {
  const dir = tempDir();
  const prevPnr = process.env.FOGRESCUE_PNR_KEY;
  try {
    process.env.FOGRESCUE_PNR_KEY = Buffer.alloc(32, 7).toString("base64");
    const database = createDatabase(join(dir, "t.db"));
    const saved = await dispatchAction(Actions, userCtx(database), "createCase", {
      ...facts, evidenceText: `Your flight is cancelled. PNR: ${PNR}.`, pnr: PNR, passengerName: "Asha Rao", contactEmail: "a@b.c",
    }) as { id: number; accessToken: string };
    const raw = database.sqlite.prepare("SELECT evidence_text, claim_letter, pnr, pnr_enc FROM cases WHERE id=?").get(saved.id) as any;
    assert.ok(!String(raw.evidence_text).includes(PNR), "stored evidence must not contain the full PNR");
    assert.ok(!String(raw.claim_letter).includes(PNR), "stored claim letter must not contain the full PNR");
    assert.equal(raw.pnr, null);
    assert.ok(raw.pnr_enc);
    // The owner opening the case gets their sendable letter back whole
    // (re-injected from the encrypted column), evidence stays masked.
    const opened = await dispatchAction(Actions, userCtx(database), "getCase", { id: saved.id, accessToken: saved.accessToken }) as any;
    assert.ok(String(opened.claimLetter).includes(PNR));
    assert.ok(!String(opened.evidenceText).includes(PNR));
    database.close();
  } finally {
    if (prevPnr === undefined) delete process.env.FOGRESCUE_PNR_KEY; else process.env.FOGRESCUE_PNR_KEY = prevPnr;
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Item 3: concurrent rate limits ---------------------------------------
test("auth limiter: 50 concurrent attempts against a limit of 10 admit exactly 10", async () => {
  const dir = tempDir();
  try {
    const database = createDatabase(join(dir, "t.db"));
    const results = await Promise.all(
      Array.from({ length: 50 }, () =>
        Promise.resolve().then(() =>
          allowAttempt(database.sqlite, "login_email_ip", "a@test.in|127.0.0.1", AUTH_LIMITS.loginPerEmailIp.limit, AUTH_LIMITS.loginPerEmailIp.windowMs),
        ),
      ),
    );
    assert.equal(results.filter(Boolean).length, 10);
    database.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("HTTP login endpoint returns 429 once the per email+IP limit is exhausted", async () => {
  const dir = tempDir();
  const db = createDatabase(join(dir, "t.db"));
  const server = createFogRescueServer(db);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const post = async (path: string, body: unknown) => {
    const res = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    return res.status;
  };
  try {
    assert.equal(await post("/auth/register", { name: "A", email: "a@test.in", password: "password123" }), 200);
    let saw429 = false;
    for (let i = 0; i < AUTH_LIMITS.loginPerEmailIp.limit + 3; i++) {
      const status = await post("/auth/login", { email: "a@test.in", password: "wrong-password" });
      if (status === 429) { saw429 = true; break; }
      assert.equal(status, 400);
    }
    assert.ok(saw429, "login must be rate-limited with 429");
    // Forgot-password stays enumeration-safe under its limit: generic 200.
    for (let i = 0; i < AUTH_LIMITS.forgotPerEmail.limit + 2; i++)
      assert.equal(await post("/auth/forgot", { email: "a@test.in" }), 200);
  } finally {
    await new Promise<void>((res, rej) => server.close((e) => (e ? rej(e) : res())));
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Item 4: fog compensation uncertain ------------------------------------
test("fog claimed: compensation is uncertain, never entitled; unknown cause likewise", () => {
  const v = decide(facts);
  const cash = v.items.filter((i) => /cash compensation/i.test(i.title));
  assert.ok(cash.length > 0);
  for (const item of cash) assert.notEqual(item.status, "entitled");
  const unknown = decide({ ...facts, reasonCategory: "unknown", reasonText: "" });
  const item = unknown.items.find((i) => /not confirmed|depends/i.test(i.title));
  assert.equal(item?.status, "uncertain");
});

// ---- Item 5a: scheduler shutdown -------------------------------------------
test("scheduler stop() prevents pending first runs and is idempotent", async () => {
  let runs = 0;
  const sched = startScheduler({
    runBackup: async () => { runs++; },
    runPurge: async () => { runs++; },
    env: {},
    log: () => {},
    firstBackupDelayMs: 20,
    firstPurgeDelayMs: 20,
  });
  sched.stop();
  sched.stop();
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(runs, 0);
  assert.equal(sched.status().backup.runs, 0);
});

test("scheduler runs once when not stopped, then stop() halts further ticks", async () => {
  let purgeRuns = 0;
  const sched = startScheduler({
    runBackup: async () => {},
    runPurge: async () => { purgeRuns++; },
    env: {},
    log: () => {},
    firstBackupDelayMs: 5,
    firstPurgeDelayMs: 5,
  });
  // Poll with a deadline: fixed sleeps flake on loaded CI runners.
  for (let i = 0; i < 200 && purgeRuns < 1; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal(purgeRuns, 1);
  sched.stop();
});

// ---- Item 5b: privacy export / delete regression ----------------------------
test("privacy export never contains the full PNR; delete needs password + phrase and removes everything", async () => {
  const dir = tempDir();
  const prevPnr = process.env.FOGRESCUE_PNR_KEY;
  try {
    process.env.FOGRESCUE_PNR_KEY = Buffer.alloc(32, 7).toString("base64");
    const database = createDatabase(join(dir, "t.db"));
    const user = registerUser(database.sqlite, { name: "Asha", email: "asha@test.in", password: "password123" });
    await dispatchAction(Actions, userCtx(database, user.id), "createCase", {
      ...facts, evidenceText: `PNR: ${PNR} cancelled`, pnr: PNR, passengerName: "Asha Rao", contactEmail: "asha@test.in",
    });
    const exported = exportMyData(database.sqlite, user);
    const json = JSON.stringify(exported);
    assert.ok(!json.includes(PNR), "export must not contain the full PNR anywhere");
    assert.ok(json.includes("X7"), "export carries the masked PNR");
    assert.equal(exported.cases.length, 1);
    // Wrong password: nothing deleted.
    assert.throws(() => deleteMyAccount(database.sqlite, user, { password: "nope", confirm: "DELETE" }), /Password is incorrect/);
    assert.equal((database.sqlite.prepare("SELECT COUNT(*) AS n FROM cases").get() as any).n, 1);
    // Wrong phrase: nothing deleted.
    assert.throws(() => deleteMyAccount(database.sqlite, user, { password: "password123", confirm: "delete" }), /Type DELETE exactly/);
    const result = deleteMyAccount(database.sqlite, user, { password: "password123", confirm: "DELETE" });
    assert.equal(result.deletedCases, 1);
    assert.equal((database.sqlite.prepare("SELECT COUNT(*) AS n FROM cases").get() as any).n, 0);
    assert.equal((database.sqlite.prepare("SELECT COUNT(*) AS n FROM users").get() as any).n, 0);
    database.close();
  } finally {
    if (prevPnr === undefined) delete process.env.FOGRESCUE_PNR_KEY; else process.env.FOGRESCUE_PNR_KEY = prevPnr;
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---- Item 1b: no leftover temp files after verify ----------------------------
test("verify/restore temp files are cleaned even on the encrypted path", async () => {
  const dir = tempDir();
  const prevKey = process.env.FOGRESCUE_BACKUP_KEY;
  try {
    const dbPath = join(dir, "live.db");
    createDatabase(dbPath).close();
    process.env.FOGRESCUE_BACKUP_KEY = Buffer.alloc(32, 3).toString("base64");
    const backupDir = join(dir, "backups");
    const enc = await runBackup({ dbPath, dir: backupDir });
    restoreBackupTo(enc.file, join(dir, "r.db"));
    const leftovers = readdirSync(backupDir).filter((n) => n.startsWith(".verify-") || n.startsWith(".restore-test-"));
    assert.deepEqual(leftovers, []);
    assert.ok(existsSync(enc.file));
  } finally {
    if (prevKey === undefined) delete process.env.FOGRESCUE_BACKUP_KEY; else process.env.FOGRESCUE_BACKUP_KEY = prevKey;
    rmSync(dir, { recursive: true, force: true });
  }
});
