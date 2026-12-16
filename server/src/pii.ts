// Round 4: PII masking before any AI call. Pasted airline messages carry
// PNRs, names, phones and emails; the model only needs flight facts.
// Masking is local and deterministic; the PNR is extracted locally by
// regex so the form still fills, but it is never sent to the model.

export type MaskedText = { masked: string; pnr: string | null; maskedCount: number };

const PNR_LABEL = /\b(?:PNR|booking\s*(?:ref(?:erence)?|id|code)|record\s*locator|confirmation\s*(?:code|no\.?|number))\s*(?:is\s*)?[:#-]?\s*(?!(?:masked|removed)\b)([A-Z0-9]{5,8})\b/i;

export function extractPnrLocal(text: string): string | null {
  const m = PNR_LABEL.exec(text);
  if (!m) return null;
  const candidate = m[1]!.toUpperCase();
  // A real PNR mixes letters and digits or is all letters; pure numbers
  // are usually phone fragments or amounts.
  if (/^\d+$/.test(candidate)) return null;
  return candidate;
}

export function maskPii(text: string): MaskedText {
  let count = 0;
  const sub = (re: RegExp, replacement: string) => {
    text = text.replace(re, () => {
      count++;
      return replacement;
    });
  };
  const pnr = extractPnrLocal(text);
  // Emails first (they contain digits that phone rules would mangle).
  sub(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email masked]");
  // Labelled PNR / booking reference values.
  text = text.replace(
    /\b(PNR|booking\s*(?:ref(?:erence)?|id|code)|record\s*locator|confirmation\s*(?:code|no\.?|number))\s*(?:is\s*)?[:#-]?\s*(?!(?:masked|removed)\b)[A-Z0-9]{5,8}\b/gi,
    (_m, label: string) => { count++; return `${label} [PNR masked]`; },
  );
  // The exact extracted PNR anywhere else it appears standalone.
  if (pnr) {
    text = text.replace(new RegExp(`\\b${pnr}\\b`, "gi"), () => { count++; return "[PNR masked]"; });
  }
  // Indian mobile numbers: +91 / 0 prefix optional, 10 digits starting 6-9,
  // with optional spaces/dashes. Also generic long digit runs (landlines).
  // Labelled contact numbers first (landlines/international groupings),
  // then Indian mobiles in every common grouping: +91 98765 43210,
  // 91-9876543210, 098765 43210, +91-98-7654-3210.
  text = text.replace(/\b(phone|mobile|contact(?:\s*(?:no\.?|number))?|tel(?:ephone)?|whatsapp)\s*[:#-]\s*(?:\+?\d[\d\s().-]{6,}\d)/gi,
    (_m, label: string) => { count++; return `${label}: [phone masked]`; });
  sub(/(?:\+91|91|0)?[\s-]?[6-9](?:[\s-]?\d){9}\b/g, "[phone masked]");
  sub(/\b0\d{2,4}[\s-]\d{6,8}\b/g, "[phone masked]");
  sub(/\b\d{11,}\b/g, "[number masked]");
  // Passenger names after common labels / salutations.
  text = text.replace(
    /\b(passenger(?:\s*name)?|name|guest|traveller|traveler)\s*[:\-]\s*[A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z][A-Za-z.'-]*){0,3}/gi,
    (_m, label: string) => { count++; return `${label}: [name masked]`; },
  );
  text = text.replace(
    /\b(dear|hello|hi)\s+(?:mr|mrs|ms|miss|dr)\.?\s+[A-Za-z][A-Za-z.'-]*(?:\s+[A-Za-z][A-Za-z.'-]*){0,2}/gi,
    (_m, greet: string) => { count++; return `${greet} [name masked]`; },
  );
  text = text.replace(
    /\b(?:mr|mrs|ms|miss)\.?\s+[A-Z][A-Za-z.'-]+\s+[A-Z][A-Za-z.'-]+/g,
    () => { count++; return "[name masked]"; },
  );
  text = text.replace(/\b(Dear|Hello|Hi|dear|hello|hi)\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Z][A-Za-z.'-]+){0,2})(?=\s*[,!]|\s+your\b|\s+we\b)/g,
    (m,greet:string,name:string)=> /passenger|customer|traveller|traveler|sir|madam/i.test(name)?m:(()=>{count++;return `${greet} [name masked]`;})());
  // Ticket numbers (13-digit e-ticket style, often hyphenated).
  sub(/\b\d{3}-?\d{10}\b/g, "[ticket masked]");
  return { masked: text, pnr, maskedCount: count };
}

/** Replace every occurrence of a known PNR (any case) with its masked form.
 * Used so evidence text / stored letters / exports never carry the full
 * PNR in plaintext secondary fields; the only stored copy is pnr_enc. */
export function scrubPnr(text: string, pnr: string | null | undefined): string {
  if (!text || !pnr || pnr.trim().length < 4) return text;
  const clean = pnr.trim();
  const masked = clean.slice(0, 2).toUpperCase() + "•".repeat(Math.max(2, clean.length - 2));
  return text.replace(new RegExp(clean.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"), masked);
}

/** Evidence kept with a case / quoted in letters: PNR, name, email, phone
 * and ticket numbers removed. The only full PNR copy is pnr_enc. */
export function scrubEvidence(text: string, knownPnr?: string | null): string {
  if (!text) return text;
  let out = maskPii(text).masked;
  if (knownPnr) out = scrubPnr(out, knownPnr);
  return out;
}
