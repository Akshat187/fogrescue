// Screenshot OCR runs entirely in the passenger's browser (Tesseract.js
// WebAssembly worker). The image is never uploaded to FogRescue or any
// server; only the OCR engine + English/Hindi language data are downloaded
// from the jsDelivr CDN on first use. Extracted text is shown to the user
// to review/correct before it is used as evidence — OCR misreads flight
// numbers and PNRs, so nothing here is trusted automatically.

export const OCR_MAX_BYTES = 8 * 1024 * 1024;
export const OCR_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

export function validateScreenshotFile(file: { type: string; size: number }): string | null {
  if (!(OCR_TYPES as readonly string[]).includes(file.type))
    return "Please choose a PNG, JPG or WebP screenshot of the airline message.";
  if (file.size <= 0) return "That file is empty — please choose the screenshot again.";
  if (file.size > OCR_MAX_BYTES) return "Screenshot is larger than 8 MB — please crop it or choose a smaller image.";
  return null;
}

export function cleanOcrText(raw: string, maxChars = 3000): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, maxChars);
}

export type OcrProgress = { status: string; progress: number };

export async function ocrScreenshot(file: File, onProgress?: (p: OcrProgress) => void): Promise<string> {
  const problem = validateScreenshotFile(file);
  if (problem) throw new Error(problem);
  // Lazy import: the OCR engine (~MBs of WASM + language data) is only
  // fetched when a passenger actually uploads a screenshot.
  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker(["eng", "hin"], 1, {
    logger: (m: { status: string; progress: number }) => onProgress?.({ status: m.status, progress: m.progress }),
  });
  try {
    const { data } = await worker.recognize(file);
    const text = cleanOcrText(data.text ?? "");
    if (text.length < 10)
      throw new Error("Could not read text from that screenshot. Try a clearer, cropped image — or paste the message text instead.");
    return text;
  } finally {
    await worker.terminate().catch(() => undefined);
  }
}
