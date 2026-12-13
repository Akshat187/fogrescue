// Round 4: airline grievance directory. Only emails published on the
// airline's own official grievance/contact page (checked 12 Dec 2026);
// an airline not listed here gets NO invented address — the UI tells the
// passenger to use the grievance page on the airline's website instead
// (DGCA CAR Part IV para 3.10.4 requires airlines to publish these).

import { istDateKey } from "./deadlines.js";

export type AirlineContacts = {
  airline: string;
  customerCare: string | null;
  nodalOfficer: string;
  appellateAuthority: string;
  sourceUrl: string;
  verifiedOn: string;
  /** ISO date (YYYY-MM-DD) the addresses were last checked on the official page. */
  lastVerified: string;
};

export const AIRLINE_CONTACTS: AirlineContacts[] = [
  {
    airline: "IndiGo",
    customerCare: "customer.experience@goindigo.in",
    nodalOfficer: "nodalofficer@goindigo.in",
    appellateAuthority: "appellateauthority@goindigo.in",
    sourceUrl: "https://www.goindigo.in/contact-us.html",
    verifiedOn: "12 Dec 2026",
    lastVerified: "2026-12-12",
  },
  {
    airline: "Air India",
    customerCare: null, // portal-first; no published care email on grievance page
    nodalOfficer: "nodalofficer@airindia.com",
    appellateAuthority: "appellateauthority@airindia.com",
    sourceUrl: "https://www.airindia.com/in/en/contact-us/grievance-resolution.html",
    verifiedOn: "12 Dec 2026",
    lastVerified: "2026-12-12",
  },
  {
    airline: "Akasa Air",
    customerCare: "info@akasaair.com",
    nodalOfficer: "nodalofficer@akasaair.com",
    appellateAuthority: "appellateauthority@akasaair.com",
    sourceUrl: "https://www.akasaair.com/customer-support/grievance-redressal-process",
    verifiedOn: "12 Dec 2026",
    lastVerified: "2026-12-12",
  },
  {
    airline: "SpiceJet",
    customerCare: "custrelations@spicejet.com",
    nodalOfficer: "nodalofficer@spicejet.com",
    appellateAuthority: "appellateauthority@spicejet.com",
    sourceUrl: "https://classic.spicejet.com/ContactUs.aspx",
    verifiedOn: "12 Dec 2026",
    lastVerified: "2026-12-12",
  },
];

const ALIASES: Record<string, string> = {
  indigo: "IndiGo", "6e": "IndiGo",
  "air india": "Air India", ai: "Air India", aic: "Air India",
  akasa: "Akasa Air", "akasa air": "Akasa Air", qp: "Akasa Air",
  spicejet: "SpiceJet", sg: "SpiceJet",
};

export function contactsForAirline(name: string): AirlineContacts | null {
  const key = name.trim().toLowerCase();
  if (!key) return null;
  const canonical = ALIASES[key] ?? AIRLINE_CONTACTS.find((c) => key.includes(c.airline.toLowerCase()))?.airline;
  return AIRLINE_CONTACTS.find((c) => c.airline === canonical) ?? null;
}

/** mailto: with prefilled subject/body. Body is capped so mail apps cope. */
export function mailtoLink(to: string, subject: string, body: string): string {
  const capped = body.length > 6000 ? body.slice(0, 6000) + "\n\n[Letter continues — paste the full text from FogRescue.]" : body;
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(capped)}`;
}

/** Quarterly re-verification (Phase 1): nodal/appellate emails change quietly. */
export const CONTACT_REVERIFY_DAYS = 90;
export function contactsNextVerifyDue(c: AirlineContacts): string {
  const d = new Date(`${c.lastVerified}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + CONTACT_REVERIFY_DAYS);
  return d.toISOString().slice(0, 10);
}
export function contactsStale(c: AirlineContacts, now: Date = new Date()): boolean {
  // IST calendar date: a UTC slice would flip a day late between
  // 00:00-05:30 IST (production host runs UTC).
  return istDateKey(now) > contactsNextVerifyDue(c);
}
