// Deadline & retention computation for FogRescue cases (Phase 2).
// Pure functions — no DB, no clock access except the `now` passed in — so
// the reminder rules are unit-tested and the client and server can never
// disagree about a date. Sources: DGCA CAR Part II Rev. 3 refund timelines
// (card 7 days, cash immediate, agent/portal 14 working days) and the
// FogRescue follow-through ladder (follow-up nudge at 7 days without a
// reply, AirSewa escalation nudge at 30 days).
//
// Round 3 timezone rule: every "what day is it?" decision is made in
// Asia/Kolkata (IST), never in the host server's timezone. The production
// host runs on UTC, and a claim sent at 11pm IST is already "tomorrow" in
// UTC — day counts computed in UTC drifted by up to a day. All day math
// below goes through istDateKey(), which formats with an explicit
// timeZone, so results are identical under TZ=UTC, TZ=Asia/Kolkata, or
// anything else (covered by tests that use late-evening UTC instants).

export const IST_TIME_ZONE = "Asia/Kolkata";

const istDayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: IST_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The calendar date (YYYY-MM-DD) an instant falls on in India. */
export function istDateKey(d: Date): string {
  // formatToParts, not format(): the en-CA pattern is locale/ICU-version
  // dependent (some runtimes yield MM/DD/YYYY, not YYYY-MM-DD), which
  // silently breaks date-key comparisons and parsing. Parts are stable.
  const parts = istDayFormat.formatToParts(d);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Whole days from the IST date of `from` to the IST date of `to`. */
export function istDaysBetween(from: Date, to: Date): number {
  return Math.round((Date.parse(istDateKey(to)) - Date.parse(istDateKey(from))) / DAY_MS);
}

export const RETENTION_DAYS = 180; // default: resolved/closed cases auto-delete 6 months after last update

/**
 * Phase 1: operator-selectable retention. FOGRESCUE_RETENTION_DAYS=90 gives
 * the stricter 90-day purge Gemini recommended; values are clamped to
 * 30..365 so a typo can neither delete fresh cases nor keep PII forever.
 * Invalid values fall back to the 180-day default (never to "keep forever").
 */
export function retentionDays(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.FOGRESCUE_RETENTION_DAYS);
  if (!Number.isFinite(raw) || raw <= 0) return RETENTION_DAYS;
  return Math.min(365, Math.max(30, Math.floor(raw)));
}

export type DeadlineInput = {
  status: string;
  sentAt: Date | null;
  bookingChannel: string;
  paymentMethod: string;
  updatedAt: Date;
};

export type Reminder = {
  kind: "refund_due" | "follow_up" | "escalate" | "auto_delete";
  dueAt: string; // ISO date (YYYY-MM-DD)
  overdue: boolean;
  message: string;
};

const DAY_MS = 86_400_000;

function fmtDate(d: Date): string {
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: IST_TIME_ZONE });
}

/** Adds n working days (Mon–Fri) to a date, counting from the next day. */
export function addWorkingDays(from: Date, n: number): Date {
  const d = new Date(from.getTime());
  let added = 0;
  while (added < n) {
    d.setTime(d.getTime() + DAY_MS);
    const day = d.getUTCDay();
    if (day !== 0 && day !== 6) added++;
  }
  return d;
}

/**
 * The date the refund should be completed by, counted from when the claim
 * was sent (the closest dated anchor FogRescue has). Null when the rules
 * give no computable date (unknown channel/payment).
 */
export function refundDueDate(sentAt: Date, bookingChannel: string, paymentMethod: string): Date | null {
  if (bookingChannel === "agent_portal") return addWorkingDays(sentAt, 14);
  if (paymentMethod === "credit_card") return new Date(sentAt.getTime() + 7 * DAY_MS);
  if (paymentMethod === "cash") return new Date(sentAt.getTime());
  return null;
}

/** When a resolved/closed case will be auto-deleted under the retention policy. */
export function purgeDateFor(input: Pick<DeadlineInput, "status" | "updatedAt">): Date | null {
  if (input.status !== "resolved" && input.status !== "closed") return null;
  return new Date(input.updatedAt.getTime() + retentionDays() * DAY_MS);
}

const OPEN_CLAIM_STATUSES = new Set(["sent", "waiting", "reply_received", "follow_up", "airsewa_ready"]);

/** All reminders that apply to a case right now, most urgent first. */
export function caseReminders(input: DeadlineInput, now: Date): Reminder[] {
  const out: Reminder[] = [];
  const todayKey = istDateKey(now);

  if (input.sentAt && OPEN_CLAIM_STATUSES.has(input.status)) {
    const due = refundDueDate(input.sentAt, input.bookingChannel, input.paymentMethod);
    if (due) {
      const dueKey = istDateKey(due);
      const overdue = dueKey < todayKey;
      out.push({
        kind: "refund_due",
        dueAt: dueKey,
        overdue,
        message: overdue
          ? `Refund deadline passed (${fmtDate(due)}, CAR Part II) — chase the airline in writing and keep the reference number.`
          : `Refund should be completed by ${fmtDate(due)} (CAR Part II refund timeline).`,
      });
    }
    const daysSinceSent = istDaysBetween(input.sentAt, now);
    if (["sent", "waiting", "reply_received"].includes(input.status) && daysSinceSent >= 7) {
      out.push({
        kind: "follow_up",
        dueAt: istDateKey(new Date(input.sentAt.getTime() + 7 * DAY_MS)),
        overdue: true,
        message: input.status === "reply_received"
          ? "7 days since the claim was sent and the reply has not resolved it — send the follow-up draft, or escalate to the airline's Nodal Officer (para 3.10.4)."
          : "No airline reply logged after 7 days — send the follow-up draft, or escalate to the airline's Nodal Officer (para 3.10.4).",
      });
    }
    if (daysSinceSent >= 30) {
      out.push({
        kind: "escalate",
        dueAt: istDateKey(new Date(input.sentAt.getTime() + 30 * DAY_MS)),
        overdue: true,
        message: "30 days since the claim was sent and still unresolved — this is the point to file on AirSewa (para 3.9.2). Your AirSewa pack is ready on the case page.",
      });
    }
  }

  const purge = purgeDateFor(input);
  if (purge) {
    const daysLeft = istDaysBetween(now, purge);
    if (daysLeft <= 30) {
      out.push({
        kind: "auto_delete",
        dueAt: istDateKey(purge),
        overdue: daysLeft <= 0,
        message:
          daysLeft <= 0
            ? "This finished case is due for automatic deletion under the retention policy."
            : `This finished case will be automatically deleted on ${fmtDate(purge)} (retention policy). Download anything you want to keep.`,
      });
    }
  }

  const rank = { refund_due: 0, escalate: 1, follow_up: 2, auto_delete: 3 } as const;
  return out.sort((a, b) => rank[a.kind] - rank[b.kind]);
}
