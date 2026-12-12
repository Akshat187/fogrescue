// Round 4: .ics calendar export for case deadlines. A web dashboard
// reminder only works if the passenger revisits; a calendar file puts
// the refund / follow-up / AirSewa dates in the phone they already check.
// Pure functions, IST dates as all-day events (no timezone drift).
import { refundDueDate, istDateKey } from "./deadlines.js";

export type CalendarEvent = { uid: string; dateKey: string; summary: string; description: string };

const DAY_MS = 86_400_000;

export function caseCalendarEvents(input: {
  caseId: number;
  title: string;
  sentAt: Date | null;
  bookingChannel: string;
  paymentMethod: string;
}): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  if (!input.sentAt) return events;
  const due = refundDueDate(input.sentAt, input.bookingChannel, input.paymentMethod);
  if (due)
    events.push({
      uid: `fogrescue-case-${input.caseId}-refund@fogrescue`,
      dateKey: istDateKey(due),
      summary: `FogRescue: refund deadline — ${input.title}`,
      description:
        "DGCA CAR Part II refund timeline ends today. If the refund has not arrived, chase the airline in writing, keep the complaint reference number, and log it on your FogRescue case.",
    });
  events.push({
    uid: `fogrescue-case-${input.caseId}-followup@fogrescue`,
    dateKey: istDateKey(new Date(input.sentAt.getTime() + 7 * DAY_MS)),
    summary: `FogRescue: follow up with airline — ${input.title}`,
    description:
      "7 days since the claim was sent. If there is no clear reply, send the follow-up draft from your FogRescue case or escalate to the airline Nodal Officer (DGCA CAR Part IV para 3.10.4).",
  });
  events.push({
    uid: `fogrescue-case-${input.caseId}-airsewa@fogrescue`,
    dateKey: istDateKey(new Date(input.sentAt.getTime() + 30 * DAY_MS)),
    summary: `FogRescue: AirSewa escalation point — ${input.title}`,
    description:
      "30 days since the claim was sent. If still unresolved, file the grievance on AirSewa (airsewa.gov.in, DGCA CAR Part IV para 3.9.2) using the AirSewa pack from your FogRescue case.",
  });
  return events;
}

function escapeIcs(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

function fold(line: string): string {
  // RFC 5545: lines over 75 octets fold with CRLF + single space.
  const out: string[] = [];
  let rest = line;
  while (rest.length > 73) {
    out.push(rest.slice(0, 73));
    rest = " " + rest.slice(73);
  }
  out.push(rest);
  return out.join("\r\n");
}

export function buildIcs(events: CalendarEvent[], now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//FogRescue//Deadlines//EN", "CALSCALE:GREGORIAN"];
  for (const e of events) {
    const day = e.dateKey.replace(/-/g, "");
    const next = new Date(Date.parse(e.dateKey) + DAY_MS).toISOString().slice(0, 10).replace(/-/g, "");
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.uid}`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${day}`,
      `DTEND;VALUE=DATE:${next}`,
      fold(`SUMMARY:${escapeIcs(e.summary)}`),
      fold(`DESCRIPTION:${escapeIcs(e.description)}`),
      "BEGIN:VALARM",
      "TRIGGER:-PT9H",
      "ACTION:DISPLAY",
      fold(`DESCRIPTION:${escapeIcs(e.summary)}`),
      "END:VALARM",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}
