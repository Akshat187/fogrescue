import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { mailConfigured, sendPasswordResetEmail, type SendResetDeps } from "./mailer.js";

export interface SessionUser { id: number; email: string; name: string }
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export function hashPassword(pw: string): string {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64")}$${scryptSync(pw, salt, 64).toString("base64")}`;
}
export function verifyPassword(pw: string, stored: string): boolean {
  const [, saltB64, hashB64] = stored.split("$");
  if (!saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = scryptSync(pw, Buffer.from(saltB64, "base64"), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
const normEmail = (e: unknown) => String(e ?? "").trim().toLowerCase();
function validEmail(e: string) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 150; }

export function registerUser(db: DatabaseSync, body: any): SessionUser {
  const email = normEmail(body?.email), name = String(body?.name ?? "").trim().slice(0, 80), pw = String(body?.password ?? "");
  if (!validEmail(email)) throw new Error("Enter a valid email address.");
  if (pw.length < 8) throw new Error("Password must be at least 8 characters.");
  if (db.prepare("SELECT id FROM users WHERE email=?").get(email)) throw new Error("An account with this email already exists. Please log in.");
  const r = db.prepare("INSERT INTO users(email,name,password_hash,created_at) VALUES(?,?,?,?)").run(email, name, hashPassword(pw), Date.now());
  return { id: Number(r.lastInsertRowid), email, name };
}
export function loginUser(db: DatabaseSync, body: any): SessionUser {
  const email = normEmail(body?.email), pw = String(body?.password ?? "");
  const row = db.prepare("SELECT id,email,name,password_hash FROM users WHERE email=?").get(email) as any;
  if (!row || !verifyPassword(pw, row.password_hash)) throw new Error("Email or password is incorrect.");
  return { id: row.id, email: row.email, name: row.name };
}
/** Password re-confirmation for sensitive account actions (delete account). */
export function verifyUserPassword(db: DatabaseSync, userId: number, password: string): boolean {
  const row = db.prepare("SELECT password_hash FROM users WHERE id=?").get(userId) as any;
  return Boolean(row) && verifyPassword(password, row.password_hash);
}
export function createSession(db: DatabaseSync, userId: number): string {
  const token = randomBytes(32).toString("base64url");
  db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)")
    .run(sha(token), userId, Date.now() + 30 * 864e5, Date.now());
  return token;
}
export function userFromCookie(db: DatabaseSync, cookie: string | undefined): SessionUser | null {
  const m = /(?:^|;\s*)fogrescue_session=([^;]+)/.exec(cookie ?? "");
  if (!m) return null;
  const row = db.prepare(
    "SELECT u.id,u.email,u.name FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?",
  ).get(sha(decodeURIComponent(m[1]!)), Date.now()) as any;
  return row ? { id: row.id, email: row.email, name: row.name } : null;
}
export function destroySession(db: DatabaseSync, cookie: string | undefined): void {
  const m = /(?:^|;\s*)fogrescue_session=([^;]+)/.exec(cookie ?? "");
  if (m) db.prepare("DELETE FROM sessions WHERE token_hash=?").run(sha(decodeURIComponent(m[1]!)));
}
export const REGISTRATION_UNAVAILABLE_MESSAGE =
  "New accounts are paused because password-reset email is not available yet. You can still check your rights without an account, and existing accounts can still log in.";
export const RESET_UNAVAILABLE_MESSAGE =
  "Password-reset email is not available right now, so no new reset link can be sent. If you already have a reset link, it can still be used before it expires.";
export const RESET_REQUESTED_MESSAGE =
  "If an account exists for that email, we will try to email a password-reset link. Delivery can be delayed or fail, so check your spam folder and try again later if it does not arrive.";

/** Enumeration-safe forgot-password response for the current mail state:
 * identical whether or not the account exists, and never promises that
 * an email was sent. */
export function forgotResponseMessage(env: NodeJS.ProcessEnv = process.env): string {
  return env.NODE_ENV === "production" && !mailConfigured(env)
    ? RESET_UNAVAILABLE_MESSAGE
    : RESET_REQUESTED_MESSAGE;
}

/**
 * Always returns the same generic message (no account enumeration). The
 * reset link is emailed via Resend when the mailer env is fully configured
 * (server/src/mailer.ts, all-or-none, fail-closed). In production with
 * mail unconfigured/partial, new reset requests are rejected before any
 * token row is created (existing valid tokens still redeem via
 * resetPassword). The token is NEVER disclosed in production. In local
 * dev (NODE_ENV !== "production") with no mail sent, the token is
 * returned so the flow stays testable.
 */
export async function requestReset(
  db: DatabaseSync,
  body: any,
  deps: SendResetDeps = {},
): Promise<{ message: string; devResetToken?: string }> {
  const env = deps.env ?? process.env;
  const message = forgotResponseMessage(env);
  if (env.NODE_ENV === "production" && !mailConfigured(env)) return { message };
  const email = normEmail(body?.email);
  const row = db.prepare("SELECT id FROM users WHERE email=?").get(email) as any;
  if (!row) return { message };
  const token = randomBytes(32).toString("base64url");
  db.prepare("INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES(?,?,?)").run(sha(token), row.id, Date.now() + 3600e3);
  const result = await sendPasswordResetEmail(email, token, deps);
  if (!result.sent && env.NODE_ENV !== "production")
    return { message, devResetToken: token };
  return { message };
}
export function resetPassword(db: DatabaseSync, body: any): void {
  const token = String(body?.token ?? ""), pw = String(body?.password ?? "");
  if (pw.length < 8) throw new Error("Password must be at least 8 characters.");
  const row = db.prepare("SELECT user_id,expires_at,used_at FROM password_resets WHERE token_hash=?").get(sha(token)) as any;
  if (!row || row.used_at || row.expires_at < Date.now()) throw new Error("This reset link is invalid or expired. Request a new one.");
  db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(hashPassword(pw), row.user_id);
  db.prepare("UPDATE password_resets SET used_at=? WHERE token_hash=?").run(Date.now(), sha(token));
  db.prepare("DELETE FROM sessions WHERE user_id=?").run(row.user_id);
}
export function sessionCookie(token: string, secure: boolean): string {
  return `fogrescue_session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${30 * 86400}${secure ? "; Secure" : ""}`;
}
export const clearCookie = (secure: boolean) =>
  `fogrescue_session=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0${secure ? "; Secure" : ""}`;
