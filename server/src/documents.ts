// Document intelligence, secure by construction (13 Dec 2026).
// A passenger may attach evidence (ticket, cancellation SMS screenshot,
// boarding pass, airline reply, refund proof, hotel/meal bill) to a case.
// The server validates the bytes in memory — magic-byte type check (the
// client-supplied name/MIME are never trusted), size cap, SHA-256 for
// duplicate detection — categorises it, keeps ONLY metadata plus a
// PII-masked copy of any extracted text the client already produced
// (client-side OCR), and discards the file bytes. Nothing is written to
// disk, there is no public URL, and listing/deleting requires the same
// case ownership proof as every other case action.
import { createHash } from "node:crypto";
import { maskPii, scrubPnr } from "./pii.js";

export const MAX_DOCUMENT_BYTES = 1_500_000; // ~1.5 MB; base64 stays < 2.1 MB
export const MAX_DOCUMENTS_PER_CASE = 20;

export type DocumentCategory =
  | "ticket" | "cancellation_notice" | "boarding_pass" | "airline_reply"
  | "refund_proof" | "expense_bill" | "identity" | "other";

export const DOCUMENT_CATEGORIES: DocumentCategory[] = [
  "ticket", "cancellation_notice", "boarding_pass", "airline_reply",
  "refund_proof", "expense_bill", "identity", "other",
];

const CATEGORY_LABELS: Record<DocumentCategory, string> = {
  ticket: "Ticket / booking confirmation",
  cancellation_notice: "Cancellation / delay notice",
  boarding_pass: "Boarding pass",
  airline_reply: "Airline reply",
  refund_proof: "Refund proof",
  expense_bill: "Hotel / meal / expense bill",
  identity: "Identity document",
  other: "Other evidence",
};
export const categoryLabel = (c: string): string =>
  CATEGORY_LABELS[c as DocumentCategory] ?? CATEGORY_LABELS.other;

/** Magic-byte sniffing. Returns the real MIME type or null if unsupported. */
export function sniffDocumentType(bytes: Buffer): string | null {
  if (bytes.length < 4) return null;
  if (bytes.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP")
    return "image/webp";
  // Plain text: no NUL bytes and overwhelmingly printable/UTF-8.
  const sample = bytes.subarray(0, 4096);
  if (!sample.includes(0)) {
    const text = sample.toString("utf8");
    const printable = [...text].filter((ch) => ch === "\n" || ch === "\r" || ch === "\t" || ch >= " ").length;
    if (text.length > 0 && printable / text.length > 0.95) return "text/plain";
  }
  return null;
}

const CATEGORY_PATTERNS: Array<[DocumentCategory, RegExp]> = [
  ["boarding_pass", /boarding\s*pass|gate\s*\d|seat\s*\d{1,3}[a-f]\b|seq(uence)?\s*(no|#)/i],
  ["cancellation_notice", /cancelled|canceled|flight\s+cancel|rescheduled|delayed\s+by|we\s+regret|operational\s+reasons/i],
  ["refund_proof", /refund(ed)?\s+(of|amount|processed|credited)|amount\s+credited|utr\b|transaction\s+id/i],
  ["expense_bill", /hotel|invoice|bill\s+no|gstin|meal\s+voucher|tax\s+invoice|total\s+amount/i],
  ["airline_reply", /dear\s+(sir|madam|customer|passenger)|we\s+apolog|grievance|complaint\s+(ref|reference|no)|nodal\s+officer/i],
  ["ticket", /e-?ticket|booking\s+(ref|reference|confirmation)|pnr\b|itinerary|fare\s+(summary|details)/i],
  ["identity", /passport|aadhaar|aadhar|driving\s+licen[cs]e|voter\s+id/i],
];

/** Deterministic categorisation from file name + extracted text. */
export function categoriseDocument(fileName: string, extractedText: string): DocumentCategory {
  const haystack = `${fileName}\n${extractedText.slice(0, 4000)}`;
  for (const [category, pattern] of CATEGORY_PATTERNS) {
    if (pattern.test(haystack)) return category;
  }
  return "other";
}

export interface ValidatedDocument {
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  category: DocumentCategory;
  /** PII-masked, PNR-scrubbed extracted text (safe to store). */
  storedText: string;
  /** File name with PII masked and path components stripped. */
  safeFileName: string;
}

/**
 * Validates one uploaded document. Throws user-safe errors; never returns
 * the bytes. `pnr` (the case's own, decrypted server-side) is scrubbed
 * from the stored text and file name.
 */
export function validateDocument(input: {
  fileName: string;
  contentBase64: string;
  extractedText?: string;
  pnr?: string | null;
}): ValidatedDocument {
  const rawName = String(input.fileName ?? "").split(/[\\/]/).pop() ?? "";
  if (!rawName || rawName.length > 180) throw new Error("Please choose a file with a normal file name.");
  const b64 = String(input.contentBase64 ?? "").replace(/\s+/g, "");
  if (!b64 || !/^[A-Za-z0-9+/=]+$/.test(b64)) throw new Error("That file could not be read. Please try again.");
  // Reject oversize before decoding the whole payload into memory twice.
  if (b64.length > Math.ceil((MAX_DOCUMENT_BYTES * 4) / 3) + 8)
    throw new Error(`That file is too large. Evidence files must be under ${Math.floor(MAX_DOCUMENT_BYTES / 1000)} KB — a screenshot or PDF of the message is enough.`);
  const bytes = Buffer.from(b64, "base64");
  if (bytes.length === 0) throw new Error("That file is empty.");
  if (bytes.length > MAX_DOCUMENT_BYTES)
    throw new Error(`That file is too large. Evidence files must be under ${Math.floor(MAX_DOCUMENT_BYTES / 1000)} KB.`);
  const mimeType = sniffDocumentType(bytes);
  if (!mimeType)
    throw new Error("That file type is not supported. Please attach a PDF, PNG, JPG, WebP screenshot, or plain-text file.");
  const extracted = (input.extractedText ?? "").slice(0, 8000);
  const category = categoriseDocument(rawName, extracted);
  const storedText = scrubPnr(maskPii(extracted).masked, input.pnr).slice(0, 4000);
  const safeFileName = scrubPnr(maskPii(rawName).masked, input.pnr).slice(0, 120);
  return {
    mimeType,
    sizeBytes: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    category,
    storedText,
    safeFileName,
  };
}

/** Evidence score from the categories present (deterministic, explainable). */
export function documentEvidenceScore(categories: string[]): {
  score: number; level: "strong" | "medium" | "weak"; present: string[]; missing: string[]; note: string;
} {
  const weights: Array<[DocumentCategory, number]> = [
    ["ticket", 25], ["cancellation_notice", 30], ["boarding_pass", 15],
    ["airline_reply", 15], ["refund_proof", 10], ["expense_bill", 5],
  ];
  const have = new Set(categories);
  let score = 0;
  const present: string[] = [];
  const missing: string[] = [];
  for (const [cat, weight] of weights) {
    if (have.has(cat)) { score += weight; present.push(categoryLabel(cat)); }
    else if (cat === "ticket" || cat === "cancellation_notice" || cat === "boarding_pass")
      missing.push(categoryLabel(cat));
  }
  const level = score >= 70 ? "strong" : score >= 40 ? "medium" : "weak";
  return {
    score, level, present, missing,
    note: "Score counts evidence types attached to this case only. It does not prove the airline's stated reason — keep the originals on your phone too.",
  };
}
