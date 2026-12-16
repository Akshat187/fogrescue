// Branded PDF generation, client-side, no dependencies (14 Dec 2026).
// Downloads (AirSewa pack, claim letter, rights report) are real PDFs with
// FogRescue branding — never plain .txt. WhatsApp sharing sends this PDF
// file via the Web Share API; where file sharing is unavailable the PDF
// downloads instead (wa.me cannot attach files, so no text-link fallback).

const PAGE_W = 595; // A4 points
const PAGE_H = 842;
const MARGIN = 48;
const LINE_H = 15;
const MAX_CHARS = 92;

function sanitize(text: string): string {
  return text
    .replace(/₹/g, "Rs. ")
    .replace(/[—–]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/•/g, "-")
    .replace(/…/g, "...")
    // Accented Latin (e.g. passenger names) transliterates instead of vanishing.
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    // Scripts Helvetica cannot render (e.g. Devanagari Hindi) must not
    // silently disappear from a downloaded PDF — mark them honestly.
    .replace(/[\u0900-\u097F]+(?:\s+[\u0900-\u097F]+)*/g, "[Hindi text - see FogRescue app]")
    .replace(/[^\x09\x0A\x0D\x20-\x7E]+/g, "[text in another script - see FogRescue app]");
}

function esc(text: string): string {
  return sanitize(text).replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

export function wrapLines(text: string, max = MAX_CHARS): string[] {
  const out: string[] = [];
  for (const raw of sanitize(text).split("\n")) {
    if (raw.trim() === "") { out.push(""); continue; }
    let line = "";
    for (const word of raw.split(/\s+/)) {
      if (line && line.length + 1 + word.length > max) { out.push(line); line = word; }
      else line = line ? `${line} ${word}` : word;
      while (line.length > max) { out.push(line.slice(0, max)); line = line.slice(max); }
    }
    if (line) out.push(line);
  }
  return out;
}

export function buildBrandedPdf(title: string, body: string): Uint8Array {
  const lines = wrapLines(body);
  const perPage = Math.floor((PAGE_H - 170) / LINE_H);
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += perPage) pages.push(lines.slice(i, i + perPage));
  if (pages.length === 0) pages.push([]);

  const objects: string[] = [];
  const add = (content: string) => { objects.push(content); return objects.length; };

  const fontId = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const fontBoldId = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>");
  const pageIds: number[] = [];
  const contentIds: number[] = [];

  pages.forEach((pageLines, idx) => {
    const stream: string[] = [
      // Branded header: warm espresso band + terracotta rule
      "0.11 0.09 0.08 rg", `0 ${PAGE_H - 84} ${PAGE_W} 84 re f`,
      "0.76 0.25 0.05 rg", `0 ${PAGE_H - 90} ${PAGE_W} 6 re f`,
      "1 1 1 rg", `BT /F2 20 Tf ${MARGIN} ${PAGE_H - 48} Td (FogRescue) Tj ET`,
      "0.98 0.85 0.65 rg", `BT /F1 9 Tf ${MARGIN} ${PAGE_H - 66} Td (CONTROL TOWER FOR PASSENGERS - DGCA RIGHTS, CLAUSE BY CLAUSE) Tj ET`,
      "0.16 0.10 0.07 rg", `BT /F2 14 Tf ${MARGIN} ${PAGE_H - 122} Td (${esc(title)}) Tj ET`,
    ];
    let y = PAGE_H - 148;
    for (const line of pageLines) {
      if (line) stream.push(`BT /F1 10.5 Tf ${MARGIN} ${y} Td (${esc(line)}) Tj ET`);
      y -= LINE_H;
    }
    stream.push(
      "0.42 0.36 0.30 rg",
      `BT /F1 8 Tf ${MARGIN} 36 Td (FogRescue - plain-language summary; the official DGCA CAR text prevails. Page ${idx + 1} of ${pages.length}) Tj ET`,
    );
    const content = stream.join("\n");
    contentIds.push(add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`));
    pageIds.push(0); // filled below, after pages object id known
  });

  const pagesId = objects.length + pages.length + 1;
  pages.forEach((_, idx) => {
    pageIds[idx] = add(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] ` +
      `/Contents ${contentIds[idx]} 0 R /Resources << /Font << /F1 ${fontId} 0 R /F2 ${fontBoldId} 0 R >> >> >>`,
    );
  });
  add(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>`);
  const catalogId = add(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`);

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((content, i) => {
    offsets.push(pdf.length);
    pdf += `${i + 1} 0 obj\n${content}\nendobj\n`;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) pdf += `${String(off).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

export function downloadPdf(filename: string, title: string, body: string): void {
  const bytes = buildBrandedPdf(title, body);
  const url = URL.createObjectURL(new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".pdf") ? filename : filename.replace(/\.[^.]+$/, "") + ".pdf";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

// Share the PDF file itself (WhatsApp etc. via the OS share sheet).
// Returns "shared" or "downloaded" (fallback when file sharing unsupported).
export async function sharePdf(filename: string, title: string, body: string): Promise<"shared" | "downloaded"> {
  const bytes = buildBrandedPdf(title, body);
  const file = new File([bytes.buffer as ArrayBuffer], filename, { type: "application/pdf" });
  const nav = navigator as Navigator & {
    canShare?: (data: { files: File[] }) => boolean;
    share?: (data: { files: File[]; title: string }) => Promise<void>;
  };
  if (nav.canShare?.({ files: [file] }) && nav.share) {
    await nav.share({ files: [file], title });
    return "shared";
  }
  downloadPdf(filename, title, body);
  return "downloaded";
}
