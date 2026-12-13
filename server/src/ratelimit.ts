// Atomic auth rate limiting (code-level verification, 13 Dec 2026).
// Previously /auth/* had NO limiter: login, register, forgot and reset
// could be hammered concurrently. Every attempt is recorded and counted
// in ONE synchronous SQLite statement (INSERT ... SELECT ... WHERE count
// < limit), so concurrent requests cannot all pass a check-then-insert
// race — DatabaseSync executes each statement atomically in-process.
// Buckets are SHA-256 hashes of kind+identifier; raw emails/IPs are not
// stored. Limits are per email+IP (login) etc. so shared CGNAT IPs do
// not lock out strangers, plus a loose per-IP ceiling.
import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");

/** Record one attempt iff under limit. Returns true when allowed. */
export function allowAttempt(
  db: DatabaseSync,
  kind: string,
  identifier: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): boolean {
  const bucket = hash(`${kind}:${identifier}`);
  const r = db
    .prepare(
      `INSERT INTO auth_attempts(bucket_hash, kind, created_at)
       SELECT ?, ?, ?
       WHERE (SELECT COUNT(*) FROM auth_attempts WHERE bucket_hash=? AND created_at>=?) < ?`,
    )
    .run(bucket, kind, now, bucket, now - windowMs, limit);
  // Opportunistic sweep so the table cannot grow unbounded.
  if (Math.random() < 0.02)
    db.prepare("DELETE FROM auth_attempts WHERE created_at < ?").run(now - 86_400_000);
  return Number(r.changes) === 1;
}

export const AUTH_LIMITS = {
  loginPerEmailIp: { limit: 10, windowMs: 15 * 60_000 },
  loginPerIp: { limit: 60, windowMs: 15 * 60_000 },
  registerPerIp: { limit: 10, windowMs: 3_600_000 },
  forgotPerEmail: { limit: 5, windowMs: 3_600_000 },
  forgotPerIp: { limit: 20, windowMs: 3_600_000 },
  resetPerIp: { limit: 10, windowMs: 15 * 60_000 },
} as const;
