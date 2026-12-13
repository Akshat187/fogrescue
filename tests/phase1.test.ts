import { test } from "node:test";
import assert from "node:assert/strict";
import { backupScheduleConfig } from "../server/src/scheduler.ts";
import { retentionDays, purgeDateFor } from "../server/src/deadlines.ts";
import { contactsNextVerifyDue, contactsStale, AIRLINE_CONTACTS } from "../server/src/nodal.ts";
import { aiLimits } from "../server/src/actions.ts";

const FULL = {
  FOGRESCUE_BACKUP_KEY: "x",
  FOGRESCUE_BACKUP_S3_ENDPOINT: "https://s3.us-west-004.backblazeb2.com",
  FOGRESCUE_BACKUP_S3_BUCKET: "b", FOGRESCUE_BACKUP_S3_ACCESS_KEY_ID: "k",
  FOGRESCUE_BACKUP_S3_SECRET_ACCESS_KEY: "s",
} as NodeJS.ProcessEnv;

test("backup schedule: q6h only when fully configured (fail-closed)", () => {
  assert.equal(backupScheduleConfig(FULL).enabled, true);
  assert.equal(backupScheduleConfig(FULL).intervalHours, 6);
  assert.equal(backupScheduleConfig({} as NodeJS.ProcessEnv).enabled, false);
  const partial = { ...FULL }; delete partial.FOGRESCUE_BACKUP_KEY;
  const c = backupScheduleConfig(partial);
  assert.equal(c.enabled, false); assert.match(c.reason, /FOGRESCUE_BACKUP_KEY/);
  assert.equal(backupScheduleConfig({ ...FULL, FOGRESCUE_BACKUP_SCHEDULE: "off" }).enabled, false);
  assert.equal(backupScheduleConfig({ ...FULL, FOGRESCUE_BACKUP_INTERVAL_HOURS: "99" }).intervalHours, 24);
});

test("retention: 90-day option, clamped, invalid falls back to 180", () => {
  assert.equal(retentionDays({} as NodeJS.ProcessEnv), 180);
  assert.equal(retentionDays({ FOGRESCUE_RETENTION_DAYS: "90" } as NodeJS.ProcessEnv), 90);
  assert.equal(retentionDays({ FOGRESCUE_RETENTION_DAYS: "1" } as NodeJS.ProcessEnv), 30);
  assert.equal(retentionDays({ FOGRESCUE_RETENTION_DAYS: "9999" } as NodeJS.ProcessEnv), 365);
  assert.equal(retentionDays({ FOGRESCUE_RETENTION_DAYS: "abc" } as NodeJS.ProcessEnv), 180);
  process.env.FOGRESCUE_RETENTION_DAYS = "90";
  try {
    const d = purgeDateFor({ status: "resolved", updatedAt: new Date("2026-01-01T00:00:00Z") });
    assert.equal(d?.toISOString().slice(0, 10), "2026-04-01");
  } finally { delete process.env.FOGRESCUE_RETENTION_DAYS; }
});

test("nodal contacts: last_verified + quarterly due date", () => {
  for (const c of AIRLINE_CONTACTS) assert.match(c.lastVerified, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(contactsNextVerifyDue(AIRLINE_CONTACTS[0]!), "2027-03-12");
  assert.equal(contactsStale(AIRLINE_CONTACTS[0]!, new Date("2027-03-12T00:00:00Z")), false);
  assert.equal(contactsStale(AIRLINE_CONTACTS[0]!, new Date("2027-03-13T00:00:00Z")), true);
});

test("AI limits tightened; env can only lower ceilings", () => {
  const d = aiLimits();
  assert.deepEqual([d.featureHourly, d.dailyTotal, d.clientHourly, d.pasteMaxChars], [30, 200, 10, 3000]);
  process.env.FOGRESCUE_AI_DAILY_CAP = "99999";
  try { assert.equal(aiLimits().dailyTotal, 200); } finally { delete process.env.FOGRESCUE_AI_DAILY_CAP; }
  process.env.FOGRESCUE_AI_DAILY_CAP = "50";
  try { assert.equal(aiLimits().dailyTotal, 50); } finally { delete process.env.FOGRESCUE_AI_DAILY_CAP; }
});

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Actions } from "../server/src/actions.ts";
import { createActionContext, createDatabase, dispatchAction } from "../server/src/runtime.ts";

test("reportIssue stores PII-masked detail; owner stats surface it", async () => {
  const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "fogrescue-phase1-"));
  const database = createDatabase(join(dir, "test.db"));
  try {
    const guest = createActionContext(database);
    const r = (await dispatchAction(Actions, guest, "reportIssue", {
      kind: "bounced_email", airline: "IndiGo",
      detail: "Nodal email bounced, my PNR X7K2PQ phone 9876543210",
    })) as any;
    assert.equal(r.ok, true);
    const admin = createActionContext(database, { isAdmin: true, ownerId: "owner:owner" });
    const stats = (await dispatchAction(Actions, admin, "getStats", {})) as any;
    assert.equal(stats.issueReports7d, 1);
    assert.equal(stats.recentIssueReports[0].kind, "bounced_email");
    assert.doesNotMatch(stats.recentIssueReports[0].detail, /X7K2PQ|9876543210/);
    assert.deepEqual(stats.staleContactAirlines, []);
    const contacts = (await dispatchAction(Actions, guest, "airlineContacts", { airline: "IndiGo" })) as any;
    assert.equal(contacts.contacts.lastVerified, "2026-12-12");
    assert.equal(contacts.contacts.nextVerifyDue, "2027-03-12");
  } finally { database.close(); rmSync(dir, { recursive: true, force: true }); }
});
