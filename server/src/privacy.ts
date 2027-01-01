// Privacy self-service for signed-in users: export my data + delete my
// account. Scope is strictly the caller's own account (owner_id =
// `user:<id>`); other users' rows are never read or touched, and guests are
// denied by the HTTP layer before reaching here.
//
// Export PNR policy: masked, even in the owner's own export. A downloaded
// JSON file tends to get forwarded/stored, so the full PNR never lands in
// it; occurrences inside the claim letter / evidence / verdict text are
// scrubbed to the masked form too. The passenger already holds their PNR
// from the airline.
//
// Backup caveat (stated in the export and the UI): deletion removes the
// live database rows immediately. Encrypted off-site backups taken before
// deletion may still contain the data until those backups rotate/expire
// under the operator's backup retention; if an old backup is ever restored,
// the deletion must be re-applied.
import type { DatabaseSync } from "node:sqlite";
import { decryptPnr, maskPnr } from "./actions.js";
import { verifyUserPassword, type SessionUser } from "./auth.js";
import { scrubPnr } from "./pii.js";

export const BACKUP_RETENTION_CAVEAT =
  "Deleting your account removes your data from the live FogRescue database immediately. Encrypted backups taken before deletion may still contain a copy until those backups rotate or expire under the operator's backup retention; FogRescue cannot reach into an already-taken backup to erase one account. If an old backup is ever restored, your deletion would need to be applied again.";

function plainPnr(row: any): string {
  if (row.pnr_enc) {
    try {
      return decryptPnr(row.pnr_enc);
    } catch {
      return "";
    }
  }
  return row.pnr ?? "";
}
function scrub(text: string, pnr: string): string {
  return scrubPnr(text, pnr);
}
const iso = (ms: number | null | undefined) => (ms == null ? null : new Date(ms).toISOString());

export function exportMyData(sqlite: DatabaseSync, user: SessionUser) {
  const ownerId = `user:${user.id}`;
  const profile = sqlite.prepare("SELECT id,email,name,created_at FROM users WHERE id=?").get(user.id) as any;
  if (!profile) throw new Error("Account not found.");
  const caseRows = sqlite
    .prepare("SELECT * FROM cases WHERE owner_id=? ORDER BY created_at ASC")
    .all(ownerId) as any[];
  const cases = caseRows.map((r) => {
    const pnr = plainPnr(r);
    const events = sqlite
      .prepare("SELECT kind,title,detail,event_date,created_at FROM case_events WHERE case_id=? ORDER BY id ASC")
      .all(r.id) as any[];
    let verdict: unknown = null;
    try {
      verdict = JSON.parse(scrub(String(r.verdict_json ?? "{}"), pnr));
    } catch {
      verdict = null;
    }
    return {
      id: r.id,
      title: scrub(String(r.title ?? ""), pnr),
      status: r.status,
      facts: {
        airline: r.airline, flightNumber: r.flight_number, origin: r.origin, destination: r.destination,
        flightDate: r.flight_date, departureTime: r.departure_time, disruptionType: r.disruption_type,
        reasonCategory: r.reason_category, reasonText: scrub(String(r.reason_text ?? ""), pnr), noticeTiming: r.notice_timing,
        blockTimeHours: r.block_time_hours, delayHours: r.delay_hours,
        checkedIn: r.checked_in == null ? null : r.checked_in === 1,
        contactProvided: r.contact_provided == null ? null : r.contact_provided === 1,
        bookingChannel: r.booking_channel, paymentMethod: r.payment_method, fareInr: r.fare_inr,
        downgraded: r.downgraded == null ? null : r.downgraded === 1, ticketCostInr: r.ticket_cost_inr,
        noticeMinutesBeforeDeparture: r.notice_minutes_before_departure ?? null,
        missedConnectionSameTicket: r.missed_connection_same_ticket == null ? null : r.missed_connection_same_ticket === 1,
        alternateOffered: r.alternate_offered == null ? null : r.alternate_offered === 1,
        alternateDepartureAfterOriginalMinutes: r.alternate_departure_after_original_minutes ?? null,
        passengerAcceptsAlternate: r.passenger_accepts_alternate == null ? null : r.passenger_accepts_alternate === 1,
        volunteer: r.volunteer == null ? null : r.volunteer === 1,
        confirmedTicket: r.confirmed_ticket == null ? null : r.confirmed_ticket === 1,
        reportedOnTime: r.reported_on_time == null ? null : r.reported_on_time === 1,
        deniedDueOvercapacity: r.denied_due_overcapacity == null ? null : r.denied_due_overcapacity === 1,
        bookedConnectingFlights: r.booked_connecting_flights == null ? null : r.booked_connecting_flights === 1,
        deniedFirstLeg: r.denied_first_leg == null ? null : r.denied_first_leg === 1,
        finalArrivalDelayMinutes: r.final_arrival_delay_minutes ?? null,
        sectorType: r.sector_type ?? null, downgradeDistanceKm: r.downgrade_distance_km ?? null,
        notifiedAt: r.notified_at ?? null, revisedDepartureAt: r.revised_departure_at ?? null,
        revisedCommunicatedAt: r.revised_communicated_at ?? null, alternateDepartureAt: r.alternate_departure_at ?? null,
        finalArrivalScheduledAt: r.final_arrival_scheduled_at ?? null, finalArrivalActualAt: r.final_arrival_actual_at ?? null,
      },
      pnrMasked: maskPnr(pnr),
      passengerName: r.passenger_name,
      contactEmail: r.contact_email,
      evidenceText: scrub(String(r.evidence_text ?? ""), pnr),
      claimLetter: scrub(String(r.claim_letter ?? ""), pnr),
      verdict,
      sentAt: iso(r.sent_at),
      createdAt: iso(r.created_at),
      updatedAt: iso(r.updated_at),
      events: events.map((e) => ({
        kind: e.kind, title: scrub(String(e.title ?? ""), pnr), detail: scrub(String(e.detail ?? ""), pnr),
        eventDate: e.event_date, createdAt: iso(e.created_at),
      })),
      // Document metadata only (files were never stored); text already
      // PII-masked at upload, scrubbed again here for the case PNR.
      documents: (sqlite.prepare("SELECT category,file_name,mime_type,size_bytes,sha256,extracted_text,created_at FROM case_documents WHERE case_id=? ORDER BY id ASC").all(r.id) as any[])
        .map((d) => ({ category: d.category, fileName: scrub(String(d.file_name ?? ""), pnr), mimeType: d.mime_type,
          sizeBytes: d.size_bytes, sha256: d.sha256, extractedText: scrub(String(d.extracted_text ?? ""), pnr), createdAt: iso(d.created_at) })),
    };
  });
  const allPnrs = caseRows.map((r) => plainPnr(r)).filter(Boolean);
  const scrubAll = (s: string) => allPnrs.reduce((acc, p) => scrub(acc, p), s);
  const notifications = (
    sqlite
      .prepare("SELECT id,case_id,kind,title,message,read_at,created_at FROM notifications WHERE owner_id=? ORDER BY id ASC")
      .all(ownerId) as any[]
  ).map((n) => ({
    id: n.id, caseId: n.case_id, kind: n.kind, title: scrubAll(String(n.title ?? "")), message: scrubAll(String(n.message ?? "")),
    readAt: iso(n.read_at), createdAt: iso(n.created_at),
  }));
  try {
    sqlite.prepare("INSERT INTO app_events(kind, created_at) VALUES('data_export', ?)").run(Date.now());
  } catch { /* counts-only audit, best effort */ }
  return {
    exportedAt: new Date().toISOString(),
    format: "fogrescue-my-data/v1",
    profile: { id: profile.id, email: profile.email, name: profile.name, createdAt: iso(profile.created_at) },
    cases,
    notifications,
    familyWatches: (() => { try { return (sqlite.prepare("SELECT airline,flight_number,origin,destination,flight_date,status,delay_hours,eta_text,share_expires_at,revoked_at,created_at,updated_at FROM family_watches WHERE owner_id=? ORDER BY id ASC").all(ownerId) as any[])
      .map((w)=>({ airline:w.airline, flightNumber:w.flight_number, origin:w.origin, destination:w.destination, flightDate:w.flight_date, status:w.status, delayHours:w.delay_hours, etaText:scrubAll(String(w.eta_text??"")), expiresAt:iso(w.share_expires_at), revoked:w.revoked_at!=null, createdAt:iso(w.created_at), updatedAt:iso(w.updated_at) })); } catch { return []; } })(),
    preferences: (() => { const pr = sqlite.prepare("SELECT language,deadline_reminders,case_updates,weather_alerts,copilot_enabled,updated_at FROM user_preferences WHERE owner_id=?").get(ownerId) as any;
      return pr ? { language: pr.language, deadlineReminders: pr.deadline_reminders === 1, caseUpdates: pr.case_updates === 1,
        weatherAlerts: pr.weather_alerts === 1, copilotEnabled: pr.copilot_enabled === 1, updatedAt: iso(pr.updated_at) } : null; })(),
    // Issue reports are stored without any account link (kind + airline +
    // PII-masked detail only), so they cannot be attributed to a user and
    // are honestly reported as not exportable rather than guessed at.
    issueReports: [] as unknown[],
    notes: [
      "PNRs are masked in this export (including inside letters/evidence) so the file is safe to store or forward; you already hold the full PNR from your airline.",
      "Only cases saved to your account are included. Guest cases locked to a browser access key are not linked to your account and are not included.",
      "Issue reports are not linked to accounts, so none can be attributed to you in this export.",
      BACKUP_RETENTION_CAVEAT,
    ],
  };
}

export function deleteMyAccount(
  sqlite: DatabaseSync,
  user: SessionUser,
  body: { password?: unknown; confirm?: unknown },
): { deletedCases: number } {
  if (String(body?.confirm ?? "") !== "DELETE")
    throw new Error('Type DELETE exactly to confirm account deletion.');
  if (!verifyUserPassword(sqlite, user.id, String(body?.password ?? "")))
    throw new Error("Password is incorrect. Your account has not been deleted.");
  const ownerId = `user:${user.id}`;
  const caseIds = (
    sqlite.prepare("SELECT id FROM cases WHERE owner_id=?").all(ownerId) as Array<{ id: number }>
  ).map((r) => r.id);
  sqlite.exec("BEGIN");
  try {
    for (const caseId of caseIds) {
      sqlite.prepare("DELETE FROM case_documents WHERE case_id=?").run(caseId);
      sqlite.prepare("DELETE FROM case_events WHERE case_id=?").run(caseId);
      sqlite.prepare("DELETE FROM access_attempts WHERE case_id=?").run(caseId);
      sqlite.prepare("DELETE FROM notifications WHERE case_id=?").run(caseId);
    }
    sqlite.prepare("DELETE FROM notifications WHERE owner_id=?").run(ownerId);
    sqlite.prepare("DELETE FROM user_preferences WHERE owner_id=?").run(ownerId);
    try { sqlite.prepare("DELETE FROM family_watches WHERE owner_id=?").run(ownerId); } catch { /* pre-0013 db */ }
    sqlite.prepare("DELETE FROM cases WHERE owner_id=?").run(ownerId);
    sqlite.prepare("DELETE FROM sessions WHERE user_id=?").run(user.id);
    sqlite.prepare("DELETE FROM password_resets WHERE user_id=?").run(user.id);
    sqlite.prepare("DELETE FROM users WHERE id=?").run(user.id);
    // Counts-only audit event; deliberately no user id/email.
    sqlite.prepare("INSERT INTO app_events(kind, created_at) VALUES('account_deleted', ?)").run(Date.now());
    sqlite.exec("COMMIT");
  } catch (error) {
    sqlite.exec("ROLLBACK");
    throw error;
  }
  return { deletedCases: caseIds.length };
}
