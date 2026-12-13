// IST (Asia/Kolkata) date helpers for the client. "Today" for an Indian
// passenger is the IST calendar date, never the UTC date (which lags IST
// between 00:00-05:30 IST) and never the device timezone (a passenger
// abroad still flies on IST dates). Mirrors server/src/deadlines.ts
// istDateKey() so client and server can never disagree about the day.

export const IST_TIME_ZONE = "Asia/Kolkata";

const istDayFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: IST_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** The calendar date (YYYY-MM-DD) an instant falls on in India. */
export function istDateKey(d: Date): string {
  return istDayFormat.format(d);
}

/** Today's date in India (YYYY-MM-DD), for date-input defaults. */
export function istToday(now: Date = new Date()): string {
  return istDateKey(now);
}

/** "13 Dec 2026, 11:40 am IST" style timestamp for an ISO instant. */
export function formatIstDateTime(iso: string | number): string {
  const d = typeof iso === "number" ? new Date(iso) : new Date(iso);
  if (!Number.isFinite(d.getTime())) return "time unknown";
  return d.toLocaleString("en-IN", { timeZone: IST_TIME_ZONE }) + " IST";
}

/** "11:40 am IST" style time for an ISO instant / epoch ms. */
export function formatIstTime(iso: string | number): string {
  const d = typeof iso === "number" ? new Date(iso) : new Date(iso);
  if (!Number.isFinite(d.getTime())) return "time unknown";
  return d.toLocaleTimeString("en-IN", { timeZone: IST_TIME_ZONE }) + " IST";
}
