// Round 4: database backup CLI — the off-Railway safety net.
//
//   npm run build && npm run backup            # local snapshot + verify
//   npm run backup -- --verify <file>          # restore-test a snapshot
//
// Behaviour, fail-closed by design:
// - Always writes a consistent SQLite snapshot (VACUUM INTO) and verifies
//   it (PRAGMA integrity_check + table counts) before reporting success.
// - If FOGRESCUE_BACKUP_KEY is set (base64, 32 bytes) the snapshot is
//   AES-256-GCM encrypted (.enc) and the plaintext is deleted.
// - Off-site upload to any S3-compatible store (AWS S3, Cloudflare R2,
//   Backblaze B2…) happens ONLY when all of FOGRESCUE_BACKUP_S3_ENDPOINT,
//   _BUCKET, _ACCESS_KEY_ID, _SECRET_ACCESS_KEY are set — and only for an
//   encrypted snapshot. Partial config or plaintext upload = hard error,
//   never a silent skip. The operator supplies their own storage account;
//   FogRescue ships no credentials.
// - Local snapshots older than FOGRESCUE_BACKUP_KEEP_DAYS (default 30)
//   in the backup directory are pruned after a successful run.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function backupKey(): Buffer | null {
  const raw = process.env.FOGRESCUE_BACKUP_KEY?.trim();
  if (!raw) return null;
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("FOGRESCUE_BACKUP_KEY must be base64 for exactly 32 bytes (openssl rand -base64 32).");
  return key;
}

export function encryptSnapshot(plain: Buffer, key: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plain), cipher.final(), cipher.getAuthTag()]);
  return Buffer.concat([Buffer.from("FRBK1"), iv, ct]);
}

export function decryptSnapshot(blob: Buffer, key: Buffer): Buffer {
  if (blob.subarray(0, 5).toString() !== "FRBK1") throw new Error("Not a FogRescue encrypted backup (bad header).");
  const iv = blob.subarray(5, 17);
  const tag = blob.subarray(blob.length - 16);
  const ct = blob.subarray(17, blob.length - 16);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

/** Opens a snapshot file and proves it is a healthy FogRescue database. */
export function verifySnapshotFile(path: string): { integrity: string; cases: number; events: number } {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const integrity = (db.prepare("PRAGMA integrity_check").get() as { integrity_check: string }).integrity_check;
    if (integrity !== "ok") throw new Error(`integrity_check failed: ${integrity}`);
    const cases = (db.prepare("SELECT COUNT(*) AS n FROM cases").get() as { n: number }).n;
    const events = (db.prepare("SELECT COUNT(*) AS n FROM case_events").get() as { n: number }).n;
    return { integrity, cases, events };
  } finally {
    db.close();
  }
}

export type S3Config = { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string; region: string; prefix: string };

export function s3ConfigFromEnv(env: NodeJS.ProcessEnv = process.env): S3Config | null {
  const fields = {
    endpoint: env.FOGRESCUE_BACKUP_S3_ENDPOINT?.trim(),
    bucket: env.FOGRESCUE_BACKUP_S3_BUCKET?.trim(),
    accessKeyId: env.FOGRESCUE_BACKUP_S3_ACCESS_KEY_ID?.trim(),
    secretAccessKey: env.FOGRESCUE_BACKUP_S3_SECRET_ACCESS_KEY?.trim(),
  };
  const present = Object.values(fields).filter(Boolean).length;
  if (present === 0) return null;
  if (present < 4)
    throw new Error(
      "Partial S3 backup config: set all of FOGRESCUE_BACKUP_S3_ENDPOINT, _BUCKET, _ACCESS_KEY_ID, _SECRET_ACCESS_KEY, or none. Refusing to guess.",
    );
  return {
    endpoint: fields.endpoint!.replace(/\/$/, ""),
    bucket: fields.bucket!,
    accessKeyId: fields.accessKeyId!,
    secretAccessKey: fields.secretAccessKey!,
    region: env.FOGRESCUE_BACKUP_S3_REGION?.trim() || "auto",
    prefix: (env.FOGRESCUE_BACKUP_S3_PREFIX?.trim() || "fogrescue/").replace(/^\//, ""),
  };
}

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

/** SigV4-signed PUT to an S3-compatible endpoint (path-style). */
export async function uploadToS3(cfg: S3Config, objectKey: string, body: Buffer): Promise<string> {
  const url = new URL(`${cfg.endpoint}/${cfg.bucket}/${objectKey.split("/").map(encodeURIComponent).join("/")}`);
  const now = new Date();
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = createHash("sha256").update(body).digest("hex");
  const headers: Record<string, string> = {
    host: url.host,
    "x-amz-content-sha256": payloadHash,
    "x-amz-date": amzDate,
  };
  const signedHeaders = Object.keys(headers).sort().join(";");
  const canonical = [
    "PUT",
    url.pathname,
    "",
    Object.keys(headers).sort().map((k) => `${k}:${headers[k]}\n`).join(""),
    signedHeaders,
    payloadHash,
  ].join("\n");
  const scope = `${dateStamp}/${cfg.region}/s3/aws4_request`;
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, createHash("sha256").update(canonical).digest("hex")].join("\n");
  const signingKey = hmac(hmac(hmac(hmac(`AWS4${cfg.secretAccessKey}`, dateStamp), cfg.region), "s3"), "aws4_request");
  const signature = createHmac("sha256", signingKey).update(stringToSign).digest("hex");
  const response = await fetch(url, {
    method: "PUT",
    headers: {
      ...headers,
      authorization: `AWS4-HMAC-SHA256 Credential=${cfg.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
      "content-type": "application/octet-stream",
    },
    body: new Uint8Array(body),
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error(`Backup upload failed: HTTP ${response.status} ${await response.text().catch(() => "")}`.trim());
  return url.toString();
}

export type BackupResult = { file: string; encrypted: boolean; uploadedTo: string | null; cases: number; events: number; pruned: number };

export async function runBackup(opts: { dbPath?: string; dir?: string; now?: Date } = {}): Promise<BackupResult> {
  const dbPath = opts.dbPath ?? process.env.FOGRESCUE_DB_PATH ?? "data/fogrescue.db";
  if (!existsSync(dbPath)) throw new Error(`Database not found at ${dbPath} — nothing to back up.`);
  // Validate ALL config before any plaintext snapshot exists on disk:
  // a bad key / partial S3 / upload-without-key must fail with zero files.
  const key = backupKey();
  const s3 = s3ConfigFromEnv();
  if (s3 && !key)
    throw new Error(
      "Refusing to upload an unencrypted backup containing passenger data. Set FOGRESCUE_BACKUP_KEY (openssl rand -base64 32) first.",
    );
  const dir = resolve(opts.dir ?? process.env.FOGRESCUE_BACKUP_DIR ?? "backups");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { chmodSync(dir, 0o700); } catch { /* best effort on exotic fs */ }
  const stamp = (opts.now ?? new Date()).toISOString().replace(/[:.]/g, "-");
  const plainPath = join(dir, `fogrescue-${stamp}.db`);
  let file = plainPath;
  let encrypted = false;
  let verified: { integrity: string; cases: number; events: number };
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      db.exec("PRAGMA busy_timeout = 5000;");
      db.prepare("VACUUM INTO ?").run(plainPath);
    } finally {
      db.close();
    }
    try { chmodSync(plainPath, 0o600); } catch { /* best effort */ }
    // Prove the snapshot restores before anything else happens.
    verified = verifySnapshotFile(plainPath);
    if (key) {
      const encPath = `${plainPath}.enc`;
      try {
        writeFileSync(encPath, encryptSnapshot(readFileSync(plainPath), key), { mode: 0o600 });
        // Restore-test the encrypted copy too: decrypt and re-verify.
        const roundTrip = join(dir, `.verify-${stamp}-${randomBytes(6).toString("hex")}.db`);
        try {
          writeFileSync(roundTrip, decryptSnapshot(readFileSync(encPath), key), { mode: 0o600 });
          verifySnapshotFile(roundTrip);
        } finally {
          rmSync(roundTrip, { force: true });
        }
      } catch (e) {
        // A failed encrypt/verify must not leave a partial or unverified
        // .enc behind for an operator (or the scheduler) to trust later.
        rmSync(encPath, { force: true });
        throw e;
      }
      file = encPath;
      encrypted = true;
    }
  } finally {
    // Plaintext cleanup on EVERY path when encryption is configured —
    // success, verify failure, encrypt failure alike. (No key = the
    // plaintext file IS the deliberate local backup, mode 0600 above.)
    if (key) rmSync(plainPath, { force: true });
  }

  let uploadedTo: string | null = null;
  if (s3) uploadedTo = await uploadToS3(s3, `${s3.prefix}${basename(file)}`, readFileSync(file));

  const keepDays = Number(process.env.FOGRESCUE_BACKUP_KEEP_DAYS ?? 30);
  let pruned = 0;
  if (Number.isFinite(keepDays) && keepDays > 0) {
    const cutoff = Date.now() - keepDays * 86_400_000;
    for (const name of readdirSync(dir)) {
      if (!name.startsWith("fogrescue-") && !name.startsWith(".verify-") && !name.startsWith(".restore-test-")) continue;
      const p = join(dir, name);
      if (p !== file && statSync(p).mtimeMs < cutoff) {
        rmSync(p, { force: true });
        pruned++;
      }
    }
  }
  return { file, encrypted, uploadedTo, cases: verified.cases, events: verified.events, pruned };
}

/** Restore test: decrypt if needed, verify, report counts. Never writes to the live DB. */
export function verifyBackup(path: string): { cases: number; events: number; encrypted: boolean } {
  if (!existsSync(path)) throw new Error(`Backup file not found: ${path}`);
  if (!path.endsWith(".enc")) {
    const v = verifySnapshotFile(path);
    return { cases: v.cases, events: v.events, encrypted: false };
  }
  const key = backupKey();
  if (!key) throw new Error("Encrypted backup: set FOGRESCUE_BACKUP_KEY to verify/restore it.");
  const tmp = join(dirname(resolve(path)), `.restore-test-${randomBytes(8).toString("hex")}.db`);
  try {
    writeFileSync(tmp, decryptSnapshot(readFileSync(path), key), { mode: 0o600 });
    const v = verifySnapshotFile(tmp);
    return { cases: v.cases, events: v.events, encrypted: true };
  } finally {
    rmSync(tmp, { force: true });
  }
}

/**
 * Full restore (code-level verification, 13 Dec 2026): decrypt if needed,
 * verify integrity, and write the database to `destPath` (mode 0600).
 * Refuses to overwrite an existing file — restoring over a live DB is an
 * operator decision made explicitly, never a default. Returns the same
 * counts verifyBackup reports, proven against the restored file itself.
 */
export function restoreBackupTo(path: string, destPath: string): { cases: number; events: number; encrypted: boolean } {
  if (!existsSync(path)) throw new Error(`Backup file not found: ${path}`);
  if (existsSync(destPath)) throw new Error(`Refusing to overwrite existing file: ${destPath}`);
  const encrypted = path.endsWith(".enc");
  let plain: Buffer;
  if (encrypted) {
    const key = backupKey();
    if (!key) throw new Error("Encrypted backup: set FOGRESCUE_BACKUP_KEY to restore it.");
    plain = decryptSnapshot(readFileSync(path), key);
  } else {
    plain = readFileSync(path);
  }
  writeFileSync(destPath, plain, { mode: 0o600 });
  try {
    const v = verifySnapshotFile(destPath);
    return { cases: v.cases, events: v.events, encrypted };
  } catch (e) {
    // Never leave a corrupt restore behind.
    rmSync(destPath, { force: true });
    throw e;
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const verifyIdx = process.argv.indexOf("--verify");
  const restoreIdx = process.argv.indexOf("--restore");
  const work =
    restoreIdx >= 0
      ? Promise.resolve().then(() => {
          const target = process.argv[restoreIdx + 1];
          const dest = process.argv[restoreIdx + 2];
          if (!target || !dest) throw new Error("Usage: npm run backup -- --restore <backup-file> <dest-db-path>");
          const r = restoreBackupTo(target, dest);
          console.log(`Restore OK: ${target} -> ${dest} (${r.encrypted ? "encrypted, " : ""}${r.cases} case(s), ${r.events} timeline event(s), integrity ok).`);
        })
      : verifyIdx >= 0
      ? Promise.resolve().then(() => {
          const target = process.argv[verifyIdx + 1];
          if (!target) throw new Error("Usage: npm run backup -- --verify <backup-file>");
          const r = verifyBackup(target);
          console.log(`Restore test OK: ${target} (${r.encrypted ? "encrypted, " : ""}${r.cases} case(s), ${r.events} timeline event(s), integrity ok).`);
        })
      : runBackup().then((r) => {
          console.log(
            `FogRescue backup complete: ${r.file} (${r.encrypted ? "encrypted, " : "PLAINTEXT — set FOGRESCUE_BACKUP_KEY, "}${r.cases} case(s), integrity ok${r.uploadedTo ? `, uploaded to ${r.uploadedTo}` : ", local only — set FOGRESCUE_BACKUP_S3_* for off-site"}${r.pruned ? `, pruned ${r.pruned} old` : ""}).`,
          );
        });
  work.catch((error) => {
    console.error("FogRescue backup failed.", error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
