// Round 4: airline grievance directory. Only emails published on the
// airline's own official grievance/contact page (checked 12 Dec 2026);
// an airline not listed here gets NO invented address — the UI tells the
// passenger to use the grievance page on the airline's website instead
// (DGCA CAR Part IV para 3.10.4 requires airlines to publish these).

export type AirlineContacts = {
  airline: string;
  customerCare: string | null;
  nodalOfficer: string;
  appellateAuthority: string;
  sourceUrl: string;
  verifiedOn: string;
};

export const AIRLINE_CONTACTS: AirlineContacts[] = [
  {
    airline: "IndiGo",
    customerCare: "customer.experience@goindigo.in",
    nodalOfficer: "nodalofficer@goindigo.in",
    appellateAuthority: "appellateauthority@goindigo.in",
    sourceUrl: "https://www.goindigo.in/contact-us.html",
    verifiedOn: "12 Dec 2026",
  },
  {
    airline: "Air India",
    customerCare: null, // portal-first; no published care email on grievance page
    nodalOfficer: "nodalofficer@airindia.com",
    appellateAuthority: "appellateauthority@airindia.com",
    sourceUrl: "https://www.airindia.com/in/en/contact-us/grievance-resolution.html",
    verifiedOn: "12 Dec 2026",
  },
  {
    airline: "Akasa Air",
    customerCare: "info@akasaair.com",
    nodalOfficer: "nodalofficer@akasaair.com",
    appellateAuthority: "appellateauthority@akasaair.com",
    sourceUrl: "https://www.akasaair.com/customer-support/grievance-redressal-process",
    verifiedOn: "12 Dec 2026",
  },
  {
    airline: "SpiceJet",
    customerCare: "custrelations@spicejet.com",
    nodalOfficer: "nodalofficer@spicejet.com",
    appellateAuthority: "appellateauthority@spicejet.com",
    sourceUrl: "https://classic.spicejet.com/ContactUs.aspx",
    verifiedOn: "12 Dec 2026",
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
