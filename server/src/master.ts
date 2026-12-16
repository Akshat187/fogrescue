// Master-round product logic (13 Dec 2026): notification preferences,
// the deterministic case copilot (next-best-action), and anonymised
// community analytics. No model decides anything here: the copilot is a
// rules table over case status + deadlines, and community analytics are
// aggregate counts with small-cell suppression over passenger-reported
// (unverified) cases — never PII, never per-person rows.

export interface Preferences {
  language: "en" | "hi";
  deadlineReminders: boolean;
  caseUpdates: boolean;
  weatherAlerts: boolean;
  copilotEnabled: boolean;
}

export const DEFAULT_PREFERENCES: Preferences = {
  language: "en",
  deadlineReminders: true,
  caseUpdates: true,
  weatherAlerts: false,
  copilotEnabled: true,
};

export function rowToPreferences(row: {
  language: string; deadlineReminders: number; caseUpdates: number;
  weatherAlerts: number; copilotEnabled: number;
} | undefined): Preferences {
  if (!row) return { ...DEFAULT_PREFERENCES };
  return {
    language: row.language === "hi" ? "hi" : "en",
    deadlineReminders: row.deadlineReminders === 1,
    caseUpdates: row.caseUpdates === 1,
    weatherAlerts: row.weatherAlerts === 1,
    copilotEnabled: row.copilotEnabled === 1,
  };
}

/** Which notification kinds a preference set allows to be shown/created. */
export function notificationAllowed(kind: string, prefs: Preferences): boolean {
  if (["refund_due", "follow_up", "escalate", "auto_delete"].includes(kind))
    return prefs.deadlineReminders;
  if (kind === "weather_alert") return prefs.weatherAlerts;
  return prefs.caseUpdates; // case_created and other case updates
}

export interface CopilotStep {
  caseId: number;
  title: string;
  urgency: "now" | "soon" | "later";
  action: string;
  why: string;
  dueAt: string | null;
}

/**
 * Deterministic next-best-action per case. Inputs are status, sent date
 * and the already-computed deadline reminders; output is advice the user
 * performs themselves — FogRescue never sends anything on their behalf.
 */
export function copilotSteps(
  cases: Array<{ id: number; title: string; status: string; sentAt: Date | null; updatedAt: Date }>,
  reminders: Array<{ caseId: number; kind: string; dueAt: string; overdue: boolean; message: string }>,
  now: Date = new Date(),
): CopilotStep[] {
  const steps: CopilotStep[] = [];
  for (const c of cases) {
    if (c.status === "resolved" || c.status === "closed") continue;
    const mine = reminders.filter((r) => r.caseId === c.id);
    const overdue = mine.find((r) => r.overdue);
    // Status-specific next step wins over a generic overdue chase: after a
    // reply is checked the case is follow_up/reply_received, and telling the
    // passenger to "chase the airline today" (or re-check the reply) is a
    // stale next step. Overdue escalation still applies to sent/waiting.
    if (overdue && (c.status === "sent" || c.status === "waiting")) {
      steps.push({
        caseId: c.id, title: c.title, urgency: "now", dueAt: overdue.dueAt,
        action: overdue.kind === "escalate" ? "File the AirSewa grievance pack" : "Chase the airline today",
        why: overdue.message,
      });
      continue;
    }
    if (c.status === "draft" || c.status === "claim_ready") {
      steps.push({
        caseId: c.id, title: c.title, urgency: "soon", dueAt: null,
        action: "Review and send your claim letter",
        why: "Your letter is drafted. Sending it starts the DGCA refund clock — you send it yourself from your own email.",
      });
      continue;
    }
    if (c.status === "reply_received") {
      steps.push({
        caseId: c.id, title: c.title, urgency: "soon", dueAt: null,
        action: "Check the airline reply for gaps",
        why: "Paste the reply into the case reply checker first; it drafts a follow-up only for entitled items the airline has not clearly committed to.",
      });
      continue;
    }
    if (c.status === "follow_up") {
      steps.push({
        caseId: c.id, title: c.title, urgency: overdue ? "now" : "soon", dueAt: overdue?.dueAt ?? null,
        action: "Send the follow-up asking only for the gaps",
        why: "The checked airline reply left entitled items uncommitted. The follow-up draft cites the exact clauses.",
      });
      continue;
    }
    if (c.status === "airsewa_ready") {
      steps.push({
        caseId: c.id, title: c.title, urgency: "soon", dueAt: null,
        action: "File on AirSewa with your grievance pack",
        why: "Your pack is ready to paste into airsewa.gov.in — filing is done by you on the official portal.",
      });
      continue;
    }
    const next = mine.sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0];
    if (!next && (c.status === "sent" || c.status === "waiting")) {
      steps.push({
        caseId: c.id, title: c.title, urgency: "later", dueAt: null,
        action: "Wait for the airline reply",
        why: "Your claim is sent. Paste any reply into the case reply checker; if 7 days pass with no reply, send a follow-up.",
      });
      continue;
    }
    if (next) {
      const days = Math.max(0, Math.ceil((Date.parse(next.dueAt) - now.getTime()) / 86_400_000));
      steps.push({
        caseId: c.id, title: c.title, urgency: days <= 2 ? "soon" : "later", dueAt: next.dueAt,
        action: "Wait for the airline — deadline tracked",
        why: `${next.message} (${days} day${days === 1 ? "" : "s"} left)`,
      });
    }
  }
  const rank = { now: 0, soon: 1, later: 2 } as const;
  return steps.sort((a, b) => rank[a.urgency] - rank[b.urgency] || (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999"));
}

// ---- Community analytics (anonymised, aggregate-only) --------------------
// Passenger-reported cases are UNVERIFIED: FogRescue does not confirm a
// flight was cancelled or why. Aggregates therefore carry that label,
// suppress every cell below the threshold (k-anonymity), and expose no
// names, PNRs, emails, case ids, dates finer than a month, or free text.
export const COMMUNITY_MIN_CELL = 5;
export const COMMUNITY_DISCLAIMER =
  "Community figures are passenger-reported and unverified — FogRescue has not confirmed these flights or their causes. Small groups are hidden to protect privacy. Do not use this as official disruption data.";

export interface CommunityCell { label: string; count: number }
export interface CommunityAnalytics {
  generatedAt: string;
  verified: false;
  disclaimer: string;
  minCellSize: number;
  totalCases: number | null; // null when below the suppression threshold
  byAirline: CommunityCell[];
  byOrigin: CommunityCell[];
  byDisruption: CommunityCell[];
  byReason: CommunityCell[];
  byStatus: CommunityCell[];
  byMonth: CommunityCell[];
}

function aggregate(rows: Array<Record<string, string>>, key: string): CommunityCell[] {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const label = (r[key] ?? "").trim();
    if (!label) continue;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts.entries()]
    .filter(([, n]) => n >= COMMUNITY_MIN_CELL)
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, 12);
}

/** Pure aggregation over already-minimised rows (no PII columns selected). */
export function communityAnalytics(
  rows: Array<{ airline: string; origin: string; disruptionType: string; reasonCategory: string; status: string; month: string }>,
  now: Date = new Date(),
): CommunityAnalytics {
  const asRecords = rows as unknown as Array<Record<string, string>>;
  return {
    generatedAt: now.toISOString(),
    verified: false,
    disclaimer: COMMUNITY_DISCLAIMER,
    minCellSize: COMMUNITY_MIN_CELL,
    totalCases: rows.length >= COMMUNITY_MIN_CELL ? rows.length : null,
    byAirline: aggregate(asRecords, "airline"),
    byOrigin: aggregate(asRecords, "origin"),
    byDisruption: aggregate(asRecords, "disruptionType"),
    byReason: aggregate(asRecords, "reasonCategory"),
    byStatus: aggregate(asRecords, "status"),
    byMonth: aggregate(asRecords, "month"),
  };
}
