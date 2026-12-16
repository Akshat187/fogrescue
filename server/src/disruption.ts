// Winter Disruption Assistant (13 Dec 2026): rebooking guidance + family ETA.
// Honesty rules: flight schedules are not seat inventory. FogRescue never
// claims a seat is available, never shows a price it did not source, never
// books/charges/changes a ticket, and never sends a family message itself —
// the passenger previews, edits and presses send. Share text has no PNR
// field by construction and any PNR-like token pasted into free text is
// scrubbed before it can reach a share link.

export type RebookingOption = {
  airline: string;
  label: string;
  url: string;
  kind: "manage_booking" | "official_site" | "grievance";
  /** Always "unknown": no inventory provider is configured. */
  seatAvailability: "unknown";
  priceInr: null;
  note: string;
};

// Official airline channels only. Manage-booking deep links are the
// airlines' own published paths; if an airline moves a page the official
// site link still lands the passenger on the right domain.
const AIRLINE_CHANNELS: Record<string, { airline: string; manage: string; site: string }> = {
  indigo: { airline: "IndiGo", manage: "https://www.goindigo.in/manage-booking.html", site: "https://www.goindigo.in" },
  "6e": { airline: "IndiGo", manage: "https://www.goindigo.in/manage-booking.html", site: "https://www.goindigo.in" },
  "air india": { airline: "Air India", manage: "https://www.airindia.com/in/en/manage/manage-booking.html", site: "https://www.airindia.com" },
  ai: { airline: "Air India", manage: "https://www.airindia.com/in/en/manage/manage-booking.html", site: "https://www.airindia.com" },
  akasa: { airline: "Akasa Air", manage: "https://www.akasaair.com/manage-booking", site: "https://www.akasaair.com" },
  qp: { airline: "Akasa Air", manage: "https://www.akasaair.com/manage-booking", site: "https://www.akasaair.com" },
  spicejet: { airline: "SpiceJet", manage: "https://www.spicejet.com/manage-booking", site: "https://www.spicejet.com" },
  sg: { airline: "SpiceJet", manage: "https://www.spicejet.com/manage-booking", site: "https://www.spicejet.com" },
  "air india express": { airline: "Air India Express", manage: "https://www.airindiaexpress.in/manage-booking", site: "https://www.airindiaexpress.in" },
  ix: { airline: "Air India Express", manage: "https://www.airindiaexpress.in/manage-booking", site: "https://www.airindiaexpress.in" },
};

export function airlineChannel(nameOrCode: string) {
  const key = nameOrCode.trim().toLowerCase();
  if (!key) return null;
  if (AIRLINE_CHANNELS[key]) return AIRLINE_CHANNELS[key];
  const hit = Object.entries(AIRLINE_CHANNELS).find(([k]) => k.length > 2 && key.includes(k));
  return hit ? hit[1] : null;
}

/** Rebooking guidance: official channels, availability honestly unknown. */
export function rebookingOptions(airline: string): { options: RebookingOption[]; disclaimer: string } {
  const ch = airlineChannel(airline);
  const disclaimer =
    "FogRescue does not sell tickets and cannot see live seat inventory. Seat availability and prices are unknown here — check them on the airline's official manage-booking page. If your disruption qualifies, DGCA rules may entitle you to a free alternate flight or full refund; do not pay for a new ticket before checking your rights below.";
  if (!ch) {
    return {
      options: [{
        airline: airline.trim() || "Your airline",
        label: "Use your airline's official website / app — manage booking",
        url: "https://airsewa.gov.in",
        kind: "official_site",
        seatAvailability: "unknown",
        priceInr: null,
        note: "FogRescue has no verified manage-booking link for this airline, so none is invented. Open the airline's official site from your ticket email, or escalate via AirSewa.",
      }],
      disclaimer,
    };
  }
  return {
    options: [
      {
        airline: ch.airline,
        label: `${ch.airline} — manage booking / rebook (official)`,
        url: ch.manage,
        kind: "manage_booking",
        seatAvailability: "unknown",
        priceInr: null,
        note: "Official airline channel. You will need your PNR there — FogRescue never puts it in a link.",
      },
      {
        airline: ch.airline,
        label: `${ch.airline} — official website`,
        url: ch.site,
        kind: "official_site",
        seatAvailability: "unknown",
        priceInr: null,
        note: "Check flight status, disruption notices and contact options on the official site.",
      },
    ],
    disclaimer,
  };
}

/** Remove PNR-labelled values and standalone PNR-shaped tokens from share text. */
export function scrubShareText(text: string): string {
  return text
    .replace(/\bPNR\b\s*[:#-]?\s*[A-Za-z0-9]{5,8}\b/gi, "PNR [hidden]")
    .replace(/\b(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{6}\b/g, (m) =>
      // Keep flight-like codes (2 letters + digits handled by caller fields);
      // a bare 6-char alphanumeric token in free text is treated as PNR-like.
      /^[A-Za-z0-9]{2}\d{3,4}$/.test(m) ? m : "[hidden]",
    );
}

export type FamilyEtaInput = {
  familyName?: string;
  airline?: string;
  flightNumber?: string;
  origin?: string;
  destination?: string;
  /** Verified/provider ETA text, or passenger-entered revised time. Null = unavailable. */
  etaText?: string | null;
  statusText?: string | null;
  updatedAt?: string | null;
  trackingUrl?: string | null;
};

/**
 * Family ETA message. No PNR parameter exists; free-text fields are scrubbed.
 * ETA is only stated when supplied — otherwise the message says it is not
 * confirmed yet instead of inventing a time.
 */
export function familyEtaMessage(input: FamilyEtaInput): { message: string; etaAvailable: boolean } {
  const clean = (v?: string | null) => scrubShareText((v ?? "").trim()).slice(0, 120);
  const name = clean(input.familyName);
  const flight = [clean(input.airline), clean(input.flightNumber)].filter(Boolean).join(" ");
  const route = [clean(input.origin), clean(input.destination)].filter(Boolean).join(" → ");
  const eta = clean(input.etaText);
  const status = clean(input.statusText);
  const updated = clean(input.updatedAt);
  const lines = [
    name ? `Hi ${name}, quick flight update from me.` : "Hi, quick flight update from me.",
    "",
    flight ? `Flight: ${flight}` : null,
    route ? `Route: ${route}` : null,
    status ? `Status: ${status}` : null,
    eta
      ? `Updated estimated arrival: ${eta}`
      : "Updated estimated arrival: not confirmed yet — the airline has not given a reliable new time. I will update you as soon as it does.",
    updated ? `Last update: ${updated}` : null,
    "",
    "I'll share another update if the timing changes.",
    input.trackingUrl ? `Track / check rights: ${input.trackingUrl}` : null,
  ].filter((l): l is string => l !== null);
  return { message: lines.join("\n"), etaAvailable: eta.length > 0 };
}

export function whatsappShareUrl(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

export type WatchStatus = "unknown" | "on_time" | "delayed" | "cancelled" | "denied_boarding";
export type WhatToDo = { headline: string; stranded: "unknown"|"no"|"maybe"|"yes"; silent: boolean;
  steps: { kind: "wait"|"rebook"|"hotel"|"refund"; title: string; detail: string; state: "now"|"ask"|"later"|"not_now" }[] };
/** Deterministic what-to-do-now card. Status is passenger/airline-reported
 * unless a provider supplied it; unknown stays unknown, never guessed. */
export function whatToDoNow(input:{status:WatchStatus; delayHours?:number|null; origin?:string}): WhatToDo {
  const d = input.delayHours ?? null;
  if (input.status==="on_time") return { headline:"No disruption reported — no action needed.", stranded:"no", silent:true, steps:[
    {kind:"wait",title:"Wait as planned",detail:"Keep checking the airline app; FogRescue stays silent unless a disruption is reported.",state:"not_now"},
    {kind:"rebook",title:"Rebook",detail:"Not needed while the flight is reported on time.",state:"not_now"},
    {kind:"hotel",title:"Hotel",detail:"Not needed.",state:"not_now"},
    {kind:"refund",title:"Refund",detail:"Not applicable.",state:"not_now"}]};
  if (input.status==="unknown") return { headline:"We cannot tell yet — no verified status.", stranded:"unknown", silent:true, steps:[
    {kind:"wait",title:"Check the airline first",detail:"Open the airline app / airport board for the latest status. Fog or low visibility alone does not prove this flight is disrupted.",state:"now"},
    {kind:"rebook",title:"Rebook window",detail:"Do not pay for a new ticket until the airline confirms delay/cancellation and your free alternate/refund rights.",state:"later"},
    {kind:"hotel",title:"Hotel near airport",detail:"Only if the airline confirms an overnight disruption — ask the airline desk first and keep receipts.",state:"later"},
    {kind:"refund",title:"Refund path",detail:"Available only if the flight is cancelled or qualifies under DGCA delay rules; check rights after confirmation.",state:"later"}]};
  if (input.status==="cancelled" || input.status==="denied_boarding") return { headline: input.status==="cancelled" ? "Flight cancelled — act at the airline desk now." : "Denied boarding — act at the airline desk now.", stranded:"yes", silent:false, steps:[
    {kind:"wait",title:"Do not just wait",detail:"Go to the airline desk / manage-booking now and get the alternate or refund choice in writing (SMS/email).",state:"now"},
    {kind:"rebook",title:"Rebook window: now",detail:"Ask for the next sensible alternate flight free of charge, or a full refund — your choice under DGCA rules for cancellations.",state:"now"},
    {kind:"hotel",title:"Hotel + meals: ask now",detail:"If the next flight is tomorrow/overnight, ask the airline for hotel, transfers and meals; keep every receipt if refused.",state:"ask"},
    {kind:"refund",title:"Refund path",detail:"If you choose refund instead of alternate, note the deadline (card 7 days, cash immediate, agent/portal 14 working days) and save proof.",state:"now"}]};
  // delayed
  const long = d!=null && d>=6, mid = d!=null && d>=2;
  return { headline: long ? "Long delay (6+ hours) — alternate or refund choice may apply." : mid ? "Delayed — wait, but claim meals and watch the rebook window." : "Delayed — wait for the airline's revised time.", stranded: long?"maybe":"maybe", silent:false, steps:[
    {kind:"wait",title:"Wait near the gate / desk",detail:"Stay where announcements reach you; re-check the revised departure every 30 minutes. Share this family link instead of repeated calls.",state:"now"},
    {kind:"rebook",title: long?"Rebook window: ask now":"Rebook window: watch",detail: long?"Domestic delay over 6 hours: airline must offer an alternate within 6 hours or full refund (DGCA 3.4.2) — ask at the desk.":"Free alternate/refund generally starts at 6+ hours domestic delay; before that, check manage-booking options without paying extra.",state: long?"now":"later"},
    {kind:"hotel",title:"Hotel: ask if overnight",detail:"Hotel+transfers apply on very long/overnight delays (DGCA 3.4.3); in fog the duty can be softened, so ask firmly and keep receipts.",state:"ask"},
    {kind:"refund",title:"Refund path",detail: long?"You may choose full refund instead of waiting — confirm in writing before leaving the airport.":"Refund is not automatic for a short delay; it opens if delay reaches 6+ hours or flight cancels.",state: long?"now":"later"}]};
}

// ---- PR #3: verified family guidance -------------------------------------
import { decide, type Facts, type VerdictItem } from "./rules.js";

/** Delhi family watcher route: DEL on exactly one side, both directions. */
export function validateDelhiRoute(originRaw: string, destinationRaw: string): { origin: string; destination: string } {
  const origin = (originRaw ?? "").trim().toUpperCase();
  const destination = (destinationRaw ?? "").trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(origin) || !/^[A-Z]{3}$/.test(destination))
    throw new Error("Enter both airport codes (3 letters, e.g. DEL and HYD). Nothing is filled in for you.");
  if (origin === destination) throw new Error("Origin and destination cannot be the same airport.");
  if (origin !== "DEL" && destination !== "DEL")
    throw new Error("Family watcher is for Delhi flights: one side must be DEL (from Delhi or to Delhi).");
  return { origin, destination };
}

export type FamilyGuidance = WhatToDo & {
  dgca: { headline: string; certainty: "confirmed" | "possible" | "uncertain"; items: VerdictItem[]; missingFacts: string[]; disclaimer: string };
};

/**
 * What-to-do card driven by the deterministic DGCA engine (decide()), not
 * delay hours alone. Facts the watch does not hold (notice timing, block
 * time, check-in, contact details, fare, verified cause) stay unknown, so
 * affected entitlements come back uncertain/ask with the missing facts
 * listed — never promised. Effective status is provider-confirmed when a
 * provider confirmed it, otherwise traveller-reported and labelled so.
 */
export function familyGuidance(input: {
  status: WatchStatus; delayHours?: number | null; airline?: string; flightNumber?: string;
  origin: string; destination: string; flightDate: string; departureTime?: string;
  reasonCategory?: string; providerConfirmed: boolean;
}): FamilyGuidance {
  const base = whatToDoNow({ status: input.status, delayHours: input.delayHours, origin: input.origin });
  const missingFacts: string[] = [];
  if (input.status === "unknown" || input.status === "on_time") {
    missingFacts.push("A confirmed delay/cancellation (airline message or provider status) before any DGCA entitlement can be assessed.");
    return { ...base, dgca: { headline: "No DGCA entitlement assessed yet — no confirmed disruption.", certainty: "uncertain", items: [], missingFacts, disclaimer: "Preliminary guidance only, not a legal determination." } };
  }
  const reasons = ["fog_weather","atc","technical","crew_operations","overbooking","security","other","unknown"];
  const reason = (reasons.includes(input.reasonCategory ?? "") ? input.reasonCategory : "unknown") as Facts["reasonCategory"];
  if (reason === "unknown") missingFacts.push("The reason the airline gave (fog, technical, crew…) — compensation depends on the proven cause.");
  else missingFacts.push(`Proof that ${reason.replace("_"," ")} actually caused THIS flight's disruption — a claimed cause is not yet verified.`);
  missingFacts.push("When the airline first told the passenger (notice timing).");
  missingFacts.push("Flight block time (scheduled duration) — meal/compensation bands depend on it.");
  if (input.delayHours == null) missingFacts.push("How long the delay is so far.");
  missingFacts.push("Whether the passenger checked in on time and gave the airline contact details.");
  const facts: Facts = {
    airline: input.airline ?? "", flightNumber: input.flightNumber ?? "", origin: input.origin, destination: input.destination,
    flightDate: input.flightDate, departureTime: input.departureTime ?? "",
    disruptionType: input.status, reasonCategory: reason, reasonText: "",
    noticeTiming: "unknown", blockTimeHours: null, delayHours: input.delayHours ?? null,
    checkedIn: null, contactProvided: null, bookingChannel: "unknown", paymentMethod: "unknown",
    fareInr: null, downgraded: null, ticketCostInr: null,
  };
  const verdict = decide(facts);
  const anyUncertain = verdict.items.some((i) => i.status === "uncertain" || i.status === "ask");
  const certainty = !input.providerConfirmed ? "uncertain" : anyUncertain ? "possible" : "confirmed";
  // Map engine items onto wait/rebook/hotel/refund without overpromising:
  // entitled -> now/ask, uncertain/ask -> ask, not_entitled -> later.
  const find = (re: RegExp) => verdict.items.find((i) => re.test(i.title));
  const stateFor = (item: VerdictItem | undefined, fallback: WhatToDo["steps"][number]["state"]) =>
    !item ? fallback : item.status === "entitled" ? "now" : item.status === "not_entitled" ? "later" : "ask";
  const detailFor = (item: VerdictItem | undefined, fallback: string) =>
    item ? `${item.title} — ${item.detail} (${item.clause}; ${item.status.replace("_"," ")})` : fallback;
  const rebookItem = find(/alternate/i), hotelItem = find(/hotel/i), refundItem = find(/refund/i), mealItem = find(/meal|refreshment/i);
  const steps: WhatToDo["steps"] = [
    { kind: "wait", title: base.steps[0]!.title, detail: mealItem ? detailFor(mealItem, base.steps[0]!.detail) : base.steps[0]!.detail, state: base.steps[0]!.state },
    { kind: "rebook", title: base.steps[1]!.title, detail: detailFor(rebookItem, base.steps[1]!.detail), state: stateFor(rebookItem, base.steps[1]!.state) },
    { kind: "hotel", title: base.steps[2]!.title, detail: detailFor(hotelItem, base.steps[2]!.detail), state: stateFor(hotelItem, base.steps[2]!.state) },
    { kind: "refund", title: base.steps[3]!.title, detail: detailFor(refundItem, base.steps[3]!.detail), state: stateFor(refundItem, base.steps[3]!.state) },
  ];
  return { ...base, steps, dgca: { headline: verdict.headline, certainty, items: verdict.items, missingFacts, disclaimer: verdict.disclaimer || "Preliminary guidance only, not a legal determination." } };
}
