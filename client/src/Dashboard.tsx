// Master-round client surfaces (13 Dec 2026): passenger dashboard +
// deterministic copilot, notification preferences, anonymised community
// analytics, secure document intelligence panel, and the Cloudflare
// Turnstile widget (rendered only when the server says it is configured).
import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./api";
import { IST_TIME_ZONE } from "./ist";
import { HoldToDelete } from "./HoldToDelete";

// ---- Turnstile -------------------------------------------------------------
declare global {
  interface Window {
    turnstile?: {
      render(el: HTMLElement, opts: Record<string, unknown>): string;
      reset(id?: string): void;
      remove(id?: string): void;
    };
  }
}

let turnstileScript: Promise<void> | null = null;
function loadTurnstileScript(): Promise<void> {
  if (!turnstileScript) {
    turnstileScript = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error("Could not load the human-check widget."));
      document.head.appendChild(script);
    });
  }
  return turnstileScript;
}

/**
 * Renders the Turnstile widget when the server has it configured and
 * reports the token up. When not configured, renders nothing and the
 * built-in arithmetic human-check remains the gate.
 */
export function TurnstileWidget({ onToken }: { onToken: (token: string) => void }) {
  const config = useQuery({ queryKey: ["public-config"], queryFn: () => api.getPublicConfig({}), staleTime: 300_000 });
  const siteKey = config.data?.turnstileSiteKey ?? null;
  const holder = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!siteKey || !holder.current) return;
    let cancelled = false;
    loadTurnstileScript()
      .then(() => {
        if (cancelled || !holder.current || !window.turnstile) return;
        widgetId.current = window.turnstile.render(holder.current, {
          sitekey: siteKey,
          callback: (token: string) => onToken(token),
          "expired-callback": () => onToken(""),
          "error-callback": () => { onToken(""); setFailed(true); },
        });
      })
      .catch(() => setFailed(true));
    return () => {
      cancelled = true;
      if (widgetId.current && window.turnstile) window.turnstile.remove(widgetId.current);
      widgetId.current = null;
    };
    // onToken is a stable setState wrapper from the parent.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteKey]);

  if (!siteKey) return null;
  return (
    <div className="mt-3">
      <div ref={holder} role="group" aria-label="Human verification" />
      {failed ? (
        <p role="alert" className="mt-1 text-sm font-semibold text-[var(--bad)]">
          The human-check widget could not load. You can still enter the details manually — the rights check is free.
        </p>
      ) : null}
    </div>
  );
}

// ---- Community analytics (anonymised, unverified) ---------------------------
function CellList({ title, cells }: { title: string; cells: Array<{ label: string; count: number }> }) {
  if (cells.length === 0) return null;
  const max = Math.max(...cells.map((c) => c.count));
  return (
    <div>
      <h3 className="text-sm font-extrabold">{title}</h3>
      <ul className="mt-2 space-y-1.5">
        {cells.map((c) => (
          <li key={c.label} className="flex items-center gap-2 text-sm">
            <span className="w-36 shrink-0 truncate font-semibold">{c.label}</span>
            <span aria-hidden className="h-2.5 rounded-full bg-[var(--accent-strong)]" style={{ width: `${Math.max(6, (c.count / max) * 120)}px` }} />
            <span>{c.count}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function CommunityPanel() {
  const q = useQuery({ queryKey: ["community"], queryFn: () => api.communityAnalytics({}), staleTime: 300_000 });
  return (
    <section aria-labelledby="community-heading" className="panel evidence-locker p-5 sm:p-6">
      <p className="text-xs font-extrabold tracking-widest text-[var(--accent)] uppercase">Community · unverified</p>
      <h2 id="community-heading" className="font-display mt-1 text-2xl font-semibold">What passengers are reporting</h2>
      {q.isPending ? <div role="status" aria-label="Loading community figures"><p className="mt-2 text-sm text-[var(--dim)]">Loading community figures…</p><div className="skeleton mt-3 h-20" aria-hidden /></div> : null}
      {q.isError ? <p role="alert" className="mt-2 text-sm font-semibold text-[var(--bad)]">Community figures could not be loaded.</p> : null}
      {q.data ? (
        <>
          <p className="mt-2 rounded-xl bg-[var(--warn-bg)] px-3 py-2 text-sm font-semibold text-[var(--warn)]">{q.data.disclaimer}</p>
          {q.data.totalCases == null ? (
            <p className="mt-3 text-sm text-[var(--dim)]">
              Not enough reported cases yet to show figures without risking passenger privacy
              (groups smaller than {q.data.minCellSize} are always hidden).
            </p>
          ) : (
            <>
              <p className="mt-3 text-sm"><strong>{q.data.totalCases}</strong> passenger-reported cases in total.</p>
              <div className="mt-4 grid gap-6 sm:grid-cols-2">
                <CellList title="By airline" cells={q.data.byAirline} />
                <CellList title="By departure airport/city" cells={q.data.byOrigin} />
                <CellList title="By disruption" cells={q.data.byDisruption} />
                <CellList title="By stated reason" cells={q.data.byReason} />
                <CellList title="By case status" cells={q.data.byStatus} />
                <CellList title="By month reported" cells={q.data.byMonth} />
              </div>
            </>
          )}
        </>
      ) : null}
    </section>
  );
}

// ---- Documents panel ---------------------------------------------------------
async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  let binary = "";
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

export function DocumentsPanel({ caseId, accessToken }: { caseId: number; accessToken: string }) {
  const queryClient = useQueryClient();
  const q = useQuery({
    queryKey: ["documents", caseId],
    queryFn: () => api.listDocuments({ id: caseId, accessToken }),
  });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const invalidate = () => void queryClient.invalidateQueries({ queryKey: ["documents", caseId] });

  const add = useMutation({
    mutationFn: async (file: File) => {
      if (file.size > 1_500_000) throw new Error("That file is too large (max about 1.5 MB). A screenshot or PDF is enough.");
      // Optional on-device OCR text for screenshots; the image itself is
      // sent once for validation/fingerprinting and is NOT stored.
      let extractedText = "";
      if (file.type.startsWith("image/")) {
        try {
          const { ocrScreenshot } = await import("./ocr");
          extractedText = await ocrScreenshot(file, () => undefined);
        } catch { extractedText = ""; }
      } else if (file.type === "text/plain") {
        extractedText = (await file.text()).slice(0, 8000);
      }
      return api.addDocument({
        id: caseId, accessToken, fileName: file.name,
        contentBase64: await fileToBase64(file), extractedText,
      });
    },
    onSuccess: (r) => {
      setError("");
      setNotice(`Attached as “${r.document.categoryLabel}”. The file itself was not stored — keep your original.`);
      invalidate();
    },
    onError: (e) => { setNotice(""); setError(e instanceof Error ? e.message : "Could not attach that file."); },
  });
  const remove = useMutation({
    mutationFn: (documentId: number) => api.deleteDocument({ id: caseId, accessToken, documentId }),
    onSuccess: () => { setNotice("Evidence record deleted."); invalidate(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not delete that record."),
  });

  return (
    <section aria-labelledby="documents-heading" className="panel p-5 sm:p-6">
      <h2 id="documents-heading" className="font-display text-2xl font-semibold">Evidence locker</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Attach your ticket, cancellation SMS screenshot, boarding pass, airline reply, refund proof or bills
        (PDF/PNG/JPG/WebP/text, up to ~1.5 MB). FogRescue checks the real file type, fingerprints it to catch
        duplicates, categorises it, and keeps <strong>only metadata plus masked text</strong> — the file itself
        is never stored and has no public link. Keep your originals.
      </p>
      <label className="mt-4 block text-sm font-bold" htmlFor={`doc-upload-${caseId}`}>Add evidence file</label>
      <input
        data-private="true"
        id={`doc-upload-${caseId}`}
        type="file"
        accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,application/pdf,image/png,image/jpeg,image/webp,text/plain"
        disabled={add.isPending}
        className="mt-1 block w-full rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm"
        onChange={(e) => { const f = e.target.files?.[0]; if (f) add.mutate(f); e.target.value = ""; }}
      />
      {add.isPending ? <p aria-live="polite" className="mt-2 text-sm font-semibold">Checking and categorising your file…</p> : null}
      {error ? <p role="alert" className="mt-2 rounded-xl bg-[var(--bad-bg)] px-3 py-2 text-sm font-semibold text-[var(--bad)]">{error}</p> : null}
      {notice ? <p aria-live="polite" className="mt-2 rounded-xl bg-[var(--good-bg)] px-3 py-2 text-sm font-semibold text-[var(--good)]">{notice}</p> : null}
      {q.data ? (
        <>
          <p className="mt-4 text-sm">
            Evidence locker: <strong>{q.data.evidence.present.length} kind{q.data.evidence.present.length === 1 ? "" : "s"} present · {q.data.evidence.missing.length} missing</strong> ({q.data.evidence.level})
            {q.data.evidence.present.length ? <> · Have: {q.data.evidence.present.join(", ")}</> : null}
            {q.data.evidence.missing.length ? <> · Missing: {q.data.evidence.missing.join(", ")}</> : null}
          </p>
          <p className="mt-1 text-xs text-[var(--dim)]">{q.data.evidence.note}</p>
          {q.data.documents.length === 0 ? (
            <p className="empty-state mt-3 text-sm font-semibold text-[var(--dim)]">No evidence attached yet. Add your ticket or airline message above.</p>
          ) : (
            <ul className="mt-3 divide-y divide-[var(--border)]">
              {q.data.documents.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-2 py-3 text-sm">
                  <span className="font-bold">{d.categoryLabel}</span>
                  <span className="text-[var(--dim)]">{d.fileName} · {d.mimeType} · {Math.ceil(d.sizeBytes / 1024)} KB</span>
                  <span className="text-xs text-[var(--dim)]" title={d.sha256}>fingerprint {d.sha256.slice(0, 10)}…</span>
                  <span className="ml-auto">
                    <HoldToDelete
                      label="Hold to delete"
                      pendingLabel="Deleting…"
                      durationMs={1000}
                      disabled={remove.isPending}
                      onConfirm={() => remove.mutate(d.id)}
                      ariaLabel={`Hold to delete evidence record ${d.fileName}. Release to cancel. Keyboard: hold Space, or press Enter twice.`}
                      className="rounded-full border border-[var(--border)] bg-white px-3 py-1.5 text-xs font-bold text-[var(--bad)]"
                    />
                  </span>
                </li>
              ))}
            </ul>
          )}
          {q.data.timeline.length ? (
            <>
              <h3 className="mt-5 text-sm font-extrabold">Evidence timeline</h3>
              <ol className="mt-2 space-y-1.5 text-sm text-[var(--dim)]">
                {q.data.timeline.map((t, i) => (
                  <li key={`${t.at}-${i}`}><time dateTime={t.at}>{new Date(t.at).toLocaleDateString("en-IN", { timeZone: IST_TIME_ZONE })}</time> · {t.label}</li>
                ))}
              </ol>
            </>
          ) : null}
        </>
      ) : q.isPending ? <p className="mt-3 text-sm text-[var(--dim)]">Loading evidence…</p> : null}
    </section>
  );
}

// ---- Dashboard + preferences -------------------------------------------------
export function DashboardPage({
  accessTokens, onOpenCase, onCheck, onLogin,
}: {
  accessTokens: string[];
  onOpenCase: (id: number) => void;
  onCheck: () => void;
  onLogin: () => void;
}) {
  const queryClient = useQueryClient();
  const q = useQuery({
    queryKey: ["dashboard", accessTokens.length],
    queryFn: () => api.getDashboard({ accessTokens }),
    // Next steps must never be stale: always refetch when the dashboard is
    // opened again after a case stage/reply change elsewhere.
    staleTime: 0,
    refetchOnMount: "always",
  });
  const [msg, setMsg] = useState("");
  const savePrefs = useMutation({
    mutationFn: (prefs: NonNullable<typeof q.data>["preferences"]) => api.updatePreferences(prefs),
    onSuccess: () => { setMsg("Preferences saved."); void Promise.all([queryClient.invalidateQueries({ queryKey: ["dashboard"] }), queryClient.invalidateQueries({ queryKey: ["notifications"] })]); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "Could not save preferences."),
  });
  const prefs = q.data?.preferences;
  const toggle = (key: "deadlineReminders" | "caseUpdates" | "weatherAlerts" | "copilotEnabled") => {
    if (prefs) savePrefs.mutate({ ...prefs, [key]: !prefs[key] });
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      <p className="eyebrow eyebrow-dark">Passenger control tower</p>
      <h1 className="font-display mt-2 text-3xl font-semibold sm:text-4xl">What needs your attention today?</h1>
      <p className="mt-1 text-[var(--dim)]">Urgent deadlines first, then your copilot's next steps. Nothing is ever sent on your behalf.</p>
      {q.isPending ? <div className="mt-6 grid gap-3" role="status" aria-label="Loading your dashboard"><p className="text-sm text-[var(--dim)]">Loading your dashboard…</p><div className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-hidden><div className="skeleton h-24" /><div className="skeleton h-24" /><div className="skeleton h-24" /><div className="skeleton h-24" /></div><div className="skeleton h-32" aria-hidden /></div> : null}
      {q.isError ? <div role="alert" className="mt-6 flex flex-wrap items-center gap-3 rounded-xl bg-[var(--bad-bg)] px-3 py-2 text-sm font-semibold text-[var(--bad)]"><span>Dashboard could not be loaded. Your cases are safe — please try again.</span><button type="button" disabled={q.isFetching} onClick={() => void q.refetch()} className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-sm font-semibold text-[var(--text)] shadow-sm transition hover:border-[var(--accent)] disabled:opacity-50">{q.isFetching ? "Retrying…" : "Retry"}</button></div> : null}
      {q.data ? (
        <>
          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3" role="list" aria-label="Case summary">
            {[
              ["Saved cases (account + guest)", q.data.totalCases],
              ["In your account", q.data.accountCases],
              ["Guest in this browser", q.data.guestCases],
              ["Open cases", q.data.openCases],
              ["Evidence files", q.data.documentsTotal],
              ["Unread notifications", q.data.unreadNotifications],
            ].map(([label, value]) => (
              <div key={label} role="listitem" className="panel stat-card p-4 pt-5">
                <p className="stat-num text-4xl font-extrabold">{value}</p>
                <p className="text-sm font-semibold text-[var(--dim)]">{label}</p>
              </div>
            ))}
          </div>

          {q.data.urgent.length ? (
            <section aria-labelledby="urgent-heading" className="panel mt-6 p-5 sm:p-6">
              <h2 id="urgent-heading" className="font-display text-2xl font-semibold">Urgent deadlines</h2>
              <ul className="mt-3 space-y-3">
                {q.data.urgent.map((u, i) => (
                  <li key={`${u.caseId}-${u.kind}-${i}`} className="flex flex-wrap items-center gap-2 text-sm">
                    <span className={`status-chip ${u.overdue ? "chip-bad" : "chip-warn"}`}>
                      {u.overdue ? "Overdue" : "Due"} {new Date(`${u.dueAt}T12:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: IST_TIME_ZONE })}
                    </span>
                    <span><strong>{u.title}</strong> — {u.message}</span>
                    <button type="button" onClick={() => onOpenCase(u.caseId)} className="tap ml-auto rounded-full border border-[var(--border)] bg-white px-3.5 py-1.5 text-xs font-bold">Open case</button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section aria-labelledby="copilot-heading" className="panel mt-6 p-5 sm:p-6">
            <h2 id="copilot-heading" className="font-display text-2xl font-semibold">Copilot — your next steps</h2>
            <p className="mt-1 text-sm text-[var(--dim)]">Deterministic guidance from your case status and DGCA deadlines. You review and send everything yourself.</p>
            {q.data.copilot.length === 0 ? (
              <div className="empty-state mt-4 text-sm text-[var(--dim)]">
                {q.data.totalCases === 0
                  ? <>No saved cases yet. <button type="button" onClick={onCheck} className="font-bold text-[var(--accent)] underline">Check your rights</button> to start one.</>
                  : q.data.openCases === 0
                  ? "All your cases are resolved or closed — nothing needs action. Keep documents until each case's retention date, then they are deleted automatically."
                  : "Your open cases are waiting on the airline or a deadline — no copilot step is due right now. Check Urgent deadlines above and paste any airline reply into the case reply checker."}
              </div>
            ) : (
              <ol className="timeline mt-4">
                {q.data.copilot.map((step, idx) => (
                  <li key={step.caseId} className="timeline-item text-sm"><span className="timeline-node" aria-hidden>{idx + 1}</span><div className="flex flex-wrap items-start gap-2 rounded-2xl bg-[var(--surface-2)] p-3.5">
                    <span className={`status-chip ${step.urgency === "now" ? "chip-bad" : step.urgency === "soon" ? "chip-warn" : "chip-neutral"}`}>
                      {step.urgency === "now" ? "Act now" : step.urgency === "soon" ? "Coming up" : "Later"}{step.dueAt ? ` · due ${new Date(`${step.dueAt}T12:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: IST_TIME_ZONE })}` : " · no exact date yet"}
                    </span>
                    <span className="min-w-0 flex-1"><strong>{step.action}</strong> · {step.title}<br /><span className="text-[var(--dim)]">{step.why}</span></span>
                    <button type="button" onClick={() => onOpenCase(step.caseId)} className="tap rounded-full border border-[var(--border)] bg-white px-3.5 py-1.5 text-xs font-bold">Open case</button>
                  </div></li>
                ))}
              </ol>
            )}
          </section>

          <section aria-labelledby="prefs-heading" className="panel mt-6 p-5 sm:p-6">
            <h2 id="prefs-heading" className="font-display text-2xl font-semibold">Notification preferences</h2>
            <p className="mt-1 text-sm text-[var(--dim)]">In-app notifications only — FogRescue does not email or push you.</p>
            {!q.data.signedIn ? (
              <p className="mt-3 text-sm">
                <button type="button" onClick={onLogin} className="font-bold text-[var(--accent)] underline">Log in</button>{" "}
                to save preferences across devices.
              </p>
            ) : prefs ? (
              <fieldset className="mt-4 grid gap-3" disabled={savePrefs.isPending}>
                <legend className="sr-only">Choose which in-app notifications you receive</legend>
                {([
                  ["deadlineReminders", "Deadline reminders", "Refund due dates, follow-up and AirSewa escalation nudges."],
                  ["caseUpdates", "Case updates", "Case saved and status-change notifications."],
                  ["weatherAlerts", "Weather alerts", "Fog-risk alerts for your airports (in-app only)."],
                  ["copilotEnabled", "Copilot next steps", "Show deterministic next-best-actions on this dashboard."],
                ] as const).map(([key, label, hint]) => (
                  <label key={key} className="flex cursor-pointer items-start gap-3 rounded-2xl border border-[var(--border)] px-4 py-3">
                    <input
                      type="checkbox"
                      checked={prefs[key]}
                      onChange={() => toggle(key)}
                      className="mt-1 h-5 w-5 shrink-0"
                      aria-describedby={`pref-${key}-hint`}
                    />
                    <span><span className="block text-sm font-bold">{label}</span>
                    <span id={`pref-${key}-hint`} className="block text-sm text-[var(--dim)]">{hint}</span></span>
                  </label>
                ))}
                <label className="flex flex-wrap items-center gap-3 rounded-2xl border border-[var(--border)] px-4 py-3 text-sm font-bold">
                  Preferred language
                  <select
                    value={prefs.language}
                    onChange={(e) => savePrefs.mutate({ ...prefs, language: e.target.value as "en" | "hi" })}
                    className="rounded-xl border border-[var(--border)] bg-white px-3 py-2 font-semibold"
                  >
                    <option value="en">English</option>
                    <option value="hi">हिन्दी (Hindi)</option>
                  </select>
                </label>
                <p className="text-sm text-[var(--dim)]">Hindi applies to your verdict and claim letter. Dashboard labels stay in English for now — we will not pretend otherwise.</p>
              </fieldset>
            ) : null}
            {msg ? <p aria-live="polite" className="mt-3 text-sm font-semibold">{msg}</p> : null}
          </section>

          {/* Community reports removed from dashboard until provenance/moderation are clear (review fix). */}
        </>
      ) : null}
    </main>
  );
}
