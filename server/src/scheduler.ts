// Phase 1: in-server scheduler — encrypted off-site backup every 6 hours
// (Backblaze B2 / any S3-compatible store) + daily retention purge, so the
// operator does not need a separate Railway cron service.
//
// Fail-closed rules:
// - Backups run ONLY when fully configured: FOGRESCUE_BACKUP_KEY plus all
//   four FOGRESCUE_BACKUP_S3_* variables. Partial config never schedules,
//   never uploads plaintext, and is reported in /healthz + startup logs.
// - FOGRESCUE_BACKUP_SCHEDULE=off disables; =on with incomplete config is
//   refused (reported, not silently ignored). Unset = auto (on iff full).
// - FOGRESCUE_BACKUP_INTERVAL_HOURS overrides 6 (clamped 1..24).
// - A failing backup/purge logs and retries next interval; it never takes
//   the web server down. Overlapping runs are skipped.
export type BackupScheduleConfig = {
  enabled: boolean;
  intervalHours: number;
  reason: string;
};

const S3_VARS = [
  "FOGRESCUE_BACKUP_S3_ENDPOINT",
  "FOGRESCUE_BACKUP_S3_BUCKET",
  "FOGRESCUE_BACKUP_S3_ACCESS_KEY_ID",
  "FOGRESCUE_BACKUP_S3_SECRET_ACCESS_KEY",
] as const;

export function backupScheduleConfig(env: NodeJS.ProcessEnv = process.env): BackupScheduleConfig {
  const hoursRaw = Number(env.FOGRESCUE_BACKUP_INTERVAL_HOURS);
  const intervalHours = Number.isFinite(hoursRaw) && hoursRaw > 0 ? Math.min(24, Math.max(1, hoursRaw)) : 6;
  const mode = (env.FOGRESCUE_BACKUP_SCHEDULE ?? "").trim().toLowerCase();
  if (mode === "off" || mode === "0" || mode === "false")
    return { enabled: false, intervalHours, reason: "disabled by FOGRESCUE_BACKUP_SCHEDULE=off" };
  const missing = [
    ...(env.FOGRESCUE_BACKUP_KEY?.trim() ? [] : ["FOGRESCUE_BACKUP_KEY"]),
    ...S3_VARS.filter((v) => !env[v]?.trim()),
  ];
  if (missing.length > 0)
    return {
      enabled: false,
      intervalHours,
      reason: `not configured (missing ${missing.join(", ")}); refusing to schedule unencrypted or partial backups`,
    };
  return { enabled: true, intervalHours, reason: `encrypted off-site backup every ${intervalHours}h` };
}

export type SchedulerStatus = {
  backup: BackupScheduleConfig & { lastOkAt: string | null; lastError: string | null; runs: number };
  purge: { enabled: boolean; lastOkAt: string | null; lastError: string | null; runs: number };
};

export function startScheduler(opts: {
  runBackup: () => Promise<unknown>;
  runPurge: () => Promise<unknown>;
  env?: NodeJS.ProcessEnv;
  log?: (msg: string) => void;
  /** Test seam only; production defaults 60s/120s. */
  firstBackupDelayMs?: number;
  firstPurgeDelayMs?: number;
}): { status: () => SchedulerStatus; stop: () => void } {
  const env = opts.env ?? process.env;
  const log = opts.log ?? console.log;
  const cfg = backupScheduleConfig(env);
  const purgeEnabled = (env.FOGRESCUE_PURGE_SCHEDULE ?? "").trim().toLowerCase() !== "off";
  const status: SchedulerStatus = {
    backup: { ...cfg, lastOkAt: null, lastError: null, runs: 0 },
    purge: { enabled: purgeEnabled, lastOkAt: null, lastError: null, runs: 0 },
  };
  log(`FogRescue backup schedule: ${cfg.enabled ? cfg.reason : `OFF — ${cfg.reason}`}.`);
  log(`FogRescue retention purge schedule: ${purgeEnabled ? "daily" : "OFF (FOGRESCUE_PURGE_SCHEDULE=off)"}.`);
  const timers: ReturnType<typeof setInterval>[] = [];
  const timeouts: ReturnType<typeof setTimeout>[] = [];
  let stopped = false;
  let backupBusy = false;
  let purgeBusy = false;
  const tickBackup = async () => {
    if (backupBusy) return;
    backupBusy = true;
    try {
      await opts.runBackup();
      status.backup.runs++;
      status.backup.lastOkAt = new Date().toISOString();
      status.backup.lastError = null;
      log("FogRescue scheduled backup complete.");
    } catch (e) {
      status.backup.lastError = e instanceof Error ? e.message : String(e);
      console.error("FogRescue scheduled backup FAILED (will retry next interval):", status.backup.lastError);
    } finally { backupBusy = false; }
  };
  const tickPurge = async () => {
    if (purgeBusy) return;
    purgeBusy = true;
    try {
      await opts.runPurge();
      status.purge.runs++;
      status.purge.lastOkAt = new Date().toISOString();
      status.purge.lastError = null;
    } catch (e) {
      status.purge.lastError = e instanceof Error ? e.message : String(e);
      console.error("FogRescue scheduled purge FAILED:", status.purge.lastError);
    } finally { purgeBusy = false; }
  };
  if (cfg.enabled) {
    // First run shortly after boot (catches up after deploys), then q6h.
    const first = setTimeout(() => { if (!stopped) void tickBackup(); }, opts.firstBackupDelayMs ?? 60_000);
    first.unref?.();
    timeouts.push(first);
    const t = setInterval(() => void tickBackup(), cfg.intervalHours * 3_600_000);
    t.unref?.();
    timers.push(t);
  }
  if (purgeEnabled) {
    const first = setTimeout(() => { if (!stopped) void tickPurge(); }, opts.firstPurgeDelayMs ?? 120_000);
    first.unref?.();
    timeouts.push(first);
    const t = setInterval(() => void tickPurge(), 24 * 3_600_000);
    t.unref?.();
    timers.push(t);
  }
  return { status: () => status, stop: () => { stopped = true; timers.forEach(clearInterval); timeouts.forEach(clearTimeout); } };
}
