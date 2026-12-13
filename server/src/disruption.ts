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
      /^[A-Za-z]{2}\d{4}$/.test(m) ? m : "[hidden]",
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
