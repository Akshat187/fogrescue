import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { Actions, decryptPnr, encryptPnr } from "../server/src/actions.js";
import { createFogRescueServer } from "../server/src/index.js";
import { createActionContext, createDatabase, dispatchAction, resolveAdminAuth } from "../server/src/runtime.js";

// Test-only PNR key (32 bytes). Never use a real deployment key in tests.
const TEST_PNR_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.FOGRESCUE_PNR_KEY = TEST_PNR_KEY;

const sample =
  "Dear Passenger, we regret to inform you that your IndiGo flight 6E-2134 from Delhi (DEL) to Hyderabad (HYD) on 18 Dec 2026, departing 06:15, has been cancelled due to low visibility / fog at Delhi. PNR: X7K2PQ. You may opt for an alternate flight or a full refund through Manage Booking.";

const facts = {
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
  checkedIn: null,
  contactProvided: true,
  bookingChannel: "airline_direct",
  paymentMethod: "credit_card",
  fareInr: 4500,
};

function tempDir(): string {
  // Under the repo (gitignored), not os.tmpdir(): some CI/sandbox /tmp
  // mounts are tiny or full, and the DB files are small either way.
  return mkdtempSync(join(process.cwd(), ".fogrescue-test-"));
}

test("standalone actions extract, decide, save, analyse, and delete a case", async () => {
  const dir = tempDir();
  const dbPath = join(dir, "test.db");
  const database = createDatabase(dbPath);
  const context = createActionContext(database, { isAdmin: false, ownerId: null, user: { id: 1, email: "t@test.in", name: "T" } });
  try {
    const extracted = (await dispatchAction(Actions, context, "extractEvidence", { text: sample })) as any;
    assert.equal(extracted.airline, "IndiGo");
    assert.equal(extracted.flightNumber, "6E-2134");
    assert.equal(extracted.origin, "Delhi (DEL)");
    assert.equal(extracted.destination, "Hyderabad (HYD)");
    assert.equal(extracted.flightDate, "2026-12-18");
    assert.equal(extracted.departureTime, "06:15");
    assert.equal(extracted.pnr, "X7K2PQ");
    assert.equal(extracted.reasonCategory, "fog_weather");

    const checked = (await dispatchAction(Actions, context, "checkRights", {
      ...facts,
      evidenceText: sample,
      pnr: extracted.pnr,
    })) as any;
    assert.match(checked.verdict.headline, /compensation/i);
    assert.equal(checked.verdict.extraordinary, true);
    assert.ok(checked.verdict.statedReason);
    assert.ok(checked.verdict.disclaimer);

    const shared = (await dispatchAction(Actions, context, "shareReport", { ...facts })) as any;
    assert.match(shared.report, /DGCA|CAR/);
    assert.doesNotMatch(shared.report, /X7K2PQ|Test Passenger|test@example\.com/);

    const created = (await dispatchAction(Actions, context, "createCase", {
      ...facts,
      evidenceText: sample,
      pnr: extracted.pnr,
      passengerName: "Test Passenger",
      contactEmail: "test@example.com",
    })) as any;
    assert.equal(typeof created.id, "number");

    // Phase 2: the PNR column stays null; only AES-256-GCM ciphertext is
    // stored, and it decrypts back with the env key.
    const raw = new DatabaseSync(dbPath, { readOnly: true });
    const row = raw.prepare("SELECT pnr, pnr_enc, owner_id, access_token, access_token_hash FROM cases WHERE id = ?").get(created.id) as any;
    raw.close();
    assert.equal(row.pnr, null);
    assert.match(row.pnr_enc, /^v1\./);
    assert.doesNotMatch(row.pnr_enc, /X7K2PQ/);
    assert.equal(decryptPnr(row.pnr_enc), "X7K2PQ");
    assert.equal(row.owner_id, "user:1"); // bound to signed-in user
    // Round 3: only the SHA-256 hash of the access token is stored.
    assert.equal(row.access_token, null);
    assert.match(row.access_token_hash, /^[0-9a-f]{64}$/);
    assert.notEqual(row.access_token_hash, created.accessToken);

    const account = (await dispatchAction(Actions, context, "getAccount", {})) as any;
    assert.deepEqual(account, { ownerMode: false, user: { id: 1, email: "t@test.in", name: "T" }, accountCases: 1, retentionDays: 180, pnrEncryption: "enabled" });
    await assert.rejects(() => dispatchAction(Actions, context, "getStats", {}), /site owner only/);
    await assert.rejects(() => dispatchAction(Actions, context, "purgeOldCases", {}), /site owner only/);

    const listed = (await dispatchAction(Actions, context, "listCases", { accessTokens: [created.accessToken] })) as any;
    assert.equal(listed.cases.length, 1);
    assert.match(listed.cases[0].pnrMasked, /^X7/);
    assert.doesNotMatch(listed.cases[0].pnrMasked, /K2PQ/);
    assert.equal(listed.cases[0].purgeAt, null);

    const detail = (await dispatchAction(Actions, context, "getCase", { id: created.id, accessToken: created.accessToken })) as any;
    assert.doesNotMatch(detail.pnrMasked, /K2PQ/);
    await assert.rejects(() => dispatchAction(Actions, createActionContext(database), "getCase", { id: created.id, accessToken: "wrong-token" }));
    await assert.rejects(() => dispatchAction(Actions, createActionContext(database), "getCase", { id: created.id }));
    assert.match(detail.claimLetter, /DGCA|CAR Part IV/);

    const analysis = (await dispatchAction(Actions, context, "analyseReply", {
      id: created.id,
      accessToken: created.accessToken,
      replyText: "We regret the inconvenience. As per policy, no refund will be provided for weather disruption.",
    })) as any;
    assert.equal(analysis.assessment, "rejected");
    assert.ok(analysis.gaps.length > 0);
    assert.match(analysis.followUpDraft, /extraordinary circumstance/);

    const pack = (await dispatchAction(Actions, context, "airSewaPack", { id: created.id, accessToken: created.accessToken })) as any;
    assert.match(pack.filename, /airsewa-pack/);
    assert.match(pack.content, /AirSewa/);
    assert.match(pack.content, /X7K2PQ/); // decrypted only for the owner's own pack

    const deleted = (await dispatchAction(Actions, context, "deleteCase", { id: created.id, accessToken: created.accessToken })) as any;
    assert.deepEqual(deleted, { ok: true });
    const afterDelete = (await dispatchAction(Actions, context, "listCases", { accessTokens: [created.accessToken] })) as any;
    assert.equal(afterDelete.cases.length, 0);
  } finally {
    database.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("standalone HTTP server exposes health, actions, and admin-token owner mode", async () => {
  const dir = tempDir();
  const database = createDatabase(join(dir, "test.db"));
  const server = createFogRescueServer(database);
  process.env.FOGRESCUE_ADMIN_TOKEN = "test-admin-token";
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}`;
    const health = await fetch(`${base}/healthz`);
    assert.equal(health.status, 200);
    const healthBody = (await health.json()) as any;
    assert.equal(healthBody.ok, true);
    assert.deepEqual(Object.keys(healthBody), ["ok"]);

    const response = await fetch(`${base}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "listCases", args: {} }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { result: { cases: [] } });

    // Site health is owner-only: no header and wrong header both fail,
    // the correct admin token succeeds.
    for (const headers of [{}, { "x-fogrescue-admin-token": "wrong" }]) {
      const denied = await fetch(`${base}/actions`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({ action: "getStats", args: {} }),
      });
      assert.notEqual(denied.status, 200);
    }
    const stats = await fetch(`${base}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-fogrescue-admin-token": "test-admin-token" },
      body: JSON.stringify({ action: "getStats", args: {} }),
    });
    assert.equal(stats.status, 200);
    const statsBody = (await stats.json()) as any;
    assert.equal(statsBody.result.casesTotal, 0);
    assert.equal(statsBody.result.retentionDays, 180);
  } finally {
    delete process.env.FOGRESCUE_ADMIN_TOKEN;
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    rmSync(dir, { recursive: true, force: true });
  }
});

test("owner mode binds cases, serves reminders/stats, and the sweeper purges stale finished cases", async () => {
  const dir = tempDir();
  const dbPath = join(dir, "test.db");
  const database = createDatabase(dbPath);
  const guest = createActionContext(database);
  process.env.FOGRESCUE_ADMIN_TOKEN = "test-admin-token";
  process.env.FOGRESCUE_OWNER_ID = "test-owner";
  const admin = createActionContext(database, resolveAdminAuth("test-admin-token"));
  try {
    assert.equal(admin.isAdmin, true);
    assert.equal(admin.ownerId, "owner:test-owner");
    assert.equal(resolveAdminAuth("nope").isAdmin, false);
    assert.equal(resolveAdminAuth(undefined).isAdmin, false);

    const created = (await dispatchAction(Actions, admin, "createCase", {
      ...facts,
      evidenceText: sample,
      pnr: "X7K2PQ",
      passengerName: "Owner Passenger",
      contactEmail: "",
    })) as any;

    // Bound to the owner identity: listable/openable in owner mode with
    // no access token, invisible to guests without the token.
    const adminList = (await dispatchAction(Actions, admin, "listCases", { accessTokens: [] })) as any;
    assert.equal(adminList.cases.length, 1);
    const guestList = (await dispatchAction(Actions, guest, "listCases", { accessTokens: [] })) as any;
    assert.equal(guestList.cases.length, 0);
    const adminDetail = (await dispatchAction(Actions, admin, "getCase", { id: created.id })) as any;
    assert.equal(adminDetail.id, created.id);
    await assert.rejects(() => dispatchAction(Actions, guest, "getCase", { id: created.id }));

    const account = (await dispatchAction(Actions, admin, "getAccount", {})) as any;
    assert.equal(account.ownerMode, true);
    assert.equal(account.accountCases, 1);

    // Deadline reminders: marking sent produces the CAR Part II refund
    // due reminder (credit card, +7 days).
    await dispatchAction(Actions, admin, "updateCaseStatus", { id: created.id, status: "sent", note: "", date: "" });
    const reminders = (await dispatchAction(Actions, admin, "getReminders", { accessTokens: [] })) as any;
    assert.ok(reminders.reminders.some((r: any) => r.kind === "refund_due" && r.caseId === created.id));

    const stats = (await dispatchAction(Actions, admin, "getStats", {})) as any;
    assert.equal(stats.casesTotal, 1);
    assert.ok(stats.events7d.some((e: any) => e.kind === "case_created"));
    assert.ok(stats.events7d.some((e: any) => e.kind === "claim_marked_sent"));

    // Retention: resolve, backdate past 180 days, sweep as admin.
    await dispatchAction(Actions, admin, "updateCaseStatus", { id: created.id, status: "resolved", note: "", date: "" });
    const listed = (await dispatchAction(Actions, admin, "listCases", { accessTokens: [] })) as any;
    assert.ok(listed.cases[0].purgeAt); // finished case shows its auto-delete date
    const raw = new DatabaseSync(dbPath);
    raw.prepare("UPDATE cases SET updated_at = ? WHERE id = ?").run(Date.now() - 181 * 86_400_000, created.id);
    raw.close();
    const purged = (await dispatchAction(Actions, admin, "purgeOldCases", {})) as any;
    assert.equal(purged.deletedCases, 1);
    assert.ok(purged.deletedEvents >= 1);
    const after = (await dispatchAction(Actions, admin, "listCases", { accessTokens: [] })) as any;
    assert.equal(after.cases.length, 0);
  } finally {
    delete process.env.FOGRESCUE_ADMIN_TOKEN;
    delete process.env.FOGRESCUE_OWNER_ID;
    database.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("PNR storage fails closed without a valid FOGRESCUE_PNR_KEY", async () => {
  const dir = tempDir();
  const database = createDatabase(join(dir, "test.db"));
  const context = createActionContext(database, { isAdmin: false, ownerId: null, user: { id: 1, email: "t@test.in", name: "T" } });
  try {
    delete process.env.FOGRESCUE_PNR_KEY;
    await assert.rejects(
      () =>
        dispatchAction(Actions, context, "createCase", {
          ...facts,
          evidenceText: sample,
          pnr: "X7K2PQ",
          passengerName: "",
          contactEmail: "",
        }),
      /will not store your PNR/,
    );
    // Saving without a PNR still works, and the mode is reported honestly.
    const created = (await dispatchAction(Actions, context, "createCase", {
      ...facts,
      evidenceText: "",
      pnr: "",
      passengerName: "",
      contactEmail: "",
    })) as any;
    assert.equal(typeof created.id, "number");
    const account = (await dispatchAction(Actions, context, "getAccount", {})) as any;
    assert.equal(account.pnrEncryption, "disabled");

    process.env.FOGRESCUE_PNR_KEY = Buffer.alloc(16, 1).toString("base64"); // wrong length
    const invalid = (await dispatchAction(Actions, context, "getAccount", {})) as any;
    assert.equal(invalid.pnrEncryption, "invalid");
    await assert.rejects(
      () =>
        dispatchAction(Actions, context, "createCase", {
          ...facts,
          evidenceText: "",
          pnr: "X7K2PQ",
          passengerName: "",
          contactEmail: "",
        }),
      /not set up correctly/,
    );
  } finally {
    process.env.FOGRESCUE_PNR_KEY = TEST_PNR_KEY;
    database.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("PNR encryption round-trips and rejects tampering or the wrong key", () => {
  const stored = encryptPnr("X7K2PQ");
  assert.match(stored, /^v1\./);
  assert.equal(decryptPnr(stored), "X7K2PQ");
  const parts = stored.split(".");
  const tampered = `v1.${parts[1]}.${Buffer.from("tampered-ciphertext-value!").toString("base64")}`;
  assert.throws(() => decryptPnr(tampered));
  process.env.FOGRESCUE_PNR_KEY = Buffer.alloc(32, 9).toString("base64");
  try {
    assert.throws(() => decryptPnr(stored));
  } finally {
    process.env.FOGRESCUE_PNR_KEY = TEST_PNR_KEY;
  }
});

test("human-check challenge gates AI actions under burst load", async () => {
  const dir = tempDir();
  const database = createDatabase(join(dir, "test.db"));
  const context = createActionContext(database);
  try {
    // Phase 1 caps: 15 extracts reach the soft threshold (hard cap 30/hr).
    // Distinct device ids: per-device cap is 10/hr and no-device requests
    // share one bucket (they no longer bypass it).
    for (let i = 0; i < 15; i++) {
      await dispatchAction(Actions, context, "extractEvidence", { text: sample, clientId: `burst-${i}` });
    }
    await assert.rejects(() => dispatchAction(Actions, context, "extractEvidence", { text: sample, clientId: "burst-x" }), /Human check needed/);

    const challenge = (await dispatchAction(Actions, context, "createChallenge", {})) as any;
    const match = /What is (\d+) \+ (\d+)\?/.exec(challenge.question);
    assert.ok(match);
    const answer = Number(match[1]) + Number(match[2]);
    await assert.rejects(
      () =>
        dispatchAction(Actions, context, "extractEvidence", {
          text: sample, clientId: "burst-x",
          challenge: { id: challenge.challengeId, answer: answer + 1 },
        }),
      /Human check needed/,
    );
    const ok = (await dispatchAction(Actions, context, "extractEvidence", {
      text: sample, clientId: "burst-x",
      challenge: { id: challenge.challengeId, answer },
    })) as any;
    assert.equal(ok.airline, "IndiGo");
    // Single use: replaying the same challenge fails.
    await assert.rejects(
      () =>
        dispatchAction(Actions, context, "extractEvidence", {
          text: sample, clientId: "burst-x",
          challenge: { id: challenge.challengeId, answer },
        }),
      /Human check needed/,
    );
  } finally {
    database.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

const MIGRATIONS = [
  "0001_initial.sql",
  "0002_fogrescue_cases.sql",
  "0003_phase1_ownership_and_ai_usage.sql",
  "0004_phase2_accounts_encryption_retention.sql",
  "0005_hashed_tokens_per_device_ai_limits_attempt_lockout.sql",
];

function fixtureDb(dbPath: string, through: number, withLedger: boolean): void {
  const sqlite = new DatabaseSync(dbPath);
  const dir = new URL("../drizzle/", import.meta.url);
  if (withLedger) {
    sqlite.exec(
      "CREATE TABLE _fogrescue_migrations (name TEXT PRIMARY KEY, applied_at INTEGER NOT NULL);",
    );
  }
  for (const file of MIGRATIONS.slice(0, through)) {
    const sql = readFileSync(new URL(file, dir), "utf8");
    for (const statement of sql.split("--> statement-breakpoint")) {
      if (statement.trim()) sqlite.exec(statement.trim());
    }
    if (withLedger) {
      sqlite.prepare("INSERT INTO _fogrescue_migrations (name, applied_at) VALUES (?, ?)").run(file, Date.now());
    }
  }
  sqlite
    .prepare("INSERT INTO cases (title, created_at, updated_at) VALUES (?, ?, ?)")
    .run("Legacy case", Date.now(), Date.now());
  sqlite.close();
}

function caseColumns(dbPath: string): Set<string> {
  const sqlite = new DatabaseSync(dbPath, { readOnly: true });
  const cols = (sqlite.prepare("PRAGMA table_info(cases)").all() as Array<{ name: string }>).map((r) => r.name);
  const count = sqlite.prepare("SELECT COUNT(*) AS n FROM cases").get() as any;
  sqlite.close();
  assert.equal(count.n, 1);
  return new Set(cols);
}

test("migrations 0004/0005 apply to existing databases without losing cases", () => {
  // (a) Standalone DB already at Phase 1 (ledger through 0003): only
  // 0004 applies on startup.
  let dir = tempDir();
  let dbPath = join(dir, "test.db");
  fixtureDb(dbPath, 3, true);
  let database = createDatabase(dbPath);
  database.close();
  let cols = caseColumns(dbPath);
  assert.ok(cols.has("owner_id") && cols.has("pnr_enc") && cols.has("access_token") && cols.has("access_token_hash"));
  rmSync(dir, { recursive: true, force: true });

  // (b) Hosted-runtime DB with the full Phase 2 schema but no ledger:
  // migrations are pre-marked from the verifiable schema, never replayed
  // (replaying 0002 would fail recreating `cases`).
  dir = tempDir();
  dbPath = join(dir, "test.db");
  fixtureDb(dbPath, 5, false);
  database = createDatabase(dbPath);
  database.close();
  cols = caseColumns(dbPath);
  assert.ok(cols.has("owner_id") && cols.has("pnr_enc"));
  rmSync(dir, { recursive: true, force: true });

  // (c) Hosted-runtime DB at the original 0002 schema, no ledger:
  // 0001/0002 pre-marked, Phase 1 0003 and Phase 2 0004 still apply.
  dir = tempDir();
  dbPath = join(dir, "test.db");
  fixtureDb(dbPath, 2, false);
  database = createDatabase(dbPath);
  database.close();
  cols = caseColumns(dbPath);
  assert.ok(cols.has("access_token") && cols.has("owner_id") && cols.has("pnr_enc") && cols.has("access_token_hash"));
  rmSync(dir, { recursive: true, force: true });
});

test("round 3: wrong-token lockout and per-device AI limit", async () => {
  const dir = tempDir();
  const database = createDatabase(join(dir, "test.db"));
  const context = createActionContext(database, { isAdmin: false, ownerId: null, user: { id: 1, email: "t@test.in", name: "T" } });
  try {
    const created = (await dispatchAction(Actions, context, "createCase", {
      ...facts, evidenceText: "", pnr: "", passengerName: "", contactEmail: "",
    })) as any;
    const attacker = createActionContext(database);
    for (let i = 0; i < 10; i++) {
      await assert.rejects(
        () => dispatchAction(Actions, attacker, "getCase", { id: created.id, accessToken: `wrong-${i}` }),
        /no longer exists/,
      );
    }
    // Privacy fix (16 Dec 2026): this case is account-owned, so even the
    // correct token never opens it for a guest/other account.
    await assert.rejects(
      () => dispatchAction(Actions, attacker, "getCase", { id: created.id, accessToken: created.accessToken }),
      /no longer exists/,
    );
    // Wrong-token lockout still guards unowned legacy guest cases.
    const legacy = database.sqlite
      .prepare("INSERT INTO cases (title, access_token, owner_id, created_at, updated_at) VALUES (?,?,?,?,?)")
      .run("Legacy guest case", "legacy-token", null, Date.now(), Date.now());
    const legacyId = Number(legacy.lastInsertRowid);
    for (let i = 0; i < 10; i++) {
      await assert.rejects(
        () => dispatchAction(Actions, attacker, "getCase", { id: legacyId, accessToken: `wrong-${i}` }),
        /no longer exists/,
      );
    }
    await assert.rejects(
      () => dispatchAction(Actions, attacker, "getCase", { id: legacyId, accessToken: "legacy-token" }),
      /Too many wrong access-key attempts/,
    );

    // Per-device cap (Phase 1): 10 AI calls from one device, the 11th is
    // refused, while a different device still works.
    for (let i = 0; i < 10; i++) {
      await dispatchAction(Actions, context, "extractEvidence", { text: sample, clientId: "device-a" });
    }
    await assert.rejects(
      () => dispatchAction(Actions, context, "extractEvidence", { text: sample, clientId: "device-a" }),
      /from this device/,
    );
    const other = (await dispatchAction(Actions, context, "extractEvidence", { text: sample, clientId: "device-b" })) as any;
    assert.equal(other.airline, "IndiGo");
  } finally {
    database.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
