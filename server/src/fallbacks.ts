import type { Verdict } from "./rules.js";

export interface ExtractedEvidence {
  airline: string | null;
  flightNumber: string | null;
  origin: string | null;
  destination: string | null;
  flightDate: string | null;
  departureTime: string | null;
  revisedDepartureTime: string | null;
  delayHours: number | null;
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
  const to24 = (h: number, mer?: string) => !mer ? h : /^p/i.test(mer) ? (h % 12) + 12 : h % 12;
  const labelled = (labels: string) => {
    const re = new RegExp(`\\b(?:${labels})\\b[^0-9]{0,24}([01]?\\d|2[0-3])[:.]([0-5]\\d)\\s*(am|pm)?\\b`, "gi");
    let found: string | null = null;
    for (const m of text.matchAll(re)) found = `${String(to24(Number(m[1]), m[3])).padStart(2, "0")}:${m[2]}`;
    return found;
  };
  let scheduled = labelled("scheduled(?: departure)?|original(?: departure)?|departure was|was scheduled|std|scheduled time of departure");
  let revised = labelled("revised(?: departure| time)?|new departure|estimated departure|now departing(?: at)?|departure revised to|rescheduled to|etd|estimated time of departure|will now depart(?: at)?|now at");
  if (!scheduled || !revised) {
    const pair = [...text.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\s*(?:→|->|to)\s*([01]?\d|2[0-3]):([0-5]\d)\b/g)].at(-1);
    if (pair && /delay|revised|reschedul/i.test(text)) {
      scheduled ??= `${pair[1]!.padStart(2, "0")}:${pair[2]}`;
      revised = `${pair[3]!.padStart(2, "0")}:${pair[4]}`;
    }
  }
  const time = scheduled ? null : text.match(/\b(?:departing|departure|scheduled(?:\s+departure)?(?:\s+at)?|at)\s+([01]?\d|2[0-3]):([0-5]\d)\b/i);
  const departureTime = scheduled ?? (time ? `${time[1]!.padStart(2, "0")}:${time[2]}` : null);
  const explicitDelay = (() => {
    const hm = [...text.toLowerCase().matchAll(/\bdelay(?:ed)?\b[^.]{0,24}?(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b(?:\s*(?:and\s*)?(\d{1,2})\s*(?:m|min|mins|minutes))?/g)].at(-1);
    if (hm) return Number(hm[1]) + (hm[2] ? Number(hm[2]) / 60 : 0);
    const compact = [...text.toLowerCase().matchAll(/\b(\d{1,2})\s*h\s*(\d{1,2})\s*m(?:in)?\b/g)].at(-1);
    if (compact && /delay/i.test(text)) return Number(compact[1]) + Number(compact[2]) / 60;
    const mm = [...text.toLowerCase().matchAll(/\bdelay(?:ed)?\b[^.]{0,24}?(\d+)\s*(?:m|min|mins|minutes)\b/g)].at(-1);
    if (mm) return Number(mm[1]) / 60;
    const md = [...text.toLowerCase().matchAll(/\b(\d+)\s*(?:-| )?(?:minute|min)s?\s+delay/g)].at(-1);
    return md ? Number(md[1]) / 60 : null;
  })();
  const delayHours = explicitDelay != null && explicitDelay > 0 && explicitDelay <= 96
    ? Math.round(explicitDelay * 100) / 100
    : departureTime && revised ? (() => {
        const [sh, sm] = departureTime.split(":").map(Number); const [rh, rm] = revised.split(":").map(Number);
        let diff = (rh! * 60 + rm!) - (sh! * 60 + sm!); if (diff < 0) diff += 1440;
        return diff > 0 && diff <= 1440 ? Math.round((diff / 60) * 100) / 100 : null;
      })() : null;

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
    departureTime, revisedDepartureTime: revised, delayHours,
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
      ...(!departureTime ? ["departureTime"] : []),
      ...(disruptionType === "delayed" && delayHours == null ? ["delayHours"] : []),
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
export interface ReplyCaseContext {
  airline?: string; flightNumber?: string; origin?: string; destination?: string;
  flightDate?: string; disruptionType?: string; preferredOption?: string; fareInr?: number | null;
}
export function analyseReplyFallback(replyText: string, verdict: Verdict, passengerName = "", ctx: ReplyCaseContext = {}): ReplyAnalysis {
  const entitled = verdict.items.filter((item) => item.status === "entitled");
  const lower = replyText.toLowerCase();
  const rejected = /regret|unable|cannot|not eligible|no refund|no meals?|meals? (?:will )?not|as per policy|extraordinary circumstance|denied|refus/i.test(replyText);
  // A commitment must be specific to THAT entitlement: amount/date/reference
  // for money, confirmed flight details for rebooking, explicit provision
  // for care. One generic "confirmed"/"30 days" never credits everything,
  // and a refund promised beyond the DGCA timeline is a gap, not resolved.
  const refundDays = /refund[^.]{0,80}?(\d+)\s*(?:working\s*)?days?/i.exec(replyText)?.[1];
  const refundTooSlow = refundDays != null && Number(refundDays) > 14;
  const hasAmount = /(?:₹|rs\.?|inr)\s*[\d,]+/i.test(replyText);
  const hasRef = /(?:reference|complaint\s*(?:id|number)|refund\s*(?:id|reference)|transaction\s*(?:id|reference))\s*[:#]?\s*[A-Z0-9-]{4,}/i.test(replyText);
  const hasDate = /\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b|\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(replyText);
  const offered: string[] = []; const gaps: string[] = [];
  for (const item of entitled) {
    const title = item.title.toLowerCase(); let ok = false;
    if (/alternate|rebook/.test(title) && !/refund/.test(title))
      ok = /(alternate|rebook|next flight)/.test(lower) && /(confirmed|booked)/.test(lower) && (hasDate || /\b[A-Z0-9]{2}[\s-]?\d{3,4}\b/.test(replyText));
    else if (/alternate/.test(title) && /refund/.test(title))
      ok = ((/(alternate|rebook)/.test(lower) && /(confirmed|booked)/.test(lower)) || (/refund/.test(lower) && (hasAmount || hasRef) && !refundTooSlow)) && !rejected;
    else if (/refund/.test(title))
      ok = /refund/.test(lower) && (hasAmount || hasRef) && !refundTooSlow && !/no refund/.test(lower);
    else if (/meal|refreshment/.test(title))
      ok = /(meal|food|refreshment)/.test(lower) && /(provided|arranged|voucher|coupon|will be given|served)/.test(lower) && !/(no meals?|meals? (?:will )?not|not provide)/.test(lower);
    else if (/hotel|accommodation/.test(title))
      ok = /(hotel|accommodation)/.test(lower) && /(provided|arranged|booked|voucher)/.test(lower) && !/(no hotel|hotel (?:will )?not)/.test(lower);
    else if (/compensation/.test(title))
      ok = /compensation/.test(lower) && (hasAmount || hasRef) && !rejected;
    else ok = false;
    (ok ? offered : gaps).push(item.title);
  }
  const assessment: ReplyAnalysis["assessment"] =
    gaps.length === 0 && offered.length > 0 && !rejected && !refundTooSlow ? "resolved"
    : offered.length > 0 ? "partial"
    : rejected || refundTooSlow ? "rejected"
    : replyText.trim().length < 80 ? "unclear" : "incomplete";
  const explanation =
    assessment === "resolved"
      ? "The reply specifically commits to each entitlement checked here, with amount/date/reference where money is due. Keep those details until the money or alternate flight actually arrives."
      : refundTooSlow
      ? `The reply promises a refund in ${refundDays} days, slower than the DGCA refund timeline, and/or does not specifically commit to every entitlement. That is not resolved — follow up in writing.`
      : "The reply does not specifically commit to every entitlement below. Vague wording, a bare timeline, or a denial of meals/hotel is treated as a gap, not an offer. The case stays open.";
  const gapLines = entitled.filter((item) => gaps.includes(item.title))
    .map((item) => `- ${item.title} (${item.clause}): ${item.detail}`).join("\n");
  const flightLine = [ctx.airline, ctx.flightNumber, ctx.origin && ctx.destination ? `${ctx.origin} to ${ctx.destination}` : "", ctx.flightDate ? `on ${ctx.flightDate}` : "", ctx.disruptionType ? `(${ctx.disruptionType.replace("_", " ")})` : ""].filter(Boolean).join(" ");
  const choiceLine = ctx.preferredOption === "refund"
    ? "My chosen option is a full refund to my original payment method — please confirm the exact amount, the date it will be credited, and the refund reference.\n\n"
    : ctx.preferredOption === "alternate"
    ? "My chosen option is an alternate flight — please confirm the flight number, date and departure time of the alternate flight you are providing, at no extra charge.\n\n"
    : "";
  const fareLine = ctx.fareInr ? `The one-way basic fare plus fuel charge I paid was \u20b9${ctx.fareInr.toLocaleString("en-IN")}; please show how any amount you offer is calculated from it.\n\n` : "";
  const followUpDraft = `Subject: Follow-up — DGCA entitlements still not confirmed${flightLine ? ` for ${flightLine}` : ""}\n\nDear Sir/Madam,\n\nThank you for your reply${flightLine ? ` about my flight ${flightLine}` : ""}. It does not yet clearly resolve the following DGCA entitlements:\n\n${gapLines || "- Please confirm the amount, date, and reference for the relief already offered."}\n\n${choiceLine}${fareLine}Please confirm, in writing, for each item above: exactly what will be provided, the amount where applicable, the date by which it will be completed, and a reference number I can quote. A general statement that this is "as per policy" does not answer these specific entitlements. Refund timeline: ${verdict.refundTimeline}\n\n${verdict.extraordinary ? "I understand that fog/weather is an extraordinary circumstance and I am not seeking cash compensation for it; I am asking only for the alternate-flight/refund and other relief that remains applicable.\n\n" : ""}If I do not receive a specific confirmation, I will escalate to your Nodal Officer and then file on AirSewa with this correspondence attached.\n\nRegards,\n${passengerName || "[Your full name]"}`;
  return { assessment, offered, gaps, explanation, followUpDraft };
}
