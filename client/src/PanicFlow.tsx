import { useEffect, useRef, useState } from "react";
import { ArrowRight, Camera, Check, MessageCircle, Plane, QrCode, ShieldCheck, Sparkles, X } from "lucide-react";
import { ocrScreenshot, validateScreenshotFile } from "./ocr";
import { istToday } from "./ist";
import {
  addDaysIso, parseBoardingPass, parseFlightNumberInput, parsePanicText,
  scrubPanicText, PANIC_DISRUPTION_LABELS,
  type PanicDisruption, type PanicParsed, type PanicReason,
} from "./panic";

// Panic flow (16 Dec 2026, Akshat approved preview): one small step at a
// time. Flight number + day chips, paste SMS, screenshot OCR, or boarding
// pass scan — all parsed on this device (client/src/panic.ts). No PNR is
// asked for or kept; the confirm card is the only gate before the verdict.

type Props = {
  sampleSms: string;
  onConfirm: (parsed: PanicParsed, evidence: string, source: string) => void;
  onFix: (parsed: PanicParsed, evidence: string, source: string) => void;
  onManual: () => void;
};

const chipCls = (active: boolean) =>
  `inline-flex min-h-[48px] items-center rounded-full border px-4 py-2 text-sm font-bold transition ${
    active
      ? "border-[var(--accent-strong)] bg-[var(--accent-strong)] text-[var(--on-accent)]"
      : "border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:border-[var(--accent)]"
  }`;
const inputCls =
  "w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-base text-[var(--text)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent)]/30";
const primaryCls =
  "inline-flex min-h-[52px] items-center justify-center gap-2 rounded-full bg-[var(--accent-strong)] px-6 py-3 text-base font-extrabold text-[var(--on-accent)] shadow-lg transition hover:brightness-110 disabled:opacity-60";
const ghostCls =
  "inline-flex min-h-[48px] items-center justify-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-5 py-2.5 text-sm font-bold text-[var(--text)] hover:border-[var(--accent)]";

function summaryLine(p: PanicParsed, todayIso: string): string {
  const spelled = p.flightDate ? new Date(`${p.flightDate}T12:00:00+05:30`).toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric",timeZone:"Asia/Kolkata"}) : "";
  const day = p.flightDate === todayIso ? `Today (${spelled})`
    : p.flightDate === addDaysIso(todayIso, 1) ? `Tomorrow (${spelled})`
    : p.flightDate === addDaysIso(todayIso, -1) ? `Yesterday (${spelled})`
    : spelled;
  return [
    p.flightNumber || "Flight number not spotted",
    p.origin && p.destination ? `${p.origin} → ${p.destination}` : "Route not spotted",
    day || "Date not spotted",
    p.disruptionType ? PANIC_DISRUPTION_LABELS[p.disruptionType] : "What happened?",
    p.departureTime && p.revisedDepartureTime ? `Scheduled ${p.departureTime} → revised ${p.revisedDepartureTime}` : p.departureTime ? `Scheduled ${p.departureTime}` : p.revisedDepartureTime ? `Revised ${p.revisedDepartureTime}` : "",
    p.delayHours != null ? `Delay ${p.delayHours}h` : "",
    p.reasonCategory === "fog_weather" ? "Reason given: fog"
      : p.reasonCategory === "unknown" ? "Reason: not told"
      : `Reason given: ${p.reasonCategory.replace("_", " ")}`,
  ].join(" · ");
}

export function PanicFlow({ sampleSms, onConfirm, onFix, onManual }: Props) {
  const todayIso = istToday();
  const [flightInput, setFlightInput] = useState("");
  const [dayOffset, setDayOffset] = useState(0);
  const [text, setText] = useState("");
  const [parsed, setParsed] = useState<PanicParsed | null>(null);
  const [evidence, setEvidence] = useState("");
  const [source, setSource] = useState("manual");
  const [flightError, setFlightError] = useState("");
  const [smsError, setSmsError] = useState("");
  const [mediaError, setMediaError] = useState("");
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrStatus, setOcrStatus] = useState("");
  const [scanning, setScanning] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanTimer = useRef<number | null>(null);

  const stopScan = () => {
    if (scanTimer.current) window.clearInterval(scanTimer.current);
    scanTimer.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setScanning(false);
  };
  useEffect(() => stopScan, []);

  const showParsed = (p: PanicParsed, ev: string, src = "manual") => {
    setSource(p.isDemo ? "demo" : src);
    setParsed(p);
    setEvidence(ev);
    setSmsError(""); setMediaError("");
    requestAnimationFrame(() =>
      document.getElementById("panic-confirm")?.scrollIntoView({ behavior: "smooth", block: "center" }));
  };

  const fromFlightNumber = () => {
    const p = parseFlightNumberInput(flightInput, addDaysIso(todayIso, dayOffset));
    if (!p) { setFlightError(flightInput.trim() ? "That flight number does not look right — type it like 6E 2341, as on your ticket." : "Enter your flight number first — like 6E 2341, on your ticket and the airport screen."); document.getElementById("panic-flight-number")?.focus(); return; }
    setFlightError(""); showParsed(p, "", "flight_number");
  };

  const fromText = (raw: string) => {
    if (raw.trim().length < 10) {
      setSmsError("Paste the airline's cancellation or delay message first — or tap “Try a DEMO sample message” below.");
      document.getElementById("sms-input")?.focus();
      return;
    }
    const p = parsePanicText(raw, todayIso);
    if (!p.flightNumber && !p.disruptionType) {
      setSmsError("We could not spot flight details in that text on this device. Try just the flight number above, or enter details manually.");
      return;
    }
    const scrubbed = scrubPanicText(raw);
    const combined = evidence && !evidence.includes(scrubbed) && raw !== sampleSms
      ? `${evidence}\n--- newer airline update ---\n${scrubbed}`.slice(0, 3000) : scrubbed;
    showParsed(combined === scrubbed ? p : parsePanicText(combined, todayIso), combined, raw === sampleSms ? "demo" : "sms");
  };

  const onScreenshot = async (file: File | undefined) => {
    if (!file) return;
    const problem = validateScreenshotFile(file);
    if (problem) { setMediaError(problem); return; }
    setMediaError(""); setOcrBusy(true); setOcrStatus("Reading screenshot on your device…");
    try {
      const textFromImage = await ocrScreenshot(file, (pr) =>
        setOcrStatus(`Reading screenshot on your device… ${Math.round(pr.progress * 100)}%`));
      const scrubbed = scrubPanicText(textFromImage);
      setText(scrubbed);
      setOcrStatus("Text read on your device — the image was not uploaded anywhere. Confirm below.");
      fromText(scrubbed); setSource("screenshot");
    } catch (e) {
      setOcrStatus("");
      setMediaError(e instanceof Error ? e.message : "Could not read that screenshot. Paste the message text instead.");
    } finally { setOcrBusy(false); }
  };

  const decodeBarcode = async (source: ImageBitmap | HTMLVideoElement): Promise<string | null> => {
    const Detector = (window as unknown as { BarcodeDetector?: new (o?: object) => { detect: (s: unknown) => Promise<{ rawValue: string }[]> } }).BarcodeDetector;
    if (!Detector) return null;
    const detector = new Detector({ formats: ["qr_code", "pdf417", "aztec", "data_matrix"] });
    const codes = await detector.detect(source);
    return codes[0]?.rawValue ?? null;
  };

  const onQrImage = async (file: File | undefined) => {
    if (!file) return;
    setMediaError("");
    try {
      const bitmap = await createImageBitmap(file);
      const raw = await decodeBarcode(bitmap);
      if (!raw) {
        setMediaError("No boarding-pass code could be read in this browser. Upload a screenshot instead — it is read on your device.");
        return;
      }
      const p = parseBoardingPass(raw, todayIso) ?? parsePanicText(raw, todayIso);
      showParsed(p, "", "boarding_pass");
    } catch {
      setMediaError("Could not read that image. Upload a screenshot of the ticket instead.");
    }
  };

  const startScan = async () => {
    setMediaError("");
    const Detector = (window as unknown as { BarcodeDetector?: unknown }).BarcodeDetector;
    if (!Detector || !navigator.mediaDevices?.getUserMedia) {
      setMediaError("Camera scanning is not supported in this browser. Upload a photo of the boarding pass instead — it is read on your device.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      streamRef.current = stream;
      setScanning(true);
      requestAnimationFrame(() => {
        if (videoRef.current) { videoRef.current.srcObject = stream; void videoRef.current.play(); }
      });
      scanTimer.current = window.setInterval(async () => {
        if (!videoRef.current) return;
        const raw = await decodeBarcode(videoRef.current).catch(() => null);
        if (raw) {
          stopScan();
          const p = parseBoardingPass(raw, todayIso) ?? parsePanicText(raw, todayIso);
          showParsed(p, "", "boarding_pass");
        }
      }, 600);
    } catch {
      setMediaError("Camera permission was not given. Upload a photo of the boarding pass instead.");
    }
  };

  const setDisruption = (d: PanicDisruption) =>
    setParsed((p) => p ? { ...p, disruptionType: d, missing: [...p.missing.filter((x) => !x.startsWith("What happened") && !x.startsWith("Delay length")), ...(d === "delayed" && p.delayHours == null ? ["Delay length (hours)"] : [])] } : p);
  const setReason = (r: PanicReason) =>
    setParsed((p) => p ? { ...p, reasonCategory: r, missing: p.missing.filter((x) => !x.startsWith("Reason")) } : p);

  return (
    <div aria-label="Panic flow — one small step">
      <ol className="flex flex-wrap gap-1.5" aria-label="Panic flow steps">
        <li className={chipCls(!parsed)}>1 · Tell us the flight</li>
        <li className={chipCls(!!parsed)}>2 · Confirm</li>
        <li className={chipCls(false)}>3 · Your next step</li>
      </ol>
      <p className="mt-4 text-xs font-extrabold tracking-widest text-[var(--accent)] uppercase">Flight cancelled or delayed?</p>
      <h2 className="font-display mt-1 text-3xl font-semibold text-[var(--text)]">Breathe. <em className="text-[var(--accent)]">One small step.</em></h2>
      <p className="mt-2 text-base leading-relaxed text-[var(--dim)]">
        No long form. No PNR. Pick whichever is easiest right now — we fill the rest.
        Everything is read on your device; name and PNR are removed, never kept.
      </p>

      <div className="mt-5 grid gap-4">
        <section aria-label="Just the flight number" className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
          <h3 className="flex items-center gap-2 font-extrabold text-[var(--text)]"><Plane className="h-5 w-5 text-[var(--accent)]" aria-hidden /> Just the flight number</h3>
          <p className="mt-1 text-sm text-[var(--dim)]">It is on your ticket and the airport screen.</p>
          <label htmlFor="panic-flight-number" className="mt-3 block text-sm font-bold text-[var(--text)]">Flight number</label>
          <input id="panic-flight-number" value={flightInput} onChange={(e) => { setFlightInput(e.target.value); if (flightError) setFlightError(""); }}
            onKeyDown={(e) => { if (e.key === "Enter") fromFlightNumber(); }}
            placeholder="Example only: 6E 2341" autoComplete="off" aria-invalid={!!flightError || undefined} aria-describedby={flightError ? "panic-flight-error" : undefined} className={`${inputCls} mt-1.5 flight-data`} />
          {flightError ? <p id="panic-flight-error" role="alert" className="mt-2 rounded-xl bg-[var(--bad-bg)] px-3 py-2 text-sm font-bold text-[var(--bad)]">{flightError}</p> : null}
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Flight day">
            {([[0, "Today"], [1, "Tomorrow"], [-1, "Yesterday"]] as const).map(([off, label]) => { const iso=addDaysIso(todayIso,off); const d=new Date(`${iso}T12:00:00+05:30`).toLocaleDateString("en-IN",{day:"numeric",month:"short",timeZone:"Asia/Kolkata"}); return (
              <button key={label} type="button" aria-pressed={dayOffset === off} onClick={() => setDayOffset(off)} className={chipCls(dayOffset === off)}>{label} · {d}</button>
            ); })}
          </div>
          <button type="button" onClick={fromFlightNumber} className={`${primaryCls} mt-4 w-full sm:w-auto`}>
            Check my rights <ArrowRight className="h-5 w-5" aria-hidden />
          </button>
        </section>

        <section aria-label="Paste the airline SMS" className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
          <h3 className="flex items-center gap-2 font-extrabold text-[var(--text)]"><MessageCircle className="h-5 w-5 text-[var(--accent)]" aria-hidden /> Paste the airline SMS</h3>
          <p className="mt-1 text-sm text-[var(--dim)]">We read it on your device and remove your name and PNR before anything is kept.</p>
          <label htmlFor="sms-input" className="mt-3 flex items-center gap-2 text-sm font-bold text-[var(--text)]">
            <Sparkles className="h-4 w-4 text-[var(--accent)]" aria-hidden /> Paste your cancellation / delay SMS or email
          </label>
          <textarea id="sms-input" data-private="true" value={text} onChange={(e) => { setText(e.target.value); if (smsError) setSmsError(""); }} rows={3} maxLength={3000}
            placeholder="Example only (fictional): Dear Passenger, your flight XX-0000 Delhi to Hyderabad has been cancelled due to low visibility…"
            aria-invalid={!!smsError || undefined} aria-describedby={smsError ? "panic-sms-error" : undefined} className={`${inputCls} mt-1.5`} />
          {smsError ? <p id="panic-sms-error" role="alert" className="mt-2 rounded-xl bg-[var(--bad-bg)] px-3 py-2 text-sm font-bold text-[var(--bad)]">{smsError}</p> : null}
          {text.trim().length >= 10 ? (() => { const tri = parsePanicText(text, todayIso);
            const pnr = /\bPNR\s*(?:is\s*)?[:#-]?\s*([A-Z0-9]{5,8})\b/i.exec(text)?.[1];
            const mask = (_v: string) => "••••••";
            return (
              <div className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] px-4 py-3" role="status">
                <p className="text-sm font-extrabold text-[var(--text)]">SMS triage <span className="font-semibold text-[var(--dim)]">(spotted on your device — you confirm next, this decides nothing)</span></p>
                <p className="mt-2 flex flex-wrap gap-2">
                  <span className="triage-chip">{tri.disruptionType === "cancelled" ? "Cancellation spotted" : tri.disruptionType ? `${PANIC_DISRUPTION_LABELS[tri.disruptionType]} spotted` : "Disruption type not spotted yet"}</span>
                  <span className="triage-chip flight-data">{tri.flightNumber || "Flight number not spotted"}</span>
                  <span className="triage-chip">{tri.reasonCategory === "fog_weather" ? "Fog / weather mentioned" : "Reason not spotted yet"}</span>
                </p>
                <p className="mt-3 text-sm font-extrabold text-[var(--text)]">PII x-ray</p>
                <p className="mt-1 text-sm text-[var(--dim)]">{pnr ? `PNR ${mask(pnr)} — removed before anything is kept, never in family messages` : "No PNR, email or phone spotted in this text."}</p>
              </div> ); })() : null}
          {text === sampleSms ? (
            <p className="mt-2 text-xs font-semibold text-[var(--dim)]">
              <span className="demo-badge">DEMO example — not your flight</span> This sample is made up so you can see how FogRescue works.
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2.5">
            <button type="button" onClick={() => fromText(text)} className={primaryCls}>
              Read on my device <ArrowRight className="h-5 w-5" aria-hidden />
            </button>
            <button type="button" onClick={() => { setText(sampleSms); setSmsError(""); }} className={ghostCls}>
              Try a DEMO sample message
            </button>
          </div>
        </section>

        <section aria-label="Screenshot or boarding pass" className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
          <h3 className="flex items-center gap-2 font-extrabold text-[var(--text)]"><Camera className="h-5 w-5 text-[var(--accent)]" aria-hidden /> Screenshot or boarding pass</h3>
          <p className="mt-1 text-sm text-[var(--dim)]">Read on your device only — the image is never uploaded. Only flight, date and route are kept.</p>
          <div className="mt-3 flex flex-wrap gap-2.5">
            <label className={`${ghostCls} cursor-pointer`}>
              <Camera className="h-4 w-4" aria-hidden /> {ocrBusy ? "Reading…" : "Upload screenshot"}
              <input aria-label="Upload airline message screenshot" data-private="true" type="file" accept="image/png,image/jpeg,image/webp" className="sr-only"
                disabled={ocrBusy} onChange={(e) => { void onScreenshot(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            <button type="button" onClick={() => void startScan()} className={ghostCls}>
              <QrCode className="h-4 w-4" aria-hidden /> Scan boarding pass
            </button>
            <label className={`${ghostCls} cursor-pointer`}>
              <QrCode className="h-4 w-4" aria-hidden /> Upload boarding pass photo
              <input aria-label="Upload boarding pass photo" data-private="true" type="file" accept="image/png,image/jpeg,image/webp" className="sr-only"
                onChange={(e) => { void onQrImage(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
          </div>
          {scanning ? (
            <div className="mt-3">
              <video ref={videoRef} playsInline muted aria-label="Boarding pass camera preview" className="w-full rounded-2xl border border-[var(--border)]" />
              <button type="button" onClick={stopScan} className={`${ghostCls} mt-2`}><X className="h-4 w-4" aria-hidden /> Stop camera</button>
            </div>
          ) : null}
          {ocrStatus ? <p role="status" className="mt-2 text-sm font-semibold text-[var(--dim)]">{ocrStatus}</p> : null}
          {mediaError ? <p role="alert" className="mt-2 rounded-xl bg-[var(--bad-bg)] px-3 py-2 text-sm font-bold text-[var(--bad)]">{mediaError}</p> : null}
        </section>
      </div>


      {parsed ? (
        <section id="panic-confirm" aria-label="Confirm your flight" className="mt-5 scroll-mt-24 rounded-3xl border-2 border-[var(--accent)] bg-[var(--surface)] p-4 sm:p-5">
          <p className="text-xs font-extrabold tracking-widest text-[var(--accent)] uppercase">Step 2 · Confirm, one tap</p>
          <h3 className="font-display mt-1 text-2xl font-semibold text-[var(--text)]">Is this your flight? {parsed.isDemo ? <span className="demo-badge">DEMO — not your flight, cannot be saved</span> : null}</h3>
          <p className="flight-data mt-2 flex flex-wrap items-center gap-1.5 text-sm font-extrabold text-[var(--text)]" aria-label={summaryLine(parsed, todayIso)}>
            {summaryLine(parsed, todayIso).split(" · ").filter(Boolean).map((part) => (
              <span key={part} className="max-w-full rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1 break-words">{part}</span>
            ))}
          </p>
          <p className="mt-3 text-sm font-bold text-[var(--text)]">What happened?</p>
          <div className="mt-1.5 flex flex-wrap gap-2" role="group" aria-label="What happened">
            {(Object.keys(PANIC_DISRUPTION_LABELS) as PanicDisruption[]).map((d) => (
              <button key={d} type="button" aria-pressed={parsed.disruptionType === d} onClick={() => setDisruption(d)} className={chipCls(parsed.disruptionType === d)}>
                {PANIC_DISRUPTION_LABELS[d]}
              </button>
            ))}
          </div>
          <p className="mt-3 text-sm font-bold text-[var(--text)]">Reason the airline gave</p>
          <div className="mt-1.5 flex flex-wrap gap-2" role="group" aria-label="Reason the airline gave">
            {([["fog_weather", "Fog / weather"], ["technical", "Technical"], ["unknown", "Not told"]] as [PanicReason, string][]).map(([r, label]) => (
              <button key={r} type="button" aria-pressed={parsed.reasonCategory === r} onClick={() => setReason(r)} className={chipCls(parsed.reasonCategory === r)}>{label}</button>
            ))}
          </div>
          {parsed.missing.length ? (
            <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">
              Still missing: <strong className="text-[var(--text)]">{parsed.missing.join(", ")}</strong> — the verdict will say what proof is needed. You can add it after.
            </p>
          ) : null}
          <div className="mt-4 flex flex-wrap gap-2.5">
            <button type="button" disabled={!parsed.disruptionType} onClick={() => onConfirm(parsed, evidence, source)} className={primaryCls}>
              <Check className="h-5 w-5" aria-hidden /> Yes, that's mine — show my rights
            </button>
            <button type="button" onClick={() => onFix(parsed, evidence, source)} className={ghostCls}>No, fix it</button>
          </div>
          {!parsed.disruptionType ? <p className="mt-2 text-sm font-semibold text-[var(--dim)]">Tap what happened above first — one tap.</p> : null}
        </section>
      ) : null}

      <p className="mt-4 flex flex-wrap items-center gap-3 text-xs leading-relaxed text-[var(--dim)]">
        <span className="inline-flex items-center gap-1.5"><ShieldCheck className="h-4 w-4 text-[var(--accent)]" aria-hidden />
          Why no PNR? It can cancel or change your booking, and airlines give no safe way to fetch it — so we never ask.</span>
        <button type="button" onClick={onManual} className="min-h-[48px] px-1 font-bold text-[var(--accent)] underline-offset-2 hover:underline">
          Enter details manually
        </button>
      </p>
    </div>
  );
}
