import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { getTableConfig } from "drizzle-orm/sqlite-core";
import { registerUser, requestReset, resetPassword } from "../server/src/auth.ts";
import { createFogRescueServer } from "../server/src/index.ts";
import { mailerConfigFromEnv, sendPasswordResetEmail } from "../server/src/mailer.ts";
import { createDatabase } from "../server/src/runtime.ts";
import { passwordResets, sessions, users } from "../server/src/schema.ts";

const scratch = () => mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "fogrescue-phase1-"));

// FR-007: schema.ts must match drizzle/0008_users_sessions.sql exactly.
test("schema: users/sessions/password_resets match migration 0008", () => {
  const expected: Record<string, Array<[string, string, boolean, boolean]>> = {
    // [column, SQL type, notNull, primaryKey] in migration order
    users: [
      ["id", "integer", true, true],
      ["email", "text", true, false],
      ["name", "text", true, false],
      ["password_hash", "text", true, false],
      ["created_at", "integer", true, false],
    ],
    sessions: [
      ["token_hash", "text", true, true],
      ["user_id", "integer", true, false],
      ["expires_at", "integer", true, false],
      ["created_at", "integer", true, false],
    ],
    password_resets: [
      ["token_hash", "text", true, true],
      ["user_id", "integer", true, false],
      ["expires_at", "integer", true, false],
      ["used_at", "integer", false, false],
    ],
  };
  for (const table of [users, sessions, passwordResets]) {
    const config = getTableConfig(table);
    assert.deepEqual(
      config.columns.map((c) => [c.name, c.getSQLType(), c.notNull, c.primary]),
      expected[config.name],
      config.name,
    );
  }
  const userCols = getTableConfig(users).columns;
  assert.equal(userCols.find((c) => c.name === "id")!.autoIncrement, true);
  assert.equal(userCols.find((c) => c.name === "email")!.isUnique, true);
  assert.equal(userCols.find((c) => c.name === "name")!.default, "");
  assert.deepEqual(
    getTableConfig(sessions).indexes.map((i) => [i.config.name, i.config.columns.map((c: any) => c.name)]),
    [["idx_sessions_user", ["user_id"]]],
  );

  // And against a freshly migrated database (the real 0008 output).
  const dir = scratch();
  const db = createDatabase(join(dir, "t.db"));
  try {
    for (const [table, cols] of Object.entries(expected)) {
      const pragma = db.sqlite.prepare(`PRAGMA table_info(${table})`).all() as any[];
      assert.deepEqual(pragma.map((r) => r.name), cols.map((c) => c[0]), table);
      assert.deepEqual(pragma.map((r) => r.type.toLowerCase()), cols.map((c) => c[1]), table);
      assert.deepEqual(pragma.map((r) => r.pk > 0), cols.map((c) => c[3]), table);
      // SQLite reports notnull=0 for a bare TEXT/INTEGER PRIMARY KEY, so
      // only non-PK columns are comparable here; PK nullability is asserted
      // on the Drizzle side above.
      assert.deepEqual(
        pragma.filter((r) => r.pk === 0).map((r) => r.notnull === 1),
        cols.filter((c) => !c[3]).map((c) => c[2]),
        table,
      );
    }
    const nameDefault = (db.sqlite.prepare("PRAGMA table_info(users)").all() as any[])
      .find((r) => r.name === "name").dflt_value;
    assert.equal(nameDefault, "''");
    const userIndexes = db.sqlite.prepare("PRAGMA index_list(users)").all() as any[];
    assert.ok(userIndexes.some((i) => i.unique === 1), "users.email unique index");
    const sessionIndexes = db.sqlite.prepare("PRAGMA index_list(sessions)").all() as any[];
    assert.ok(sessionIndexes.some((i) => i.name === "idx_sessions_user"), "idx_sessions_user");
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

const FULL_MAIL = {
  NODE_ENV: "production",
  FOGRESCUE_RESEND_API_KEY: "re_test_key",
  FOGRESCUE_MAIL_FROM: "FogRescue <reset@example.in>",
  FOGRESCUE_PUBLIC_URL: "https://fogrescue.example.in/",
} as NodeJS.ProcessEnv;

// FR-002: mailer is all-or-none and fail-closed.
test("mailer: config is all-or-none, invalid values fail closed", () => {
  assert.equal(mailerConfigFromEnv(FULL_MAIL).status, "configured");
  assert.equal(mailerConfigFromEnv({} as NodeJS.ProcessEnv).status, "unconfigured");
  for (const key of ["FOGRESCUE_RESEND_API_KEY", "FOGRESCUE_MAIL_FROM", "FOGRESCUE_PUBLIC_URL"]) {
    const env = { ...FULL_MAIL };
    delete env[key];
    const status = mailerConfigFromEnv(env);
    assert.equal(status.status, "partial", key);
    assert.deepEqual(status.status !== "configured" ? status.missing : [], [key]);
  }
  assert.equal(mailerConfigFromEnv({ ...FULL_MAIL, FOGRESCUE_PUBLIC_URL: "not a url" }).status, "partial");
  assert.equal(
    mailerConfigFromEnv({ ...FULL_MAIL, FOGRESCUE_PUBLIC_URL: "http://fogrescue.example.in" }).status,
    "partial",
    "http public URL refused in production",
  );
  assert.equal(mailerConfigFromEnv({ ...FULL_MAIL, FOGRESCUE_MAIL_FROM: "nope" }).status, "partial");
});

test("mailer: sends via Resend only when fully configured (injected fetch)", async () => {
  const calls: Array<{ url: string; init: any }> = [];
  const okFetch = (async (url: any, init: any) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
  }) as typeof fetch;

  const sent = await sendPasswordResetEmail("a@test.in", "tok123", { env: FULL_MAIL, fetchFn: okFetch });
  assert.deepEqual(sent, { sent: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.url, "https://api.resend.com/emails");
  assert.equal(calls[0]!.init.method, "POST");
  assert.equal(calls[0]!.init.headers.authorization, "Bearer re_test_key");
  const body = JSON.parse(calls[0]!.init.body);
  assert.equal(body.from, "FogRescue <reset@example.in>");
  assert.deepEqual(body.to, ["a@test.in"]);
  assert.match(body.text, /https:\/\/fogrescue\.example\.in\/reset\?token=tok123/);

  // Partial and unconfigured: no fetch call at all, warning names the gap
  // but never leaks the token or key.
  for (const env of [{ NODE_ENV: "production" } as NodeJS.ProcessEnv, { ...FULL_MAIL, FOGRESCUE_MAIL_FROM: "" }]) {
    const warnings: string[] = [];
    const result = await sendPasswordResetEmail("a@test.in", "tok123", {
      env,
      fetchFn: okFetch,
      warn: (m) => warnings.push(m),
    });
    assert.equal(result.sent, false);
    assert.equal(calls.length, 1, "fetch must not be called when not fully configured");
    assert.equal(warnings.length, 1);
    assert.doesNotMatch(warnings[0]!, /tok123|re_test_key|a@test\.in/);
  }

  // Provider failure: reported as not sent, still no token/key in the warning.
  const warnings: string[] = [];
  const failed = await sendPasswordResetEmail("a@test.in", "tok123", {
    env: FULL_MAIL,
    fetchFn: (async () => new Response("nope", { status: 403 })) as typeof fetch,
    warn: (m) => warnings.push(m),
  });
  assert.deepEqual(failed, { sent: false, reason: "provider_error" });
  assert.doesNotMatch(warnings[0]!, /tok123|re_test_key/);
  const thrown = await sendPasswordResetEmail("a@test.in", "tok123", {
    env: FULL_MAIL,
    fetchFn: (async () => { throw new Error("down"); }) as typeof fetch,
    warn: () => {},
  });
  assert.deepEqual(thrown, { sent: false, reason: "provider_error" });
});

test("requestReset: production emails the link and never discloses the token", async () => {
  const dir = scratch();
  const db = createDatabase(join(dir, "t.db"));
  try {
    registerUser(db.sqlite, { name: "A", email: "a@test.in", password: "password123" });

    // Fully configured production: email sent, response carries no token,
    // and the emailed token actually resets the password (single use).
    let emailed = "";
    const okFetch = (async (_url: any, init: any) => {
      emailed = JSON.parse(init.body).text;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    const res = await requestReset(db.sqlite, { email: "a@test.in" }, { env: FULL_MAIL, fetchFn: okFetch });
    assert.equal(res.devResetToken, undefined);
    const token = /token=([A-Za-z0-9_-]+)/.exec(emailed)![1]!;
    resetPassword(db.sqlite, { token, password: "newpassword123" });
    assert.throws(() => resetPassword(db.sqlite, { token, password: "anotherpass123" }), /invalid or expired/);

    // Partial config in production: no send, no token disclosure, no new
    // token row, and an honest unavailable message (Task 2) that is the
    // same for existing and unknown accounts.
    const rowsBefore = (db.sqlite.prepare("SELECT COUNT(*) AS n FROM password_resets").get() as any).n;
    let fetchCalled = false;
    const partial = await requestReset(
      db.sqlite,
      { email: "a@test.in" },
      {
        env: { NODE_ENV: "production", FOGRESCUE_RESEND_API_KEY: "re_test_key" } as NodeJS.ProcessEnv,
        fetchFn: (async () => { fetchCalled = true; return new Response("{}"); }) as typeof fetch,
        warn: () => {},
      },
    );
    assert.equal(fetchCalled, false);
    assert.equal(partial.devResetToken, undefined);
    assert.match(partial.message, /not available right now/);
    assert.equal((db.sqlite.prepare("SELECT COUNT(*) AS n FROM password_resets").get() as any).n, rowsBefore);

    // Unknown account: same generic message, no mail attempted.
    const unknown = await requestReset(db.sqlite, { email: "nobody@test.in" }, { env: FULL_MAIL, fetchFn: okFetch });
    assert.equal(unknown.message, res.message);
    assert.equal(unknown.devResetToken, undefined);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

// FR-001/FR-016 adjacent guard: security headers + minimal healthz.
test("healthz is minimal and security headers are present", async () => {
  const dir = scratch();
  const db = createDatabase(join(dir, "t.db"));
  const server = createFogRescueServer(db);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    const h = await fetch(`${base}/healthz`);
    assert.equal(h.status, 200);
    assert.deepEqual(await h.json(), { ok: true });
    assert.equal(h.headers.get("x-content-type-options"), "nosniff");
    assert.equal(h.headers.get("x-frame-options"), "DENY");
    assert.equal(h.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.match(h.headers.get("permissions-policy") ?? "", /camera=\(\)/);
    const csp = h.headers.get("content-security-policy") ?? "";
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(h.headers.get("cache-control"), "no-store");
    // Auth JSON responses carry the same headers.
    const me = await fetch(`${base}/auth/me`);
    assert.equal(me.headers.get("x-frame-options"), "DENY");
    assert.match(me.headers.get("content-security-policy") ?? "", /default-src 'self'/);
  } finally {
    await new Promise<void>((res, rej) => server.close((e) => (e ? rej(e) : res())));
    rmSync(dir, { recursive: true, force: true });
  }
});
