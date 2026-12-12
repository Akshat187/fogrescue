import type { Verdict } from "./rules.js";

export interface ExtractedEvidence {
  airline: string | null;
  flightNumber: string | null;
  origin: string | null;
  destination: string | null;
  flightDate: string | null;
  departureTime: string | null;
  pnr: string | null;
  disruptionType: "cancelled" | "delayed" | "denied_boarding" | "unknown";
  reasonCategory:
    | "fog_weather"
    | "atc"
    | "technical"
    | "crew_operations"
    | "overbooking"
    | "security"
    | "other"
    | "unknown";
  reasonText: string | null;
  noticeTiming: "over_2_weeks" | "2_weeks_to_24h" | "under_24h" | "at_airport" | "unknown";
  uncertainFields: string[];
}

const AIRLINES: Array<[RegExp, string]> = [
  [/\bindigo\b/i, "IndiGo"],
  [/\bair india express\b/i, "Air India Express"],
  [/\bair india\b/i, "Air India"],
  [/\bspicejet\b/i, "SpiceJet"],
  [/\bakasa(?: air)?\b/i, "Akasa Air"],
  [/\bvistara\b/i, "Vistara"],
  [/\balliance air\b/i, "Alliance Air"],
];

const MONTHS: Record<string, string> = {
  jan: "01",
  feb: "02",
  mar: "03",
  apr: "04",
  may: "05",
  jun: "06",
  jul: "07",
  aug: "08",
  sep: "09",
  oct: "10",
  nov: "11",
  dec: "12",
};

function extractDate(text: string): string | null {
  const iso = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const named = text.match(/\b(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(20\d{2})\b/i);
  if (named) return `${named[3]}-${MONTHS[named[2]!.slice(0, 3).toLowerCase()]}-${named[1]!.padStart(2, "0")}`;
  const numeric = text.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/);
  if (numeric) return `${numeric[3]}-${numeric[2]!.padStart(2, "0")}-${numeric[1]!.padStart(2, "0")}`;
  return null;
}

/**
 * Conservative offline extraction used when no inference provider is
 * configured. It only returns values literally present in the pasted text;
 * the UI still asks the passenger to confirm every field.
 */
export function extractEvidenceFallback(text: string): ExtractedEvidence {
  const airline = AIRLINES.find(([pattern]) => pattern.test(text))?.[1] ?? null;
  const flight = text.match(/\b(?:flight\s*)?([A-Z0-9]{2})[-\s]?(\d{3,4}[A-Z]?)\b/i);
  const route = text.match(
    /\bfrom\s+([A-Za-z][A-Za-z .'-]{1,40}?)(?:\s*\(([A-Z]{3})\))?\s+to\s+([A-Za-z][A-Za-z .'-]{1,40}?)(?:\s*\(([A-Z]{3})\))?(?=\s+(?:on|departing|scheduled|has|is)\b|[.,;]|$)/i,
  );
  const airportRoute = text.match(/\b([A-Z]{3})\s*(?:→|->|-|to)\s*([A-Z]{3})\b/);
  const pnr = text.match(/\bPNR(?:\s*(?:is|:|-))?\s*([A-Z0-9]{5,8})\b/i)?.[1]?.toUpperCase() ?? null;
  const time = text.match(/\b(?:departing|departure|scheduled(?:\s+departure)?(?:\s+at)?|at)\s+([01]?\d|2[0-3]):([0-5]\d)\b/i);

  const disruptionType = /denied boarding|refused (?:a )?seat|overbook/i.test(text)
    ? "denied_boarding"
    : /cancel/i.test(text)
      ? "cancelled"
      : /delay|reschedul/i.test(text)
        ? "delayed"
        : "unknown";

  let reasonCategory: ExtractedEvidence["reasonCategory"] = "unknown";
  let reasonText: string | null = null;
  const reasons: Array<[RegExp, ExtractedEvidence["reasonCategory"], string]> = [
    [/low visibility|fog|weather|rain|storm|snow/i, "fog_weather", "fog / low visibility / weather"],
    [/air traffic control|\bATC\b/i, "atc", "air traffic control"],
    [/technical|maintenance|aircraft (?:issue|problem|unserviceable)/i, "technical", "technical / maintenance"],
    [/crew|operational reasons?|operations/i, "crew_operations", "crew / operational"],
    [/overbook/i, "overbooking", "overbooking"],
    [/security/i, "security", "security"],
  ];
  for (const [pattern, category, label] of reasons) {
    if (pattern.test(text)) {
      reasonCategory = category;
      reasonText = label;
      break;
    }
  }

  return {
    airline,
    flightNumber: flight ? `${flight[1]!.toUpperCase()}-${flight[2]!.toUpperCase()}` : null,
    origin: route ? (route[2] ? `${route[1]!.trim()} (${route[2]})` : route[1]!.trim()) : (airportRoute?.[1] ?? null),
    destination: route
      ? route[4]
        ? `${route[3]!.trim()} (${route[4]})`
        : route[3]!.trim()
      : (airportRoute?.[2] ?? null),
    flightDate: extractDate(text),
    departureTime: time ? `${time[1]!.padStart(2, "0")}:${time[2]}` : null,
    pnr,
    disruptionType,
    reasonCategory,
    reasonText,
    noticeTiming: "unknown",
    uncertainFields: [
      ...(!airline ? ["airline"] : []),
      ...(!flight ? ["flightNumber"] : []),
      ...(!route && !airportRoute ? ["origin", "destination"] : []),
      ...(!extractDate(text) ? ["flightDate"] : []),
      ...(!time ? ["departureTime"] : []),
      ...(!pnr ? ["pnr"] : []),
      "noticeTiming",
    ],
  };
}

export interface ReplyAnalysis {
  assessment: "resolved" | "partial" | "incomplete" | "rejected" | "unclear";
  offered: string[];
  gaps: string[];
  explanation: string;
  followUpDraft: string;
}

/**
 * Conservative offline reply check. Vague promises are treated as gaps; only
 * explicit commitments with a concrete object, amount, date, or reference are
 * credited. An inference provider can replace this when configured.
 */
export function analyseReplyFallback(replyText: string, verdict: Verdict, passengerName = ""): ReplyAnalysis {
  const entitled = verdict.items.filter((item) => item.status === "entitled");
  const lower = replyText.toLowerCase();
  const concrete = /(₹|rs\.?|inr|\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b|\b\d+\s*(?:days?|working days?)\b|reference|complaint (?:id|number)|confirmed|booked|credited|transferred|processed to)/i.test(
    replyText,
  );
  const rejected = /regret|unable|cannot|not eligible|no refund|as per policy|extraordinary circumstance/i.test(replyText);

  const offered: string[] = [];
  const gaps: string[] = [];
  for (const item of entitled) {
    const title = item.title.toLowerCase();
    const mentioned =
      (title.includes("refund") && /refund/.test(lower)) ||
      (title.includes("alternate") && /alternate|rebook|next flight/.test(lower)) ||
      (title.includes("meal") && /meal|food|refreshment/.test(lower)) ||
      (title.includes("hotel") && /hotel|accommodation/.test(lower)) ||
      (title.includes("compensation") && /compensation/.test(lower));
    if (mentioned && concrete && !rejected) offered.push(item.title);
    else gaps.push(item.title);
  }

  const assessment: ReplyAnalysis["assessment"] =
    gaps.length === 0 && offered.length > 0
      ? "resolved"
      : offered.length > 0
        ? "partial"
        : rejected
          ? "rejected"
          : replyText.trim().length < 80
            ? "unclear"
            : "incomplete";

  const explanation =
    assessment === "resolved"
      ? "The reply appears to commit to each entitlement checked here. Keep the reference, amount, and date until the money or alternate flight actually arrives."
      : "The reply does not clearly commit to every entitlement below. Vague wording without an amount, date, confirmed alternate flight, or reference is treated as a gap, not an offer.";

  const gapLines = entitled
    .filter((item) => gaps.includes(item.title))
    .map((item) => `- ${item.title} (${item.clause}): ${item.detail}`)
    .join("\n");
  const followUpDraft = `Dear Sir/Madam,\n\nThank you for your reply. It does not yet clearly resolve the following DGCA entitlements:\n\n${gapLines || "- Please confirm the amount, date, and reference for the relief already offered."}\n\nPlease confirm, in writing, exactly what will be provided, the amount where applicable, and the date by which it will be completed. Refund timeline: ${verdict.refundTimeline}\n\n${verdict.extraordinary ? "I understand that fog/weather is an extraordinary circumstance and I am not seeking cash compensation for it; I am asking only for the alternate-flight/refund and other relief that remains applicable.\n\n" : ""}Regards,\n${passengerName || "[Your full name]"}`;

  return { assessment, offered, gaps, explanation, followUpDraft };
}
