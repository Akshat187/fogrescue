// Panic flow (16 Dec 2026, Akshat approved preview): a passenger whose
// flight just changed will not fill a long form. Everything here runs
// ON THE DEVICE — pasted SMS text, screenshot OCR text and boarding-pass
// barcode payloads are parsed locally, only flight/date/route/disruption
// facts are kept, and PNR / name / email / phone are stripped before the
// text is used as evidence. We never ask for a PNR: airlines give no safe
// public PNR fetch, and PNR + surname can cancel/change the booking.

export type PanicDisruption = "cancelled" | "delayed" | "denied_boarding";
export type PanicReason =
  | "fog_weather" | "atc" | "technical" | "crew_operations"
  | "overbooking" | "security" | "other" | "unknown";

export type PanicParsed = {
  airline: string;
  flightNumber: string;
  origin: string;
  destination: string;
  flightDate: string;
  departureTime: string;
  /** Revised/new departure from a delay message; never overwrites scheduled. */
  revisedDepartureTime: string;
  /** Explicit delay, or derived revised minus scheduled (next-day aware). */
  delayHours: number | null;
  disruptionType: PanicDisruption | null;
  reasonCategory: PanicReason;
  reasonText: string;
  /** Human labels for facts we could not spot — user confirms/fixes. */
  missing: string[];
  fareInr: number | null;
  isDemo: boolean;
};

const AIRLINE_BY_CODE: Record<string, string> = {
  "6E": "IndiGo", AI: "Air India", IX: "Air India Express", SG: "SpiceJet",
  QP: "Akasa Air", UK: "Vistara", "9I": "Alliance Air", G8: "Go First",
  LH: "Lufthansa", EK: "Emirates", QR: "Qatar Airways", SQ: "Singapore Airlines",
  BA: "British Airways", EY: "Etihad Airways", CX: "Cathay Pacific",
};

const CITY_TO_CODE: [string, string][] = [
  ["delhi", "DEL"], ["mumbai", "BOM"], ["bengaluru", "BLR"], ["bangalore", "BLR"],
  ["hyderabad", "HYD"], ["chennai", "MAA"], ["kolkata", "CCU"], ["pune", "PNQ"],
  ["ahmedabad", "AMD"], ["jaipur", "JAI"], ["lucknow", "LKO"], ["patna", "PAT"],
  ["guwahati", "GAU"], ["kochi", "COK"], ["goa", "GOI"], ["indore", "IDR"],
  ["bhubaneswar", "BBI"], ["amritsar", "ATQ"], ["chandigarh", "IXC"],
  ["srinagar", "SXR"], ["varanasi", "VNS"], ["bagdogra", "IXB"], ["ranchi", "IXR"],
  ["coimbatore", "CJB"], ["trivandrum", "TRV"], ["thiruvananthapuram", "TRV"],
  ["nagpur", "NAG"], ["surat", "STV"], ["vadodara", "BDQ"], ["bhopal", "BHO"],
  ["visakhapatnam", "VTZ"], ["vizag", "VTZ"], ["madurai", "IXM"], ["dehradun", "DED"],
];

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function isoDate(y: number, m: number, d: number): string {
  if (m < 1 || m > 12 || d < 1 || d > 31) return "";
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return "";
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + days));
  return isoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

/** Strip PNR / booking reference / email / phone before text is kept. */
export function scrubPanicText(text: string): string {
  let out = text;
  const labelled = /\b(PNR|booking\s*(?:ref(?:erence)?|id|code)|record\s*locator|confirmation\s*(?:code|no\.?|number))\s*(?:is\s*)?[:#-]?\s*(?!(?:masked|removed)\b)([A-Z0-9]{5,8})\b/gi;
  const pnrs = [...out.matchAll(labelled)].map(m=>m[2]!);
  out = out.replace(labelled, "$1: [removed]");
  for (const p of pnrs) out = out.replace(new RegExp(`\\b${p}\\b`,"gi"), "[removed]");
  out = out
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "[email removed]")
    .replace(/\b(phone|mobile|contact(?:\s*(?:no\.?|number))?|tel(?:ephone)?|whatsapp)\s*[:#-]\s*(?:\+?\d[\d\s().-]{6,}\d)/gi, "$1: [phone removed]")
    .replace(/(?:\+91|91|0)?[\s-]?[6-9](?:[\s-]?\d){9}\b/g, "[phone removed]")
    .replace(/\b0\d{2,4}[\s-]\d{6,8}\b/g, "[phone removed]")
    .replace(/\b\d{3}-?\d{10}\b/g, "[ticket removed]")
    .replace(/\b(passenger(?:\s*name)?|name|guest|traveller|traveler)\s*[:\-]\s*[A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z][A-Za-z.'-]*){0,3}/gi, "$1: [name removed]")
    .replace(/\b(dear|hello|hi)\s+(?:mr|mrs|ms|miss|dr)\.?\s+[A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z][A-Za-z.'-]*){0,2}/gi, "$1 [name removed]")
    .replace(/\b(Dear|Hello|Hi|dear|hello|hi)\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,2})(?=\s*[,!]|\s+your\b|\s+we\b)/g,
      (m,greet,name)=>/passenger|customer|traveller|traveler|sir|madam/i.test(name)?m:`${greet} [name removed]`)
    .replace(/\b(?:mr|mrs|ms|miss)\.?\s+[A-Z][A-Za-z.'-]+\s+[A-Z][A-Za-z.'-]+/g, "[name removed]");
  return out.trim().slice(0, 3000);
}

function parseDate(text: string, todayIso: string): string {
  const t = text.toLowerCase();
  if (/\btomorrow\b/.test(t)) return addDaysIso(todayIso, 1);
  if (/\byesterday\b/.test(t)) return addDaysIso(todayIso, -1);
  let m = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
  if (m) return isoDate(+m[1]!, +m[2]!, +m[3]!);
  m = /\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})\b/.exec(text);
  if (m) return isoDate(+m[3]!, +m[2]!, +m[1]!); // DD/MM/YYYY (India)
  m = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+(\d{4}))?\b/i.exec(text);
  if (m) {
    const year = m[3] ? +m[3] : +todayIso.slice(0, 4);
    let out = isoDate(year, MONTHS[m[2]!.toLowerCase()]!, +m[1]!);
    // No year given and the date is far in the past: it is next year's.
    if (!m[3] && out && out < addDaysIso(todayIso, -60)) out = isoDate(year + 1, MONTHS[m[2]!.toLowerCase()]!, +m[1]!);
    return out;
  }
  m = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b/i.exec(text);
  if (m) return isoDate(m[3] ? +m[3] : +todayIso.slice(0, 4), MONTHS[m[1]!.toLowerCase()]!, +m[2]!);
  if (/\btoday\b/.test(t)) return todayIso;
  return "";
}

function parseRoute(text: string): { origin: string; destination: string } {
  const upper = text.toUpperCase();
  // Delhi (DEL) to Mumbai (BOM): first two parenthesised codes, in order.
  const paren = [...upper.matchAll(/\(([A-Z]{3})\)/g)].map((x) => x[1]!);
  if (paren.length >= 2 && paren[0] !== paren[1]) return { origin: paren[0]!, destination: paren[1]! };
  // DEL → BOM / DEL-HYD / DEL TO BOM / FROM DEL ... TO BOM
  let m = /\b([A-Z]{3})\s*(?:→|->|–|-)\s*([A-Z]{3})\b/.exec(upper);
  if (!m) m = /\bFROM\s+([A-Z]{3})\b[^.]{0,40}?\bTO\s+([A-Z]{3})\b/.exec(upper);
  if (!m) m = /\b([A-Z]{3})\s+TO\s+([A-Z]{3})\b/.exec(upper);
  if (m && m[1] !== m[2]) return { origin: m[1]!, destination: m[2]! };
  const lower = text.toLowerCase();
  const found: { code: string; at: number }[] = [];
  for (const [city, code] of CITY_TO_CODE) {
    const at = lower.indexOf(city);
    if (at >= 0 && !found.some((f) => f.code === code)) found.push({ code, at });
  }
  found.sort((a, b) => a.at - b.at);
  if (found.length >= 2) return { origin: found[0]!.code, destination: found[1]!.code };
  if (found.length === 1) return { origin: found[0]!.code, destination: "" };
  return { origin: "", destination: "" };
}


function clockMinutes(h: string, m: string): number { return Number(h) * 60 + Number(m); }
function fmtClock(mins: number): string {
  const v = ((mins % 1440) + 1440) % 1440;
  return `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`;
}
/** Last labelled time wins, so a newer delay update appended to evidence
 *  reparses to the latest revised time instead of the first message. */
function to24(h: number, meridiem?: string): number {
  if (!meridiem) return h;
  const pm = /^p/i.test(meridiem);
  return pm ? (h % 12) + 12 : h % 12;
}
function labelledTime(text: string, labels: string): string {
  const re = new RegExp(`\\b(?:${labels})\\b[^0-9]{0,24}([01]?\\d|2[0-3])[:.]([0-5]\\d)\\s*(am|pm)?\\b`, "gi");
  let found = "";
  for (const m of text.matchAll(re)) found = fmtClock(clockMinutes(String(to24(Number(m[1]), m[3])), m[2]!));
  return found;
}
export function deriveDelayHours(text: string, scheduled: string, revised: string): number | null {
  const lower = text.toLowerCase();
  let explicit: number | null = null;
  const hm = [...lower.matchAll(/\bdelay(?:ed)?\b[^.]{0,24}?(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b(?:\s*(?:and\s*)?(\d{1,2})\s*(?:m|min|mins|minutes))?/g)];
  const mh = [...lower.matchAll(/\b(\d+(?:\.\d+)?)\s*(?:-| )?(?:h|hr|hrs|hour|hours)(?:\s+(\d{1,2})\s*(?:m|min|mins|minutes))?\s+delay/g)];
  const mm = [...lower.matchAll(/\bdelay(?:ed)?\b[^.]{0,24}?(\d+)\s*(?:m|min|mins|minutes)\b/g)];
  const compact = [...lower.matchAll(/\b(\d{1,2})\s*h\s*(\d{1,2})\s*m(?:in)?\b/g)].at(-1);
  const minuteDelay = [...lower.matchAll(/\b(\d+)\s*(?:-| )?(?:minute|min)s?\s+delay/g)].at(-1);
  const last = hm.at(-1) ?? mh.at(-1);
  if (last) explicit = Number(last[1]) + (last[2] ? Number(last[2]) / 60 : 0);
  else if (compact && /delay/.test(lower)) explicit = Number(compact[1]) + Number(compact[2]) / 60;
  else if (mm.at(-1)) explicit = Number(mm.at(-1)![1]) / 60;
  else if (minuteDelay) explicit = Number(minuteDelay[1]) / 60;
  if (explicit != null && explicit > 0 && explicit <= 96) return Math.round(explicit * 100) / 100;
  if (scheduled && revised) {
    const [sh, sm] = scheduled.split(":").map(Number);
    const [rh, rm] = revised.split(":").map(Number);
    let diff = clockMinutes(String(rh), String(rm)) - clockMinutes(String(sh), String(sm));
    if (diff < 0) diff += 1440; // revised after midnight
    if (diff > 0 && diff <= 24 * 60) return Math.round((diff / 60) * 100) / 100;
  }
  return null;
}

export function parsePanicText(raw: string, todayIso: string): PanicParsed {
  const text = raw.slice(0, 4000);
  const lower = text.toLowerCase();
  const upper = text.toUpperCase();

  let airline = "";
  for (const name of ["Air India Express", "IndiGo", "Air India", "SpiceJet", "Akasa Air", "Vistara", "Alliance Air"]) {
    if (lower.includes(name.toLowerCase())) { airline = name; break; }
  }
  let flightNumber = "";
  const flightMatch = /\b(6E|AI|IX|SG|QP|UK|9I|G8|LH|EK|QR|SQ|BA|EY|CX|XX)[\s-]?(\d{3,4})\b/.exec(upper)
    ?? /\bflight\s*(?:no\.?|number)?\s*[:#]?\s*([A-Z0-9]{2})[\s-]?(\d{3,4})\b/i.exec(text);
  if (flightMatch) {
    flightNumber = `${flightMatch[1]!.toUpperCase()}-${flightMatch[2]}`;
    if (!airline) airline = AIRLINE_BY_CODE[flightMatch[1]!.toUpperCase()] ?? "";
  }

  const { origin, destination } = parseRoute(text);
  const flightDate = parseDate(text, todayIso);
  // Scheduled vs revised are different facts. A delay SMS often lists the
  // revised time first/last; taking the first clock overwrote the scheduled
  // departure and lost the delay length. Labelled times win; an unlabelled
  // "06:15 to 10:15" pair in a delay message is scheduled -> revised.
  let departureTime = labelledTime(text, "scheduled(?: departure)?|original(?: departure)?|departure was|was scheduled|std|scheduled time of departure");
  let revisedDepartureTime = labelledTime(text, "revised(?: departure| time)?|new departure|estimated departure|now departing(?: at)?|departure revised to|rescheduled to|etd|estimated time of departure|will now depart(?: at)?|now at");
  if (!departureTime || !revisedDepartureTime) {
    const pair = [...text.matchAll(/\b([01]?\d|2[0-3])[:.]([0-5]\d)\s*(am|pm)?\s*(?:→|->|to)\s*([01]?\d|2[0-3])[:.]([0-5]\d)\s*(am|pm)?\b/gi)].at(-1);
    if (pair && /delay|revised|reschedul/i.test(text)) {
      departureTime ||= fmtClock(clockMinutes(String(to24(Number(pair[1]), pair[3] ?? pair[6])), pair[2]!));
      revisedDepartureTime = fmtClock(clockMinutes(String(to24(Number(pair[4]), pair[6] ?? pair[3])), pair[5]!));
    }
  }
  if (!departureTime && !revisedDepartureTime) {
    const timeMatch = /\b([01]?\d|2[0-3])[:.]([0-5]\d)\s*(am|pm)?\b/i.exec(text);
    departureTime = timeMatch ? fmtClock(clockMinutes(String(to24(Number(timeMatch[1]), timeMatch[3])), timeMatch[2]!)) : "";
  }
  const delayHours = deriveDelayHours(text, departureTime, revisedDepartureTime);

  const disruptionType: PanicDisruption | null =
    /denied boarding|refused boarding|overbook/.test(lower) ? "denied_boarding"
    : /cancel/.test(lower) ? "cancelled"
    : /delay|reschedul|revised (?:time|departure)|new departure/.test(lower) ? "delayed"
    : null;

  const reasonCategory: PanicReason =
    /fog|low visibility|poor visibility|weather|mist|smog/.test(lower) ? "fog_weather"
    : /air traffic|atc\b/.test(lower) ? "atc"
    : /technical|maintenance|aircraft (?:issue|snag|change)/.test(lower) ? "technical"
    : /crew|operational|operations/.test(lower) ? "crew_operations"
    : /overbook/.test(lower) ? "overbooking"
    : /security/.test(lower) ? "security"
    : "unknown";
  const reasonText = reasonCategory === "fog_weather" ? "low visibility / fog (as stated in the message)"
    : reasonCategory === "unknown" ? "" : `${reasonCategory.replace("_", " ")} (as stated in the message)`;

  const missing: string[] = [];
  if (!flightNumber) missing.push("Flight number");
  if (!origin || !destination) missing.push("Route (from → to)");
  if (!flightDate) missing.push("Flight date");
  if (!disruptionType) missing.push("What happened (cancelled / delayed)");
  if (disruptionType === "delayed" && delayHours == null) missing.push("Delay length (hours)");
  if (reasonCategory === "unknown") missing.push("Reason the airline gave");

  const fareMatch = /basic fare\s*(?:\+|plus|and)?\s*fuel(?:\s*charge|\s*surcharge)?[^0-9₹]{0,20}(?:₹|rs\.?|inr)?\s*([\d,]+)/i.exec(text);
  const fareInr = fareMatch ? Number(fareMatch[1]!.replace(/,/g,"")) || null : null;
  return { airline, flightNumber, origin, destination, flightDate, departureTime, revisedDepartureTime, delayHours, disruptionType, reasonCategory, reasonText, missing, fareInr, isDemo: flightNumber === "XX-0000" };
}

/** Flight-number-only entry: "6e2341" / "6E 2341" -> parsed facts. */
export function parseFlightNumberInput(input: string, dateIso: string): PanicParsed | null {
  const m = /^\s*([A-Za-z0-9]{2})[\s-]?(\d{3,4})\s*$/.exec(input);
  if (!m) return null;
  const code = m[1]!.toUpperCase();
  return {
    airline: AIRLINE_BY_CODE[code] ?? "",
    flightNumber: `${code}-${m[2]}`,
    origin: "", destination: "", flightDate: dateIso, departureTime: "", revisedDepartureTime: "", delayHours: null,
    disruptionType: null, reasonCategory: "unknown", reasonText: "",
    missing: ["Route (from → to)", "What happened (cancelled / delayed)", "Reason the airline gave"], fareInr: null, isDemo: code === "XX",
  };
}

/**
 * IATA Bar Coded Boarding Pass (BCBP) payload, parsed locally.
 * Name and PNR live in the payload — they are read past and discarded,
 * never returned, stored or sent anywhere.
 */
export function parseBoardingPass(raw: string, todayIso: string): PanicParsed | null {
  const s = raw.trim();
  if (!/^M\d/.test(s) || s.length < 47) return null;
  const origin = s.slice(30, 33).trim().toUpperCase();
  const destination = s.slice(33, 36).trim().toUpperCase();
  const carrier = s.slice(36, 39).trim().toUpperCase();
  const flightDigits = s.slice(39, 44).trim().replace(/^0+(?=\d)/, "");
  const julian = Number(s.slice(44, 47));
  if (!/^[A-Z]{3}$/.test(origin) || !/^[A-Z]{3}$/.test(destination) || !carrier || !/^\d+$/.test(flightDigits)) return null;
  let flightDate = "";
  if (Number.isFinite(julian) && julian >= 1 && julian <= 366) {
    const year = +todayIso.slice(0, 4);
    const candidates = [year - 1, year, year + 1].map((y) => {
      const dt = new Date(Date.UTC(y, 0, julian));
      return isoDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
    }).filter(Boolean);
    flightDate = candidates.sort((a, b) =>
      Math.abs(Date.parse(a) - Date.parse(todayIso)) - Math.abs(Date.parse(b) - Date.parse(todayIso)))[0] ?? "";
  }
  return {
    airline: AIRLINE_BY_CODE[carrier] ?? "",
    flightNumber: `${carrier}-${flightDigits}`,
    origin, destination, flightDate, departureTime: "", revisedDepartureTime: "", delayHours: null,
    disruptionType: null, reasonCategory: "unknown", reasonText: "",
    missing: ["What happened (cancelled / delayed)", "Reason the airline gave"], fareInr: null, isDemo: false,
  };
}

export const PANIC_DISRUPTION_LABELS: Record<PanicDisruption, string> = {
  cancelled: "Cancelled", delayed: "Delayed", denied_boarding: "Denied boarding",
};
