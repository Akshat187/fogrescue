// Deadline & retention computation for FogRescue cases (Phase 2).
// Pure functions — no DB, no clock access except the `now` passed in — so
// the reminder rules are unit-tested and the client and server can never
// disagree about a date. Sources: DGCA CAR Part II Rev. 3 refund timelines
// (card 7 days, cash immediate, agent/portal 14 working days) and the
// FogRescue follow-through ladder (follow-up nudge at 7 days without a
// reply, AirSewa escalation nudge at 30 days).

export const RETENTION_DAYS = 180; // resolved/closed cases auto-delete 6 months after last update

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

function isoDate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function fmtDate(d: Date): string {
  return d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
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
  return new Date(input.updatedAt.getTime() + RETENTION_DAYS * DAY_MS);
}

const OPEN_CLAIM_STATUSES = new Set(["sent", "waiting", "reply_received", "follow_up", "airsewa_ready"]);

/** All reminders that apply to a case right now, most urgent first. */
export function caseReminders(input: DeadlineInput, now: Date): Reminder[] {
  const out: Reminder[] = [];
  const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

  if (input.sentAt && OPEN_CLAIM_STATUSES.has(input.status)) {
    const due = refundDueDate(input.sentAt, input.bookingChannel, input.paymentMethod);
    if (due) {
      const dueDay = new Date(Date.UTC(due.getUTCFullYear(), due.getUTCMonth(), due.getUTCDate()));
      const overdue = dueDay.getTime() < today.getTime();
      out.push({
        kind: "refund_due",
        dueAt: isoDate(dueDay),
        overdue,
        message: overdue
          ? `Refund deadline passed (${fmtDate(dueDay)}, CAR Part II) — chase the airline in writing and keep the reference number.`
          : `Refund should be completed by ${fmtDate(dueDay)} (CAR Part II refund timeline).`,
      });
    }
    const daysSinceSent = Math.floor((today.getTime() - input.sentAt.getTime()) / DAY_MS);
    if ((input.status === "sent" || input.status === "waiting") && daysSinceSent >= 7) {
      out.push({
        kind: "follow_up",
        dueAt: isoDate(new Date(input.sentAt.getTime() + 7 * DAY_MS)),
        overdue: true,
        message: "No airline reply logged after 7 days — send the follow-up draft, or escalate to the airline's Nodal Officer (para 3.10.4).",
      });
    }
    if (daysSinceSent >= 30) {
      out.push({
        kind: "escalate",
        dueAt: isoDate(new Date(input.sentAt.getTime() + 30 * DAY_MS)),
        overdue: true,
        message: "30 days since the claim was sent and still unresolved — this is the point to file on AirSewa (para 3.9.2). Your AirSewa pack is ready on the case page.",
      });
    }
  }

  const purge = purgeDateFor(input);
  if (purge) {
    const daysLeft = Math.ceil((purge.getTime() - today.getTime()) / DAY_MS);
    if (daysLeft <= 30) {
      out.push({
        kind: "auto_delete",
        dueAt: isoDate(purge),
        overdue: daysLeft <= 0,
        message:
          daysLeft <= 0
            ? "This finished case is due for automatic deletion under the 6-month retention policy."
            : `This finished case will be automatically deleted on ${fmtDate(purge)} (6-month retention). Download anything you want to keep.`,
      });
    }
  }

  const rank = { refund_due: 0, escalate: 1, follow_up: 2, auto_delete: 3 } as const;
  return out.sort((a, b) => rank[a.kind] - rank[b.kind]);
}
