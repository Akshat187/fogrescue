// Admin observability: counts and config booleans ONLY. No secrets, no
// personal data, no case contents, no emails, no PNRs — this payload is safe
// to show the site owner and to keep in a monitoring dashboard. Access is
// gated by the admin-token header in index.ts (fail-closed); every allowed
// access is audit-logged as a privacy-safe app_events row (kind + time only).
import type { DatabaseSync } from "node:sqlite";
import { retentionDays } from "./deadlines.js";
import { flightProviderConfig } from "./intelligence.js";
import { mailerConfigFromEnv } from "./mailer.js";
import { RULES_VERIFIED_ON, RULES_VERSION } from "./rules.js";
import { backupScheduleConfig, type SchedulerStatus } from "./scheduler.js";

export type Metrics = ReturnType<typeof collectMetrics>;

function count(sqlite: DatabaseSync, sql: string, ...params: Array<string | number>): number {
  const row = sqlite.prepare(sql).get(...params) as { n: number } | undefined;
  return row?.n ?? 0;
}

export function collectMetrics(
  sqlite: DatabaseSync,
  opts: {
    schedulerStatus?: SchedulerStatus | null;
    env?: NodeJS.ProcessEnv;
    uptimeSeconds?: number;
    now?: number;
    aiCaps?: { dailyTotal: number; featureHourly: number; clientHourly: number };
    pnrEncryption?: "enabled" | "disabled" | "invalid";
  } = {},
) {
  const env = opts.env ?? process.env;
  const now = opts.now ?? Date.now();
  const dayAgo = now - 86_400_000;
  const weekAgo = now - 7 * 86_400_000;
  const backupCfg = backupScheduleConfig(env);
  const sched = opts.schedulerStatus ?? null;
  const casesByStatus = (
    sqlite.prepare("SELECT status, COUNT(*) AS n FROM cases GROUP BY status ORDER BY n DESC").all() as Array<{ status: string; n: number }>
  ).map((r) => ({ status: r.status, count: r.n }));
  const events7d = (
    sqlite
      .prepare("SELECT kind, COUNT(*) AS n FROM app_events WHERE created_at >= ? GROUP BY kind ORDER BY n DESC")
      .all(weekAgo) as Array<{ kind: string; n: number }>
  ).map((r) => ({ kind: r.kind, count: r.n }));
  return {
    ok: true as const,
    generatedAt: new Date(now).toISOString(),
    uptimeSeconds: Math.max(0, Math.floor(opts.uptimeSeconds ?? process.uptime())),
    rulesVersion: RULES_VERSION,
    rulesVerifiedOn: RULES_VERIFIED_ON,
    counts: {
      cases: count(sqlite, "SELECT COUNT(*) AS n FROM cases"),
      casesByStatus,
      users: count(sqlite, "SELECT COUNT(*) AS n FROM users"),
      notifications: count(sqlite, "SELECT COUNT(*) AS n FROM notifications"),
      notificationsUnread: count(sqlite, "SELECT COUNT(*) AS n FROM notifications WHERE read_at IS NULL"),
      caseEvents: count(sqlite, "SELECT COUNT(*) AS n FROM case_events"),
      appEvents: count(sqlite, "SELECT COUNT(*) AS n FROM app_events"),
      appEvents7d: events7d.reduce((n, e) => n + e.count, 0),
      events7d,
      issueReports: count(sqlite, "SELECT COUNT(*) AS n FROM issue_reports"),
      issueReports7d: count(sqlite, "SELECT COUNT(*) AS n FROM issue_reports WHERE created_at >= ?", weekAgo),
      sessionsActive: count(sqlite, "SELECT COUNT(*) AS n FROM sessions WHERE expires_at > ?", now),
      adminAccess7d: count(
        sqlite,
        "SELECT COUNT(*) AS n FROM app_events WHERE created_at >= ? AND kind IN ('admin_metrics_access','admin_stats_access')",
        weekAgo,
      ),
    },
    ai: {
      callsToday: count(sqlite, "SELECT COUNT(*) AS n FROM ai_calls WHERE created_at >= ?", dayAgo),
      calls7d: count(sqlite, "SELECT COUNT(*) AS n FROM ai_calls WHERE created_at >= ?", weekAgo),
      callsTotal: count(sqlite, "SELECT COUNT(*) AS n FROM ai_calls"),
      dailyCap: opts.aiCaps?.dailyTotal ?? null,
      featureHourlyCap: opts.aiCaps?.featureHourly ?? null,
      clientHourlyCap: opts.aiCaps?.clientHourly ?? null,
    },
    // Booleans/status only — never the configured values themselves.
    config: {
      adminConfigured: Boolean(env.FOGRESCUE_ADMIN_TOKEN?.trim()),
      pnrEncryption: opts.pnrEncryption ?? (env.FOGRESCUE_PNR_KEY?.trim() ? "enabled" : "disabled"),
      backupConfigured: backupCfg.enabled,
      backupScheduleEnabled: sched ? sched.backup.enabled : backupCfg.enabled,
      purgeScheduleEnabled: sched ? sched.purge.enabled : (env.FOGRESCUE_PURGE_SCHEDULE ?? "").trim().toLowerCase() !== "off",
      mailConfigured: mailerConfigFromEnv(env).status === "configured",
      flightProviderConfigured: flightProviderConfig(env) !== null,
      inferenceConfigured: Boolean(env.INFERENCE_API_KEY?.trim() && env.INFERENCE_MODEL?.trim()),
      retentionDays: retentionDays(env),
    },
    scheduler: {
      backupEnabled: sched ? sched.backup.enabled : backupCfg.enabled,
      purgeEnabled: sched ? sched.purge.enabled : (env.FOGRESCUE_PURGE_SCHEDULE ?? "").trim().toLowerCase() !== "off",
      backupRuns: sched?.backup.runs ?? null,
      purgeRuns: sched?.purge.runs ?? null,
      backupLastOkAt: sched?.backup.lastOkAt ?? null,
      purgeLastOkAt: sched?.purge.lastOkAt ?? null,
      // Error presence only; the message could name paths/config, so it
      // stays in server logs, not in this payload.
      backupHasError: sched ? sched.backup.lastError !== null : null,
      purgeHasError: sched ? sched.purge.lastError !== null : null,
    },
  };
}

/** Audit trail for admin access: kind + timestamp only, no identity/PII. */
export function logAdminAccess(sqlite: DatabaseSync, kind: "admin_metrics_access" | "admin_stats_access"): void {
  try {
    sqlite.prepare("INSERT INTO app_events(kind, created_at) VALUES(?, ?)").run(kind, Date.now());
  } catch {
    // Audit logging must never break the admin view itself.
  }
}
