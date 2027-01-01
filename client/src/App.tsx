import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
AlertTriangle,
ArrowLeft,
ArrowRight,
House,
LogOut,
BadgeCheck,
BookOpenText,
CalendarClock,
Check,
ChevronDown,
CircleHelp,
Clock,
Info,
ClipboardCopy,
CloudFog,
Download,
FileText,
FolderOpen,
Landmark,
Lightbulb,
Mail,
MessageCircle,
Plane,
PlaneLanding,
PlaneTakeoff,
ReceiptText,
Scale,
SearchCheck,
Send,
Share2,
ShieldCheck,
Sparkles,
Trash2,
UserRound,
UtensilsCrossed,
X,
} from "lucide-react";
import { api, setAdminToken, type ApiResponse } from "./api";
import { heroImg } from "./heroImage";
import { mapImg } from "./mapImage";
import { DelayedPage, FamilyPage } from "./Delayed";
import { formatIstDateTime, formatIstTime, istToday, IST_TIME_ZONE } from "./ist";
import { filterWeatherEntries, searchWeatherEntries, visibilityBarPct, fogPillarHeight, fogPinStemPx, real3dPinPosition, mapLabelOffset, FOG_RISK_INDICATOR_LABEL, indiaOutlinePath, lastSuccessfulFetchAt, oldestSuccessfulFetchAt, projectIndia, formatVisibility, FRESHNESS_DEFINITION, RISK_COLORS, RISK_LEGEND, WEATHER_REFRESH_MS, weatherRefetchInterval, type WeatherRiskFilter } from "./weather";
import { DashboardPage, DocumentsPanel, TurnstileWidget } from "./Dashboard";
import { downloadPdf, sharePdf } from "./pdf";
import { HoldToDelete } from "./HoldToDelete";
import { PanicFlow } from "./PanicFlow";
import { parsePanicText, scrubPanicText, type PanicParsed } from "./panic";

function SafeAreaTopScrim({ backgroundColor }: { backgroundColor: string }) {
  return (
    <div
      aria-hidden
      className="pointer-events-none fixed inset-x-0 top-0 z-50"
      style={{ height: "env(safe-area-inset-top)", backgroundColor }}
    />
  );
}

// Aceternity-inspired 3D tilt, deliberately limited to showcase cards.
// Fine pointers only; touch, keyboard focus and reduced-motion stay flat.
function tiltMove(e: ReactPointerEvent<HTMLElement>) {
  if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
  if (!window.matchMedia("(hover: hover) and (pointer: fine)").matches) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const el = e.currentTarget;
  const r = el.getBoundingClientRect();
  const x = (e.clientX - r.left) / r.width;
  const y = (e.clientY - r.top) / r.height;
  el.style.setProperty("--tilt-x", `${((0.5 - y) * 7).toFixed(2)}deg`);
  el.style.setProperty("--tilt-y", `${((x - 0.5) * 9).toFixed(2)}deg`);
  el.style.setProperty("--glare-x", `${(x * 100).toFixed(1)}%`);
  el.style.setProperty("--glare-y", `${(y * 100).toFixed(1)}%`);
  el.dataset.tilting = "true";
}
function tiltReset(e: ReactPointerEvent<HTMLElement>) {
  const el = e.currentTarget;
  el.style.setProperty("--tilt-x", "0deg");
  el.style.setProperty("--tilt-y", "0deg");
  delete el.dataset.tilting;
}
const tiltProps = { onPointerMove: tiltMove, onPointerLeave: tiltReset, onPointerCancel: tiltReset };
function TiltCard({ children, className, as = "article" }: { children: ReactNode; className: string; as?: "article" | "li" }) {
  const Tag = as;
  return <Tag {...tiltProps} className={`tilt-showcase ${className}`}>{children}</Tag>;
}

type FieldProps = {
  name: string;
  maxLength?: number;
  min?: number;
  max?: number;
  step?: number;
  autoComplete?: string;
  inputMode?: "decimal" | "email" | "numeric" | "tel" | "text";
};

const field = (name: string, props: Omit<FieldProps, "name"> = {}): FieldProps => ({ name, ...props });

// Local field metadata mirrors the server action schemas. It replaces the
// hosted runtime's compile-time field macro without changing form behaviour.
const FIELDS = {
  extractEvidence: { text: field("text", { maxLength: 3000 }) },
  checkRights: {
    airline: field("airline", { maxLength: 80, autoComplete: "organization" }),
    flightNumber: field("flightNumber", { maxLength: 20 }),
    origin: field("origin", { maxLength: 60 }),
    destination: field("destination", { maxLength: 60 }),
    blockTimeHours: field("blockTimeHours", { min: 0, max: 30, step: 0.1, inputMode: "decimal" }),
    delayHours: field("delayHours", { min: 0, max: 96, step: 0.5, inputMode: "decimal" }),
    fareInr: field("fareInr", { min: 0, max: 10000000, step: 1, inputMode: "numeric" }),
    reasonText: field("reasonText", { maxLength: 300 }),
    evidenceText: field("evidenceText", { maxLength: 4000 }),
  },
  createCase: {
    passengerName: field("passengerName", { maxLength: 100, autoComplete: "name" }),
    contactEmail: field("contactEmail", { maxLength: 150, autoComplete: "email", inputMode: "email" }),
    pnr: field("pnr", { maxLength: 20 }),
  },
  saveClaimLetter: { letter: field("letter", { maxLength: 12000 }) },
  analyseReply: { replyText: field("replyText", { maxLength: 3000 }) },
  addCaseNote: {
    title: field("title", { maxLength: 200 }),
    detail: field("detail", { maxLength: 2000 }),
  },
};

// Character count for long fields (P2, 18 Dec 2026): limits were already
// enforced by FIELDS maxLength, but passengers could not see how much
// room was left until typing simply stopped.
function CharCount({ value, max }: { value: string; max: number }) {
  const near = value.length >= max * 0.9;
  return (
    <p className={`mt-1 text-right text-xs font-semibold ${near ? "text-[var(--warn)]" : "text-[var(--dim)]"}`} aria-label={`${value.length} of ${max} characters used`}>
      {value.length.toLocaleString("en-IN")} / {max.toLocaleString("en-IN")} characters
    </p>
  );
}

type Verdict = ApiResponse<typeof api, "checkRights">["verdict"];
type CaseDetail = ApiResponse<typeof api, "getCase">;
type Readiness = ApiResponse<typeof api, "checkRights">["readiness"];
type CaseSummary = ApiResponse<typeof api, "listCases">["cases"][number];
type View = "notfound" | "home" | "dashboard" | "delayed" | "family" | "check" | "cases" | "case" | "rights" | "privacy" | "terms" | "disclaimer" | "weather" | "login" | "register" | "forgot" | "reset" | "account";
type AuthUser={id:number;email:string;name:string};
async function authCall(path:string,body?:unknown){const r=await fetch(path,{method:body?"POST":"GET",headers:{"content-type":"application/json"},body:body?JSON.stringify(body):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error??"Request failed.");return j;}
function BackBar({label,onBack}:{label:string;onBack:()=>void}){return <div className="mx-auto max-w-6xl px-4 pt-5 sm:px-6"><button type="button" onClick={onBack} className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold text-[var(--text)] shadow-sm hover:border-[var(--accent)]" aria-label={`Back to previous page (you are on ${label})`}><ArrowLeft className="h-4 w-4" aria-hidden/> Back</button></div>;}
function AuthPage({ mode, go, onDone }: { mode: "login" | "register" | "forgot" | "reset"; go: (v: View) => void; onDone: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [showPw, setShowPw] = useState(false);
  const [token, setToken] = useState(() => new URLSearchParams(location.search).get("token") ?? "");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const title = { login: "Welcome back", register: "Create your account", forgot: "Forgot password", reset: "Reset password" }[mode];
  // Fail closed: registration / new reset requests stay hidden until the
  // server positively reports mailConfigured. Loading or a failed config
  // request is treated the same as unconfigured; login and redeeming an
  // existing reset link always stay available.
  const publicConfig = useQuery({ queryKey: ["public-config"], queryFn: () => api.getPublicConfig({}), staleTime: 300_000, retry: false });
  const mailConfigured = publicConfig.data?.mailConfigured === true;
  const mailUnavailable = (mode === "register" || mode === "forgot") && !mailConfigured;
  // Validation state must never leak across auth routes (register -> forgot).
  useEffect(() => { setErr(""); setMsg(""); setBusy(false); }, [mode]);
  const submit = async () => {
    if (mailUnavailable) { setErr("Password-reset email is not available right now."); return; }
    // Validate on this page first: an empty submit must say what is
    // missing, never flash "Please wait…" and silently reset.
    const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
    if (mode === "register" && !name.trim()) { setErr("Enter your name."); return; }
    if (mode !== "reset" && !emailOk) { setErr(email.trim() ? "Enter a valid email address." : "Enter your email address."); return; }
    if (mode === "reset" && !token.trim()) { setErr("Paste the reset token from your email first."); return; }
    if (mode !== "forgot" && !pw) { setErr("Enter your password."); return; }
    if ((mode === "register" || mode === "reset") && pw.length < 8) { setErr("Password must be at least 8 characters."); return; }
    setBusy(true); setErr(""); setMsg("");
    try {
      if (mode === "forgot") { const r = await authCall("/auth/forgot", { email }); setMsg(r.message + (r.devResetToken ? ` Dev reset token: ${r.devResetToken}` : "")); }
      else if (mode === "reset") { await authCall("/auth/reset", { token, password: pw }); setMsg("Password updated. Please log in."); }
      else { await authCall(mode === "register" ? "/auth/register" : "/auth/login", { name, email, password: pw }); onDone(); }
    } catch (e) { setErr(e instanceof Error ? e.message : "Failed."); } finally { setBusy(false); }
  };
  if (mailUnavailable) {
    return (
      <main className="mx-auto w-full max-w-md px-4 py-10">
        <div className="rounded-[28px] border border-[var(--border)] bg-white p-6 shadow-xl sm:p-8">
          <p className="text-xs font-extrabold tracking-widest text-[var(--accent)] uppercase">FogRescue account</p>
          <h1 className="font-display mt-2 text-3xl font-semibold">{title}</h1>
          {publicConfig.isPending
            ? <p className="mt-4 text-sm text-[var(--dim)]">Checking whether account email is available…</p>
            : <p role="note" className="mt-4 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-sm font-semibold text-[var(--text)]">{mode === "register"
              ? "New accounts are paused because password-reset email is not available yet. You can still check your rights without an account, and existing accounts can still log in."
              : "Password-reset email is not available right now, so no new reset link can be sent. If you already have a reset link, it can still be used before it expires."}</p>}
          <div className="mt-6 flex flex-wrap gap-4 text-sm font-semibold">
            <button onClick={() => go("login")} className="text-[var(--accent)]">Log in</button>
            <button onClick={() => go("check")} className="text-[var(--accent)]">Check my rights</button>
          </div>
        </div>
      </main>
    );
  }
  return (
    <main className="mx-auto w-full max-w-md px-4 py-10">
      <div className="rounded-[28px] border border-[var(--border)] bg-white p-6 shadow-xl sm:p-8">
        <p className="text-xs font-extrabold tracking-widest text-[var(--accent)] uppercase">FogRescue account</p>
        <h1 className="font-display mt-2 text-3xl font-semibold">{title}</h1>
        <p className="mt-2 text-sm text-[var(--dim)]">Checking rights is free for everyone, no account needed. Log in only to save and track your cases on any device.</p>
        <ul aria-label="What an account gives you" className="mt-4 grid gap-2 rounded-2xl bg-[var(--surface-2)] px-4 py-3 text-sm text-[var(--dim)]">
          <li><strong className="text-[var(--text)]">Saved cases</strong> — reopen your claim, letter and deadlines anytime.</li>
          <li><strong className="text-[var(--text)]">Deadline reminders</strong> — refund, follow-up and AirSewa dates in one place.</li>
          <li><strong className="text-[var(--text)]">Private by design</strong> — PNR encrypted and masked; FogRescue never emails the airline for you.</li>
        </ul>
        <div className="mt-6 grid gap-4">
          {mode === "register" ? <Field label="Your name"><input aria-label="Your name" data-private="true" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" placeholder="Your name" /></Field> : null}
          {mode !== "reset"
            ? <Field label="Email" hint={mode === "register" ? "We will use this email for your account and password reset. Reset email can be delayed or fail to arrive." : mode === "forgot" ? "The email you registered with. If an account exists, we will try to email a reset link; delivery can be delayed or fail." : "The email you registered with."}><input aria-label="Email" data-private="true" type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="you@example.com" /></Field>
            : <Field label="Reset token"><input aria-label="Reset token" data-private="true" className={inputCls} value={token} onChange={(e) => setToken(e.target.value)} /></Field>}
          {mode !== "forgot" ? (
            <Field label="Password" hint={mode === "register" ? "At least 8 characters. Never share it with anyone." : "Your FogRescue password."}>
              <span className="flex gap-2">
                <input aria-label="Password" data-private="true" type={showPw ? "text" : "password"} className={cx(inputCls, "min-w-0 flex-1")} value={pw} onChange={(e) => setPw(e.target.value)} autoComplete={mode === "register" ? "new-password" : "current-password"} placeholder="Enter your password" />
                <button type="button" aria-pressed={showPw} onClick={() => setShowPw((v) => !v)} className={btnGhost}>{showPw ? "Hide" : "Show"}</button>
              </span>
            </Field>
          ) : null}
          {err ? <p role="alert" className="rounded-xl bg-[var(--bad-bg)] px-3 py-2 text-sm font-semibold text-[var(--bad)]">{err}</p> : null}
          {msg ? <p className="rounded-xl bg-[var(--good-bg)] px-3 py-2 text-sm font-semibold break-all text-[var(--good)]">{msg}</p> : null}
          <button type="button" disabled={busy} onClick={submit} className={btnPrimary}>{busy ? "Please wait…" : mode === "login" ? "Log in" : mode === "register" ? "Create account" : mode === "forgot" ? "Send reset link" : "Reset password"}</button>
          <div className="flex flex-wrap gap-4 text-sm font-semibold">
            {mode !== "login" ? <button onClick={() => go("login")} className="text-[var(--accent)]">Log in</button> : null}
            {mailConfigured && mode !== "register" ? <button onClick={() => go("register")} className="text-[var(--accent)]">Create account</button> : null}
            {mailConfigured && mode !== "forgot" ? <button onClick={() => go("forgot")} className="text-[var(--accent)]">Forgot password?</button> : null}
          </div>
          <p className="text-xs leading-relaxed text-[var(--dim)]">No account is needed to check rights. Saving a case needs an account, so it stays available if you change phones. Older guest cases stay in this browser with a private access key and cannot be recovered if that key is lost. Passwords are hashed — FogRescue cannot see your password. {mailConfigured ? "Password-reset email can be delayed or fail to arrive; check your spam folder." : "Password-reset email is not available right now, so new accounts are paused. Existing accounts can still log in."}</p>
        </div>
      </div>
    </main>
  );
}
function AccountPage({user,go,onLogout,onDeleted}:{user:AuthUser|null;go:(v:View)=>void;onLogout:()=>void;onDeleted:()=>void}){
  const caseTokens=useMemo(()=>Object.values(loadCaseTokens()),[]);
  const cases=useQuery({queryKey:["cases"],queryFn:()=>api.listCases({accessTokens:caseTokens})});
  const reminders=useQuery({queryKey:["reminders"],queryFn:()=>api.getReminders({accessTokens:caseTokens})});
  const [privacyMsg,setPrivacyMsg]=useState("");
  const [privacyErr,setPrivacyErr]=useState("");
  const [exporting,setExporting]=useState(false);
  const [deleteOpen,setDeleteOpen]=useState(false);
  const [deletePw,setDeletePw]=useState("");
  const [deleteConfirm,setDeleteConfirm]=useState("");
  const [deleting,setDeleting]=useState(false);
  if(!user)return <main className="mx-auto max-w-md px-4 py-16 text-center"><h1 className="font-display text-3xl font-semibold">Log in to see your dashboard</h1><p className="mt-2 text-[var(--dim)]">Exporting your data and deleting your account need a signed-in account — guests cannot use them.</p><button onClick={()=>go("login")} className={cx(btnPrimary,"mt-6")}>Log in</button></main>;
  const next=reminders.data?.reminders?.[0];
  const exportData=async()=>{setExporting(true);setPrivacyErr("");setPrivacyMsg("");try{
    const r=await fetch("/account/export");if(!r.ok){const j=await r.json().catch(()=>({}));throw new Error(j.error??"Export failed.");}
    const blob=await r.blob();const url=URL.createObjectURL(blob);const a=document.createElement("a");
    a.href=url;a.download="fogrescue-my-data.json";document.body.appendChild(a);a.click();a.remove();URL.revokeObjectURL(url);
    setPrivacyMsg("Your data export has downloaded as fogrescue-my-data.json (PNRs masked).");
  }catch(e){setPrivacyErr(e instanceof Error?e.message:"Export failed.");}finally{setExporting(false);}};
  const deleteAccount=async()=>{setDeleting(true);setPrivacyErr("");try{
    await authCall("/account/delete",{password:deletePw,confirm:deleteConfirm});
    setDeleteOpen(false);onDeleted();
  }catch(e){setPrivacyErr(e instanceof Error?e.message:"Account deletion failed.");}finally{setDeleting(false);}};
  return <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6"><h1 className="font-display text-3xl font-semibold sm:text-4xl">Namaste, {user.name||user.email}</h1><p className="mt-1 text-[var(--dim)]">{user.email}</p>
  <section className="tower-card mt-6 p-5 sm:p-6" aria-label="Urgent travel help">
    <p className="text-xs font-extrabold tracking-widest uppercase text-amber-300">Urgent travel first</p>
    <h2 className="mt-1 text-2xl font-extrabold text-white">Flight delayed or cancelled today?</h2>
    <p className="mt-1 text-stone-300">Rebooking channels, family ETA and DGCA rights in one place — before deadlines and cases below.</p>
    <div className="mt-4 flex flex-wrap gap-3">
      <button type="button" onClick={()=>go("delayed")} className="rounded-2xl bg-gradient-to-b from-[#ffb52e] to-[#f2a81d] px-5 py-3 font-extrabold text-[#1a1205]">My flight is delayed →</button>
      <button type="button" onClick={()=>go("weather")} className="rounded-2xl border border-stone-500 px-5 py-3 font-bold text-white">Fog watch map</button>
      <button type="button" onClick={()=>go("check")} className="rounded-2xl border border-stone-500 px-5 py-3 font-bold text-white">Check rights</button>
    </div>
  </section>
  <div className="mt-6 grid gap-4 sm:grid-cols-3">
    <section className="next-action-card rounded-3xl p-5"><p className="flex items-center gap-2 text-xs font-extrabold tracking-widest uppercase text-[var(--terra-ink)]"><ArrowRight className="h-4 w-4" aria-hidden /> Next action</p><p className="mt-2 font-bold">{next?next.title:(cases.data?.cases.length?`${cases.data.cases.length} saved case${cases.data.cases.length===1?"":"s"} · no immediate deadline`:"No urgent deadline")}</p><p className="mt-1 text-sm text-[var(--dim)]">{next?next.message:(cases.data?.cases.length?"Open My cases to send or follow up your claim letter.":"Start a rights check when a flight is disrupted.")}</p></section>
    <section className="rounded-3xl border border-[var(--border)] bg-white p-5"><p className="text-xs font-extrabold tracking-widest uppercase text-[var(--dim)]">My cases</p><p className="font-display mt-2 text-4xl font-semibold">{cases.isLoading?"…":cases.data?.cases.length??0}</p><button onClick={()=>go("cases")} className="mt-2 font-semibold text-[var(--accent)]">Open cases →</button></section>
    <NotificationsPanel/>
    <section className="rounded-3xl border border-[var(--border)] bg-white p-5"><p className="text-xs font-extrabold tracking-widest uppercase text-[var(--dim)]">Account</p><button onClick={onLogout} className={cx(btnGhost,"mt-3")}><LogOut className="h-4 w-4"/> Log out</button></section>
    <section className="rounded-3xl border border-[var(--border)] bg-white p-5 sm:col-span-2" aria-label="Privacy: export or delete my data">
      <p className="text-xs font-extrabold tracking-widest uppercase text-[var(--dim)]">Your data &amp; privacy</p>
      <p className="mt-2 text-sm text-[var(--dim)]">Download everything FogRescue holds for your account (profile, cases with PNRs masked, notifications) as JSON, or permanently delete your account and its cases.</p>
      <div className="mt-3 flex flex-wrap gap-3">
        <button type="button" disabled={exporting} onClick={exportData} className={btnGhost}><Download className="h-4 w-4"/> {exporting?"Preparing…":"Export my data (JSON)"}</button>
        <button type="button" onClick={()=>{setDeleteOpen(true);setPrivacyErr("");}} className="inline-flex items-center gap-2 rounded-full border border-[var(--bad)] bg-white px-4 py-2 font-bold text-[var(--bad)]"><Trash2 className="h-4 w-4"/> Delete my account</button>
      </div>
      <p className="mt-3 text-xs text-[var(--dim)]">Honest caveat: deletion removes your data from the live database immediately, but encrypted backups taken before deletion may still contain a copy until those backups rotate or expire — FogRescue cannot reach into an already-taken backup to erase one account.</p>
      {privacyMsg?<p className="mt-3 rounded-xl bg-[var(--good-bg)] px-3 py-2 text-sm font-semibold text-[var(--good)]">{privacyMsg}</p>:null}
      {privacyErr&&!deleteOpen?<p role="alert" className="mt-3 rounded-xl bg-[var(--bad-bg)] px-3 py-2 text-sm font-semibold text-[var(--bad)]">{privacyErr}</p>:null}
    </section>
  </div>
  {cases.error?<div role="alert" className="mt-4 flex flex-wrap items-center gap-3 rounded-xl bg-[var(--bad-bg)] px-4 py-3 font-semibold text-[var(--bad)]"><span>Could not load your cases. Nothing was changed — please try again.</span><button type="button" disabled={cases.isFetching} onClick={()=>void cases.refetch()} className={btnGhost}>{cases.isFetching?"Retrying…":"Retry"}</button></div>:null}
  {deleteOpen?<div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="delete-account-title">
    <div className="w-full max-w-md rounded-[28px] bg-white p-6 shadow-xl">
      <h2 id="delete-account-title" className="font-display text-2xl font-semibold text-[var(--bad)]">Delete your account?</h2>
      <p className="mt-2 text-sm text-[var(--dim)]">This permanently deletes your account, all cases saved to it (including PNRs, evidence and claim letters), notifications and sessions. It cannot be undone. Encrypted backups taken earlier may retain a copy until they rotate or expire.</p>
      <div className="mt-4 grid gap-3">
        <Field label="Your password"><input aria-label="Password to confirm deletion" data-private="true" type="password" className={inputCls} value={deletePw} onChange={e=>setDeletePw(e.target.value)} autoComplete="current-password"/></Field>
        <Field label="Type DELETE to confirm"><input aria-label="Type DELETE to confirm" data-private="true" className={inputCls} value={deleteConfirm} onChange={e=>setDeleteConfirm(e.target.value)} autoComplete="off" placeholder="DELETE"/></Field>
      </div>
      {privacyErr?<p role="alert" className="mt-3 rounded-xl bg-[var(--bad-bg)] px-3 py-2 text-sm font-semibold text-[var(--bad)]">{privacyErr}</p>:null}
      <div className="mt-5 flex flex-wrap gap-3">
        <HoldToDelete label="Hold to delete my account" pendingLabel="Deleting…" durationMs={1600} disabled={deleting||deleteConfirm!=="DELETE"||deletePw.length===0} onConfirm={deleteAccount} className="rounded-full bg-[var(--bad)] px-5 py-2.5 font-bold text-white" />
        <button type="button" disabled={deleting} onClick={()=>setDeleteOpen(false)} className={btnGhost}>Cancel</button>
      </div>
    </div>
  </div>:null}
  </main>;
}


function NotificationsPanel(){
  const qc=useQueryClient();
  const q=useQuery({queryKey:["notifications"],queryFn:()=>api.listNotifications({}),staleTime:0,refetchOnMount:"always",refetchOnWindowFocus:true});
  const [markErr,setMarkErr]=useState("");
  // P1 (18 Dec 2026): optimistic mark-all-read with rollback. The list
  // updates instantly; if the server refuses, the previous unread state
  // is restored and the error is shown — never a silent false "read".
  const markRead=useMutation({
    mutationFn:()=>api.markNotificationsRead({}),
    onMutate:async()=>{
      setMarkErr("");
      await qc.cancelQueries({queryKey:["notifications"]});
      const previous=qc.getQueryData<ApiResponse<typeof api,"listNotifications">>(["notifications"]);
      if(previous)qc.setQueryData(["notifications"],{...previous,unread:0,notifications:previous.notifications.map(n=>({...n,read:true}))});
      return {previous};
    },
    onError:(e,_vars,ctx)=>{
      if(ctx?.previous)qc.setQueryData(["notifications"],ctx.previous);
      setMarkErr(e instanceof Error?e.message:"Could not mark notifications read. Please try again.");
    },
    onSettled:()=>{void Promise.all([qc.invalidateQueries({queryKey:["notifications"]}),qc.invalidateQueries({queryKey:["dashboard"]}),qc.invalidateQueries({queryKey:["account"]})]);},
  });
  const items=q.data?.notifications??[];
  return <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5" aria-label="Notifications">
    <div className="flex items-center justify-between gap-2"><p className="text-xs font-extrabold tracking-widest uppercase text-[var(--dim)]">Notifications{q.data&&q.data.unread>0?` (${q.data.unread} new)`:""}</p>
    {q.data&&q.data.unread>0?<button type="button" disabled={markRead.isPending} className="text-sm font-bold text-[var(--accent)] disabled:opacity-50" onClick={()=>markRead.mutate()}>{markRead.isPending?"Marking…":"Mark all read"}</button>:null}</div>
    <p className="mt-1 text-xs text-[var(--dim)]">In-app only — FogRescue does not email or message you.</p>
    {markErr?<p role="alert" className="mt-3 rounded-xl bg-[var(--bad-bg)] px-3 py-2 text-sm font-semibold text-[var(--bad)]">{markErr}</p>:null}
    {q.isLoading?<div className="mt-3 grid gap-2" role="status" aria-label="Loading notifications"><p className="text-sm text-[var(--dim)]">Loading notifications…</p><div className="skeleton h-14" aria-hidden /><div className="skeleton h-14" aria-hidden /></div>
    :q.isError&&!q.data?<div role="alert" className="mt-3 rounded-xl bg-[var(--bad-bg)] px-3 py-3 text-sm font-semibold text-[var(--bad)]"><p>Could not load notifications. This does not mean you have none — please try again.</p><button type="button" disabled={q.isFetching} onClick={()=>void q.refetch()} className={cx(btnGhost,"mt-2")}>{q.isFetching?"Retrying…":"Retry"}</button></div>
    :items.length===0?<p className="mt-3 text-sm text-[var(--dim)]">No notifications yet. Deadline reminders for your cases will appear here.</p>:
    <>{q.isError?<div role="alert" className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-[var(--warn-bg)] px-3 py-2 text-sm font-semibold text-[var(--warn)]"><span>Showing your last loaded notifications — refresh failed.</span><button type="button" disabled={q.isFetching} onClick={()=>void q.refetch()} className="font-bold underline underline-offset-2">{q.isFetching?"Retrying…":"Retry"}</button></div>:null}
    <ul className="mt-3 grid gap-2">{items.slice(0,8).map(n=><li key={n.id} className={`rounded-2xl border border-[var(--border)] px-3 py-2 text-sm ${n.read?"opacity-70":"bg-[var(--surface-2)]"}`}><p className="font-bold">{n.title}</p><p className="text-[var(--dim)]">{n.message}</p><p className="text-xs text-[var(--dim)]">{new Date(n.createdAt).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})}</p></li>)}</ul></>}
  </section>;
}
function WeatherPage({onCheck}:{onCheck:()=>void}){
  const [code,setCode]=useState("DEL");
  const [flight,setFlight]=useState("");
  const [date,setDate]=useState(()=>istToday());
  const [riskFilter,setRiskFilter]=useState<WeatherRiskFilter>("all");
  const [airportSearch,setAirportSearch]=useState("");
  const [map3d,setMap3d]=useState(()=>{try{return localStorage.getItem("fogrescue-map")!=="2d";}catch{return true;}}); useEffect(()=>{try{localStorage.setItem("fogrescue-map",map3d?"3d":"2d");}catch{}},[map3d]);
  const [hoverCode,setHoverCode]=useState<string|null>(null);
  const forceRef=useRef(false);
  const [lastAttemptAt,setLastAttemptAt]=useState<number|null>(null);
  const [paused,setPaused]=useState(()=>typeof document!=="undefined"&&(document.visibilityState!=="visible"||!navigator.onLine));
  useEffect(()=>{
    const update=()=>setPaused(document.visibilityState!=="visible"||!navigator.onLine);
    document.addEventListener("visibilitychange",update);
    window.addEventListener("online",update);
    window.addEventListener("offline",update);
    return ()=>{document.removeEventListener("visibilitychange",update);window.removeEventListener("online",update);window.removeEventListener("offline",update);};
  },[]);
  const refetchInterval=()=>weatherRefetchInterval({visibilityState:document.visibilityState,online:navigator.onLine});
  const q=useQuery({queryKey:["weather",code],queryFn:()=>api.airportWeather({airport:code,forceRefresh:forceRef.current}),retry:1,staleTime:WEATHER_REFRESH_MS,refetchInterval,refetchIntervalInBackground:false,refetchOnWindowFocus:true,refetchOnReconnect:true});
  const batch=useQuery({queryKey:["weather-batch"],queryFn:()=>api.airportWeatherBatch({forceRefresh:forceRef.current}),retry:1,staleTime:WEATHER_REFRESH_MS,refetchInterval,refetchIntervalInBackground:false,refetchOnWindowFocus:true,refetchOnReconnect:true});
  const [flightDateInvalid,setFlightDateInvalid]=useState(false);
  const fs=useMutation({mutationFn:()=>api.flightStatus({flightNumber:flight.trim(),date})});
  const refreshing=batch.isFetching||q.isFetching;
  const manualRefresh=async()=>{
    forceRef.current=true;
    setLastAttemptAt(Date.now());
    try{await Promise.allSettled([batch.refetch(),q.refetch()]);}
    finally{forceRef.current=false;}
  };
  const w=q.data;
  const entries=batch.data?.entries??[];
  const shown=searchWeatherEntries(filterWeatherEntries(entries,riskFilter),airportSearch);
  const riskCls=w?.fogRisk==="severe"||w?.fogRisk==="high"?"text-[var(--bad)]":w?.fogRisk==="moderate"?"text-[var(--warn,#b45309)]":"text-[var(--good)]";
  // Last SUCCESS = newest actual provider fetch among ok reports. Never
  // batch.generatedAt (assembly time; advances on cached/failed refresh)
  // and never react-query dataUpdatedAt (a retained-stale response is
  // still a "successful" query). Server field preferred, client recompute
  // as fallback for older payloads.
  const lastSuccessAt=batch.data?(batch.data.lastSuccessfulFetchAt?Date.parse(batch.data.lastSuccessfulFetchAt):lastSuccessfulFetchAt(entries)):null;
  const oldestSuccessAt=batch.data?(batch.data.oldestSuccessfulFetchAt?Date.parse(batch.data.oldestSuccessfulFetchAt):oldestSuccessfulFetchAt(entries)):null;
  const lastAttempt=Math.max(lastAttemptAt??0,batch.dataUpdatedAt||0,batch.errorUpdatedAt||0)||null;
  const batchStale=Boolean(batch.data&&(batch.error||entries.some(e=>e.refreshNote)));
  return <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
    <p className="eyebrow eyebrow-dark">Tower weather board</p>
    <h1 className="font-display mt-2 text-3xl font-semibold sm:text-4xl">Fog watch — airport weather</h1>
    <p className="mt-2 max-w-3xl text-[var(--dim)]">Observed airport weather (METAR) with Open-Meteo forecast fallback. The bands below are the <strong>{FOG_RISK_INDICATOR_LABEL}</strong>. This is context only — it never proves why your flight was delayed or cancelled, and never decides your DGCA rights.</p>
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <button type="button" onClick={manualRefresh} disabled={refreshing} className={btnGhost}>{refreshing?"Refreshing…":"Refresh now"}</button>
      <p className="text-sm text-[var(--dim)]" aria-live="polite">
        {lastSuccessAt?<>Last successful provider fetch {formatIstTime(lastSuccessAt)}{oldestSuccessAt&&oldestSuccessAt!==lastSuccessAt?<> · oldest airport data {formatIstTime(oldestSuccessAt)}</>:null}</>:"No successful provider fetch yet"}
        {lastAttempt?<> · Last attempt {formatIstTime(lastAttempt)}</>:null}
        {paused?" · Auto-refresh paused (tab hidden or offline) — it resumes when you return":" · Auto-refreshes every 10 minutes while this tab is visible"}
      </p>
    </div>
    {batch.data&&batch.error?<p role="alert" className="mt-3 rounded-2xl bg-[var(--bad-bg)] px-4 py-3 text-sm font-semibold text-[var(--bad)]">Refresh failed{batch.errorUpdatedAt?` at ${formatIstTime(batch.errorUpdatedAt)}`:""} — showing the last successful data{lastSuccessAt?` from ${formatIstTime(lastSuccessAt)}`:""} below. Nothing is guessed.</p>:null}
    <section className="panel mt-6 p-5 sm:p-6" aria-label="India airport weather-risk map and list">
      <h2 className="font-display text-2xl font-semibold">Airport weather risk across India</h2>
      <p className="mt-1 text-sm font-semibold">{batch.data?.label??"Weather risk only — this is not delay or cancellation data."}</p>
      <p className="mt-1 text-sm" role="status">Feed status: {batch.isLoading ? "loading…" : batch.error && !batch.data ? "unavailable — nothing guessed" : batchStale ? "degraded — some airports showing last-known-good retained data" : "live"} · Showing {shown.length} of {entries.length} airports{batch.data ? ` (${entries.filter(e=>e.status==="ok").length} reporting, ${batch.data.failures} unavailable)` : ""}{lastSuccessAt ? ` · Last updated ${formatIstTime(lastSuccessAt)}` : ""}</p>
      <p className="mt-1 text-sm font-semibold">{batch.data?.indicatorLabel??FOG_RISK_INDICATOR_LABEL}</p>
      {batch.isLoading?<div className="mt-4 grid gap-3" role="status" aria-label="Loading all airports"><p className="font-semibold">Loading all airports…</p><div className="skeleton h-24" aria-hidden /><div className="skeleton h-14" aria-hidden /><div className="skeleton h-14" aria-hidden /></div>:!batch.data?<p role="alert" className="mt-3 font-semibold text-[var(--bad)]">Airport weather list unavailable right now. Nothing is guessed — pick an airport below to try a single check, or press Refresh now.</p>:<>
      <p className="mt-1 text-sm text-[var(--dim)]">Sorted worst indicator first · Batch assembled {formatIstTime(batch.data.generatedAt)} (assembly time, not data time){lastSuccessAt?<> · Last successful provider fetch {formatIstTime(lastSuccessAt)}</>:null}{batchStale?" · STALE — some airports are showing retained data (see notes)":""} · {batch.data.summary.severe} severe, {batch.data.summary.high} high, {batch.data.summary.moderate} moderate, {batch.data.summary.low} low{batch.data.failures>0?`, ${batch.data.failures} unavailable (shown honestly, not guessed)`:""}</p>
      <p className="mt-1 text-xs text-[var(--dim)]">Source order: airport METAR observation first, then Open-Meteo forecast if no observation is available. Each airport below names its actual source and observation/forecast time. {FRESHNESS_DEFINITION}</p>
      <div className="mt-4 grid gap-5 md:grid-cols-[minmax(0,320px)_minmax(0,1fr)]">
        <figure className="order-2 md:order-1">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-sm font-extrabold">{map3d ? "Realistic 3D fog map" : "Flat fog map"} <span className="font-semibold text-[var(--dim)]">— pin height & colour = fog-risk band</span></p>
            <button type="button" aria-pressed={map3d} onClick={()=>setMap3d(v=>!v)} className="tap rounded-full border border-[var(--border)] bg-white px-3.5 py-1.5 text-sm font-bold">{map3d ? "Switch to 2D" : "Switch to 3D"}</button>
          </div>
          <div className="map-wrap">
          {map3d ? <div className="real3d-map" role="group" aria-label="Realistic 3D relief map of India with airport pins coloured by FogRescue fog-risk indicator. Schematic relief, not an official boundary and not to scale; use the list for exact values. Each pin is a button.">
            <img src={mapImg} alt="" aria-hidden="true" className="real3d-img" />
            {[...shown].sort((a,b)=>Number(a.airport.iata===hoverCode||a.airport.iata===code)-Number(b.airport.iata===hoverCode||b.airport.iata===code)).map(e=>{const pos=real3dPinPosition(e.airport.iata,e.airport.lat,e.airport.lon);return <button key={e.airport.iata} type="button" data-iata={e.airport.iata} aria-pressed={code===e.airport.iata} aria-label={`${e.airport.city} ${e.airport.iata}, ${e.fogRiskLabel}${e.visibilityM!=null?`, visibility ${e.visibilityM} metres`:", visibility unavailable"}`} title={`${e.airport.city} (${e.airport.iata}) — ${e.fogRiskLabel}${e.visibilityM!=null?`, visibility ${e.visibilityM} m`:", visibility unavailable"}`} onClick={()=>setCode(e.airport.iata)} onMouseEnter={()=>setHoverCode(e.airport.iata)} onMouseLeave={()=>setHoverCode(null)} onFocus={()=>setHoverCode(e.airport.iata)} onBlur={()=>setHoverCode(null)} className={`real3d-pin${code===e.airport.iata?" real3d-pin-selected":""}`} style={{left:`${pos.x}%`,top:`${pos.y}%`}}>
              <span className="real3d-chip" style={{background:RISK_COLORS[e.fogRisk]}}>{e.airport.iata}</span>
              <span className="real3d-stem" style={{height:fogPinStemPx(e.fogRisk),background:RISK_COLORS[e.fogRisk]}} aria-hidden="true" />
              <span className="real3d-dot" style={{background:RISK_COLORS[e.fogRisk]}} aria-hidden="true" />
            </button>;})}
            {(()=>{const he=shown.find(e=>e.airport.iata===hoverCode);if(!he)return null;const pos=real3dPinPosition(he.airport.iata,he.airport.lat,he.airport.lon);return <div className="map-tooltip" role="tooltip" style={{left:`${Math.min(84,Math.max(16,pos.x))}%`,top:`${Math.max(16,pos.y)}%`}}><strong>{he.airport.city} ({he.airport.iata})</strong><span>{he.status==="unavailable"?"Unavailable — nothing guessed":he.fogRiskLabel}</span><span>{he.visibilityM==null?"Visibility not reported":he.visibilityM>=10000?"Visibility 10 km+":`Visibility ${he.visibilityM} m`}{he.source?` · ${he.source}`:""}</span><span>Click to select this airport</span></div>;})()}
          </div> : <>
          <svg viewBox="0 0 295 330" className={`map-frame w-full max-w-[340px] rounded-3xl ${map3d ? "map-3d" : ""}`} role="group" aria-label="Flat 2D schematic map of India with airport markers coloured by FogRescue fog-risk indicator. Outline is schematic, not an official boundary and not to scale; use the list for exact values. Each marker is a button.">
            <defs>
              <linearGradient id="india-land" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#faf7f0" /><stop offset="55%" stopColor="#f0e6d2" /><stop offset="100%" stopColor="#e7d3ac" />
              </linearGradient>
              <pattern id="iso-grid" width="18" height="10" patternUnits="userSpaceOnUse" patternTransform="skewX(-32)">
                <path d="M0 0H18M0 0V10" fill="none" stroke="#ffffff" strokeWidth="0.7" opacity="0.5" />
              </pattern>
            </defs>
            {map3d ? <>
              <path d={indiaOutlinePath()} transform="translate(0 14)" fill="#44403c" opacity="0.55" aria-hidden="true"/>
              <path d={indiaOutlinePath()} transform="translate(0 9)" fill="#57534e" opacity="0.65" aria-hidden="true"/>
              <path d={indiaOutlinePath()} transform="translate(0 4)" fill="#78716c" opacity="0.8" aria-hidden="true"/>
            </> : null}
            <path d={indiaOutlinePath()} fill="url(#india-land)" stroke="#695047" strokeWidth="1.5" strokeLinejoin="round" aria-hidden="true"/>
            {map3d ? <path d={indiaOutlinePath()} fill="url(#iso-grid)" opacity="0.34" aria-hidden="true"/> : null}
            {[...shown].sort((a,b)=>{const ah=Number(a.airport.iata===hoverCode||a.airport.iata===code),bh=Number(b.airport.iata===hoverCode||b.airport.iata===code);if(ah!==bh)return ah-bh;const at=projectIndia(a.airport.lat,a.airport.lon).y-(map3d?fogPillarHeight(a.fogRisk):0),bt=projectIndia(b.airport.lat,b.airport.lon).y-(map3d?fogPillarHeight(b.fogRisk):0);return bt-at;}).map(e=>{const pt=projectIndia(e.airport.lat,e.airport.lon);const h=map3d?fogPillarHeight(e.fogRisk):0;const topY=pt.y-h;const off=mapLabelOffset(e.airport.iata);const lx=pt.x+off.dx;const ly=topY+off.dy;return <g key={e.airport.iata} role="button" tabIndex={0} aria-label={`${e.airport.city} ${e.airport.iata}, ${e.fogRiskLabel}${e.visibilityM!=null?`, visibility ${e.visibilityM} metres`:", visibility unavailable"}`} aria-pressed={code===e.airport.iata} onClick={()=>setCode(e.airport.iata)} onMouseEnter={()=>setHoverCode(e.airport.iata)} onMouseLeave={()=>setHoverCode(null)} onFocus={()=>setHoverCode(e.airport.iata)} onBlur={()=>setHoverCode(null)} onKeyDown={ev=>{if(ev.key==="Enter"||ev.key===" "){ev.preventDefault();setCode(e.airport.iata);}}} className="weather-map-dot cursor-pointer" data-iata={e.airport.iata}>
              <circle className="map-hit" cx={pt.x} cy={topY} r="6" aria-hidden="true"/><ellipse cx={pt.x} cy={pt.y+2} rx={code===e.airport.iata?10:7.5} ry="3" fill="#1c1917" opacity="0.25" aria-hidden="true"/>
              {h>0?<line x1={pt.x} y1={pt.y} x2={pt.x} y2={topY} stroke={RISK_COLORS[e.fogRisk]} strokeWidth={code===e.airport.iata?4:3} strokeLinecap="round" aria-hidden="true"/>:null}
              <circle className="map-marker" data-unavailable={e.status==="unavailable" || undefined} cx={pt.x} cy={topY} r={code===e.airport.iata||hoverCode===e.airport.iata?9:6.5} fill={RISK_COLORS[e.fogRisk]} stroke={code===e.airport.iata?"#1c1917":"#ffffff"} strokeWidth={code===e.airport.iata?2.4:1.6}><title>{e.airport.city} ({e.airport.iata}) — {e.fogRiskLabel}{e.visibilityM!=null?`, visibility ${e.visibilityM} m`:", visibility unavailable"}</title></circle>
              {h>0?<polygon className="map-iso-cap" points={`${pt.x},${topY-11} ${pt.x+8},${topY-6} ${pt.x},${topY-1} ${pt.x-8},${topY-6}`} fill={RISK_COLORS[e.fogRisk]} stroke="#ffffff" strokeWidth="1" opacity="0.92" aria-hidden="true"/>:null}<circle cx={pt.x-2} cy={topY-2} r="2" fill="#ffffff" opacity="0.75" aria-hidden="true"/>
              <text x={lx} y={ly} textAnchor={off.anchor} fontSize="8.5" fontWeight="800" fill="#1c1917" stroke="#ffffff" strokeWidth="2.5" paintOrder="stroke">{e.airport.iata}</text>
            </g>;})}
          </svg>
          {(()=>{const he=shown.find(e=>e.airport.iata===hoverCode);if(!he)return null;const pt=projectIndia(he.airport.lat,he.airport.lon);const topY=pt.y-(map3d?fogPillarHeight(he.fogRisk):0);const left=Math.min(88,Math.max(12,(pt.x/295)*100));const top=Math.max(18,(topY/330)*100);return <div className="map-tooltip" role="tooltip" style={{left:`${left}%`,top:`${top}%`}}><strong>{he.airport.city} ({he.airport.iata})</strong><span>{he.status==="unavailable"?"Unavailable — nothing guessed":he.fogRiskLabel}</span><span>{he.visibilityM==null?"Visibility not reported":he.visibilityM>=10000?"Visibility 10 km+":`Visibility ${he.visibilityM} m`}{he.source?` · ${he.source}`:""}</span><span>Click to select this airport</span></div>;})()}
          </>}
          </div>
          <figcaption className="mt-2 text-xs text-[var(--dim)]">{map3d ? "Realistic 3D relief of India (schematic terrain for orientation, not an official boundary, not to scale; no external map tiles). Taller pin = worse fog-risk band, from reported visibility." : "Flat 2D schematic map of India (not an official boundary, not to scale; no external map tiles). Marker colour = fog-risk band, from reported visibility."} Tap a pin, tab to it and press Enter, switch to {map3d?"2D":"3D"}, or use the accessible list beside the map for exact values.</figcaption>
          <ul className="mt-3 grid gap-1 text-xs" aria-label="FogRescue fog-risk indicator legend">
            {RISK_LEGEND.map(r=><li key={r.band} className="flex items-center gap-2"><span aria-hidden="true" className="inline-block h-3 w-3 shrink-0 rounded-full border border-white shadow" style={{background:RISK_COLORS[r.band]}}/><span><strong>{r.label}</strong> — {r.threshold}</span></li>)}
          </ul>
        </figure>
        <div className="order-1 md:order-2">
          <p className="mb-2 text-sm font-extrabold">Fog list first <span className="font-semibold text-[var(--dim)]">— worst first; hatched rows are stale/retained, never fresh.</span></p>
          <label className="mb-3 grid gap-1 text-sm font-bold">Search airports
            <input aria-label="Search airports" type="search" className={inputCls} value={airportSearch} onChange={e=>setAirportSearch(e.target.value)} placeholder="Example: Delhi, DEL or VIDP"/>
          </label>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Filter airports by FogRescue fog-risk indicator">
            {([["all","All airports"],["severe","Severe"],["high","High"],["moderate","Moderate"],["low","Low"],["unknown","Unavailable"]] as [WeatherRiskFilter,string][]).map(([r,label])=>
            <button key={r} type="button" aria-pressed={riskFilter===r} onClick={()=>setRiskFilter(r)} className={`tap rounded-full border px-3.5 py-1.5 text-sm font-bold ${riskFilter===r?"bg-[var(--accent-strong)] text-[var(--on-accent)] border-transparent":"bg-white border-[var(--border)] text-[var(--text)]"}`}>{label}{r!=="all"?` (${batch.data.summary[r]})`:""}</button>)}
          </div>
          <p className="mt-2 text-xs text-[var(--dim)]" aria-live="polite">Showing {shown.length} of {entries.length} airports{riskFilter!=="all"?` in the ${riskFilter} band`:""}{airportSearch.trim()?` matching “${airportSearch.trim()}”`:""}.</p>
          <ul className="mt-3 grid max-h-[420px] gap-2 overflow-y-auto pr-1">
            {shown.length===0?<li className="empty-state text-sm font-semibold text-[var(--dim)]">No airports match right now — try a different search or band. Nothing is guessed.</li>:shown.map(e=>
            <li key={e.airport.iata}><button type="button" onClick={()=>setCode(e.airport.iata)} aria-pressed={code===e.airport.iata} className={`weather-row w-full rounded-2xl border px-3.5 py-3 text-left ${e.freshness==="stale"||e.refreshNote?"stale-hatched ":""}${code===e.airport.iata?"border-[var(--accent)] bg-[var(--surface-2)]":"border-[var(--border)] bg-white"}`}>
              <span className="flex flex-wrap items-baseline gap-x-2"><strong>{e.airport.city} ({e.airport.iata})</strong>
              <span className="risk-chip" style={{color:RISK_COLORS[e.fogRisk]}}>{e.status==="unavailable"?"Unavailable":e.fogRiskLabel}</span>
              <FreshnessBadge label={e.source?`Freshness: ${e.freshness}${e.ageMinutes!=null?` · ${e.ageMinutes} min old`:""} · Source: ${e.source}`:"Freshness: unknown · Source: unavailable"} tone={freshnessTone(e.freshness)} />
              <span className="flight-data text-sm text-[var(--dim)]">{formatVisibility(e.visibilityM)}</span></span>
              {visibilityBarPct(e.visibilityM)!=null?<span className="visibility-bar mt-2 block" role="img" aria-label={`Visibility bar: ${e.visibilityM} metres on a scale up to 10 kilometres`}><span className="visibility-bar-marker" style={{left:`${visibilityBarPct(e.visibilityM)}%`}}/></span>:null}
              <span className="mt-0.5 block text-sm text-[var(--dim)]">{e.condition}</span>
              <span className="mt-0.5 block text-xs text-[var(--dim)]">{e.source?`${e.source} · ${e.kind==="observed"?"Observed":"Forecast"} ${e.observedAt?formatIstDateTime(e.observedAt):"time unknown"} · Freshness: ${e.freshness}${e.ageMinutes!=null?` (${e.ageMinutes} min old)`:''}`:e.error}</span>
              {e.refreshNote?<span className="mt-0.5 block text-xs font-semibold text-[var(--warn,#b45309)]">Stale/retained: {e.refreshNote}</span>:null}
            </button></li>)}
          </ul>
        </div>
      </div>
      <details className="mt-4 rounded-2xl bg-[var(--surface-2)] px-4 py-3 text-sm">
        <summary className="cursor-pointer font-bold">How the FogRescue fog-risk indicator works (methodology)</summary>
        <p className="mt-2">{batch.data.methodology}</p>
        <p className="mt-2">Sources in order: AviationWeather METAR (observed at the airport), then Open-Meteo model forecast. The page always labels which one you are seeing, when it was observed or forecast, and how old it is. {FRESHNESS_DEFINITION} A forecast is not an observation, and neither proves why a particular flight was disrupted.</p>
      </details>
      <p className="mt-3 text-sm font-semibold">{batch.data.disclaimer}</p>
      </>}
    </section>
    <div className="mt-6 flex flex-wrap gap-2" role="group" aria-label="Choose airport">
      {(w?.airports??[{iata:"DEL",city:"Delhi"},{iata:"BOM",city:"Mumbai"},{iata:"BLR",city:"Bengaluru"},{iata:"HYD",city:"Hyderabad"},{iata:"CCU",city:"Kolkata"},{iata:"LKO",city:"Lucknow"},{iata:"PAT",city:"Patna"},{iata:"IXC",city:"Chandigarh"}]).map(a=>
      <button key={a.iata} type="button" aria-pressed={code===a.iata} onClick={()=>setCode(a.iata)} className={`tap rounded-full border px-3.5 py-2 text-sm font-bold ${code===a.iata?"bg-[var(--accent-strong)] text-[var(--on-accent)] border-transparent":"bg-white border-[var(--border)] text-[var(--text)]"}`}>{a.city} {a.iata}</button>)}
    </div>
    <section className="panel mt-6 border-2 border-[var(--accent-strong)] p-5 sm:p-6" aria-live="polite" aria-label="Selected airport detail">
      {q.isLoading?<div role="status" aria-label="Loading airport weather"><p className="font-semibold">Loading airport weather…</p><div className="skeleton mt-3 h-16" aria-hidden /></div>:!w?<p role="alert" className="font-semibold text-[var(--bad)]">{q.error instanceof Error?q.error.message:"Weather unavailable right now. Nothing is guessed."}</p>:<>
        {q.error?<p role="alert" className="mb-3 rounded-2xl bg-[var(--bad-bg)] px-4 py-3 text-sm font-semibold text-[var(--bad)]">Refresh failed{q.errorUpdatedAt?` at ${formatIstTime(q.errorUpdatedAt)}`:""} — showing the last successful data for {w.airport.city} below.</p>:null}
        <p className="text-xs font-extrabold tracking-widest text-[var(--accent)] uppercase">Selected airport</p><div className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-1"><h2 className="font-display text-2xl font-semibold">{w.airport.city} (<span className="flight-data">{w.airport.iata} · {w.airport.icao}</span>)</h2>
        <span className={`risk-chip ${riskCls}`}>{w.fogRiskLabel}</span><FreshnessBadge label={`Freshness: ${w.freshness}${w.ageMinutes!=null?` · ${w.ageMinutes} min old`:""} · Source: ${w.source}`} tone={freshnessTone(w.freshness)} /></div>
        <p className="mt-1 text-xs font-semibold text-[var(--dim)]">{w.indicatorLabel}</p>
        <p className="mt-2 text-lg font-semibold">{w.condition}</p>
        <dl className="mt-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div className="metric-tile"><dt className="text-[var(--dim)] font-bold">Visibility</dt><dd className="flight-data text-base font-extrabold">{formatVisibility(w.visibilityM)}</dd></div>
          <div className="metric-tile"><dt className="text-[var(--dim)] font-bold">Temperature</dt><dd className="text-xl font-extrabold">{w.temperatureC==null?"—":`${w.temperatureC}°C`}</dd></div>
          <div className="metric-tile"><dt className="text-[var(--dim)] font-bold">Wind</dt><dd className="text-xl font-extrabold">{w.windKmh==null?"—":`${w.windKmh} km/h`}</dd></div>
          <div className="metric-tile"><dt className="text-[var(--dim)] font-bold">Humidity</dt><dd className="text-xl font-extrabold">{w.humidityPct==null?"—":`${w.humidityPct}%`}</dd></div>
        </dl>
        {visibilityBarPct(w.visibilityM)!=null?<div className="mt-4"><div className="visibility-bar" role="img" aria-label={`Visibility bar: ${w.visibilityM} metres, marker on a scale from 0 to 10 kilometres (square-root scale so fog values stay visible)`}><span className="visibility-bar-marker" style={{left:`${visibilityBarPct(w.visibilityM)}%`}}/></div><p className="flight-data mt-1.5 flex justify-between text-[11px] font-bold text-[var(--dim)]"><span>0 m</span><span>550 m</span><span>1 km</span><span>3 km</span><span>10 km+</span></p></div>:<p className="mt-4 text-sm font-semibold text-[var(--dim)]">Visibility not reported — no bar is drawn rather than guessing.</p>}
        <p className="mt-4 text-sm text-[var(--dim)]">Source: {w.source} · {w.kind==="observed"?"Observed":"Forecast"} {w.observedAt?<time dateTime={w.observedAt}>{formatIstDateTime(w.observedAt)}</time>:"time unknown"} · Freshness: <strong>{w.freshness}</strong>{w.ageMinutes!=null?` (${w.ageMinutes} min old)`:''} · Fetched <time dateTime={w.fetchedAt}>{formatIstTime(w.fetchedAt)}</time>{w.servedFromCache?" · served from 10-minute cache":""}</p>
        {w.refreshNote?<p className="mt-2 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-sm font-semibold text-[var(--warn,#b45309)]">Stale/retained: {w.refreshNote}</p>:null}
        {w.rawMetar?<p className="flight-data mt-2 break-all rounded-xl bg-[var(--surface-2)] px-3 py-2 text-xs"><span className="font-extrabold">METAR</span> {w.rawMetar}</p>:null}
        <p className="mt-3 text-sm font-semibold">{w.disclaimer}</p>
      </>}
    </section>
    <section className="panel mt-6 p-5 sm:p-6">
      <p className="eyebrow eyebrow-dark">Live status</p>
      <h2 className="font-display mt-1 text-2xl font-semibold">Flight status</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">Live status needs a flight-data provider key on the server. Without it FogRescue says so plainly — it never invents a status.</p>
      <div className="mt-4 flex flex-wrap gap-3">
        <label className="grid gap-1 text-sm font-bold">Flight number<input aria-label="Flight number" className={inputCls} value={flight} onChange={e=>setFlight(e.target.value)} placeholder="Example only: XX0000"/></label>
        <DateField label="Flight date (DD/MM/YYYY)" value={date} onChange={setDate} onValidityChange={setFlightDateInvalid} />
        <button type="button" disabled={!flight.trim()||!date||flightDateInvalid||fs.isPending} onClick={()=>fs.mutate()} className={`${btnPrimary} self-end`}>{fs.isPending?"Checking…":"Check flight"}</button>
      </div>
      {fs.error?<p role="alert" className="mt-3 font-semibold text-[var(--bad)]">Could not check that flight. Please try again.</p>:null}
      {fs.data?<div className="mt-4 rounded-2xl bg-[var(--surface-2)] p-4 text-sm" aria-live="polite">
        <p className="flight-data font-extrabold">{fs.data.configured?`${fs.data.flightNumber} · ${fs.data.status}`:"Live tracking not switched on yet"}</p>
        <p className="mt-1">{fs.data.message}</p>
        {fs.data.configured?<p className="mt-2">{fs.data.origin??"?"} → {fs.data.destination??"?"} · Scheduled departure {fs.data.scheduledDeparture??"—"} · Estimated {fs.data.estimatedDeparture??"—"}{fs.data.delayMinutes!=null?` · Delay ${fs.data.delayMinutes} min`:""}</p>:null}
      </div>:null}
      <button type="button" onClick={onCheck} className={`${btnGhost} mt-5`}>Flight disrupted? Check my DGCA rights →</button>
    </section>
  </main>;
}

// Case access tokens (legacy guest ownership): the server issues an
// unguessable token per case; this browser keeps tokens for unowned
// legacy guest cases in localStorage. Account-owned cases are opened by
// account ownership only — their token is never stored here and the
// server ignores it for any other account or guest.
const TOKEN_KEY = "fogrescue-case-tokens";
function loadCaseTokens(): Record<string, string> {
  try {
    const raw = localStorage.getItem(TOKEN_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}
function getCaseToken(id: number): string {
  return loadCaseTokens()[String(id)] ?? "";
}
function saveCaseToken(id: number, token: string) {
  if (!token) return;
  try {
    const all = loadCaseTokens();
    all[String(id)] = token;
    localStorage.setItem(TOKEN_KEY, JSON.stringify(all));
  } catch {
    // storage unavailable — case actions will ask again via list/open claim
  }
}
function forgetCaseToken(id: number) {
  try {
    const all = loadCaseTokens();
    delete all[String(id)];
    localStorage.setItem(TOKEN_KEY, JSON.stringify(all));
  } catch {
    // storage unavailable
  }
}

// Per-device id for the AI rate limit (round 3): a random UUID kept in this
// browser and sent with AI requests, so heavy use from one device hits its
// own ceiling instead of the caps everyone shares. It is not an account,
// not a fingerprint, and never leaves the AI actions.
const CLIENT_ID_KEY = "fogrescue-client-id";
function getClientId(): string {
  try {
    let id = localStorage.getItem(CLIENT_ID_KEY);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(CLIENT_ID_KEY, id);
    }
    return id;
  } catch {
    return "";
  }
}

type Facts = {
  airline: string;
  flightNumber: string;
  origin: string;
  destination: string;
  flightDate: string;
  departureTime: string;
  disruptionType: "cancelled" | "delayed" | "denied_boarding";
  reasonCategory: "fog_weather" | "atc" | "technical" | "crew_operations" | "overbooking" | "security" | "other" | "unknown";
  reasonText: string;
  noticeTiming: "over_2_weeks" | "2_weeks_to_24h" | "under_24h" | "at_airport" | "unknown";
  blockTimeHours: number | null;
  delayHours: number | null;
  checkedIn: boolean | null;
  contactProvided: boolean | null;
  bookingChannel: "airline_direct" | "agent_portal" | "unknown";
  paymentMethod: "credit_card" | "cash" | "other" | "unknown";
  fareInr: number | null;
  downgraded: boolean | null;
  ticketCostInr: number | null;
  preferredOption: "alternate" | "refund" | "undecided";
  // Task 4 exact facts: null = not asked / not sure, never assumed.
  noticeMinutesBeforeDeparture: number | null;
  missedConnectionSameTicket: boolean | null;
  alternateOffered: boolean | null;
  alternateDepartureAfterOriginalMinutes: number | null;
  passengerAcceptsAlternate: boolean | null;
  volunteer: boolean | null;
  confirmedTicket: boolean | null;
  reportedOnTime: boolean | null;
  deniedDueOvercapacity: boolean | null;
  bookedConnectingFlights: boolean | null;
  deniedFirstLeg: boolean | null;
  finalArrivalDelayMinutes: number | null;
  sectorType: "domestic" | "international" | null;
  downgradeDistanceKm: number | null;
  // Source date/times entered by the passenger (airport-local wall
  // clock). Kept inside Facts so the draft autosave, check, save and
  // reopened case all carry them; null = blank/unknown.
  notifiedAt: string | null;
  revisedDepartureAt: string | null;
  revisedCommunicatedAt: string | null;
  alternateDepartureAt: string | null;
  finalArrivalScheduledAt: string | null;
  finalArrivalActualAt: string | null;
};

const EMPTY_FACTS: Facts = {
  airline: "",
  flightNumber: "",
  origin: "",
  destination: "",
  flightDate: "",
  departureTime: "",
  disruptionType: "cancelled",
  // Never assume fog: the form starts at "Not told" and the passenger (or
  // the airline's own message) supplies the cause. A wrong assumed cause
  // flips the compensation answer.
  reasonCategory: "unknown",
  reasonText: "",
  noticeTiming: "unknown",
  blockTimeHours: null,
  delayHours: null,
  checkedIn: null,
  contactProvided: null,
  bookingChannel: "unknown",
  paymentMethod: "unknown",
  fareInr: null,
  downgraded: null,
  ticketCostInr: null,
  preferredOption: "undecided",
  noticeMinutesBeforeDeparture: null,
  missedConnectionSameTicket: null,
  alternateOffered: null,
  alternateDepartureAfterOriginalMinutes: null,
  passengerAcceptsAlternate: null,
  volunteer: null,
  confirmedTicket: null,
  reportedOnTime: null,
  deniedDueOvercapacity: null,
  bookedConnectingFlights: null,
  deniedFirstLeg: null,
  finalArrivalDelayMinutes: null,
  sectorType: null,
  downgradeDistanceKm: null,
  notifiedAt: null,
  revisedDepartureAt: null,
  revisedCommunicatedAt: null,
  alternateDepartureAt: null,
  finalArrivalScheduledAt: null,
  finalArrivalActualAt: null,
};

// Exact-fact time maths (Task 4): passengers enter date/times as shown
// on their ticket/message (airport-local wall clock). Differences are
// computed on the wall-clock values themselves, never through the
// browser timezone, so a phone set to another timezone cannot shift a
// 24-hour / 1-hour boundary. Passengers never calculate minutes.
export function wallClockMinutes(value: string): number | null {
  // Strict, fully anchored: hour 00-23, minute 00-59, real calendar
  // date, no trailing garbage. "10:60" must never normalise to 11:00
  // and silently move a legal boundary.
  const m = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi] = m.map(Number) as unknown as number[];
  const dt = new Date(Date.UTC(y!, mo! - 1, d!, h!, mi!));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo! - 1 || dt.getUTCDate() !== d) return null;
  return dt.getTime() / 60000;
}
export function scheduledDepartureWall(facts: Pick<Facts, "flightDate" | "departureTime">): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(facts.flightDate) || !/^\d{2}:\d{2}$/.test(facts.departureTime)) return null;
  return wallClockMinutes(`${facts.flightDate}T${facts.departureTime}`);
}
export function minutesBetweenWall(from: string, to: string): number | null {
  const a = wallClockMinutes(from), b = wallClockMinutes(to);
  return a == null || b == null ? null : Math.round(b - a);
}
// Switching what happened must never submit stale hidden exact facts
// from the previous scenario (e.g. denied-boarding answers riding
// along on a cancellation). Sector/distance survive only while a
// downgrade or delay still makes them relevant.
export function factsForDisruption(facts: Facts, disruptionType: Facts["disruptionType"]): Facts {
  const next: Facts = { ...facts, disruptionType };
  if (disruptionType !== "cancelled") {
    next.noticeMinutesBeforeDeparture = null;
    next.missedConnectionSameTicket = null;
    next.noticeTiming = "unknown";
    next.notifiedAt = null;
  }
  if (disruptionType !== "delayed") {
    next.delayHours = null;
    next.revisedDepartureAt = null;
    next.revisedCommunicatedAt = null;
  }
  if (disruptionType !== "denied_boarding") {
    next.alternateOffered = null;
    next.alternateDepartureAfterOriginalMinutes = null;
    next.passengerAcceptsAlternate = null;
    next.volunteer = null;
    next.confirmedTicket = null;
    next.reportedOnTime = null;
    next.deniedDueOvercapacity = null;
    next.bookedConnectingFlights = null;
    next.deniedFirstLeg = null;
    next.finalArrivalDelayMinutes = null;
    next.alternateDepartureAt = null;
    next.finalArrivalScheduledAt = null;
    next.finalArrivalActualAt = null;
  }
  if (next.alternateOffered !== true) {
    next.alternateDepartureAfterOriginalMinutes = null;
    next.passengerAcceptsAlternate = null;
    next.alternateDepartureAt = null;
  }
  if (next.bookedConnectingFlights !== true) {
    next.finalArrivalDelayMinutes = null;
    next.finalArrivalScheduledAt = null;
    next.finalArrivalActualAt = null;
  }
  if (disruptionType !== "delayed" && next.downgraded !== true) next.sectorType = null;
  if (next.downgraded !== true || next.sectorType !== "international") next.downgradeDistanceKm = null;
  // Full ticket cost is a downgrade-only fact (para 3.5.1 base); it is
  // not shared with fare/compensation caps, so it must not ride along
  // hidden after downgrade becomes No/Not sure.
  if (next.downgraded !== true) next.ticketCostInr = null;
  return next;
}

// DEMO date is dynamic (today + 2 days IST) so it never goes stale.
function sampleSms(): string {
  const d = new Date(`${istToday()}T12:00:00+05:30`);
  d.setDate(d.getDate() + 2);
  const when = d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
  return `Dear Passenger, we regret to inform you that your IndiGo flight XX-0000 (fictional demo number) from Delhi (DEL) to Hyderabad (HYD) on ${when}, departing 06:15, has been cancelled due to low visibility / fog at Delhi. PNR: X7K2PQ. You may opt for an alternate flight or a full refund through Manage Booking. We apologise for the inconvenience.`;
}

const AIRLINES = ["IndiGo", "Air India", "Air India Express", "SpiceJet", "Akasa Air", "Vistara", "Alliance Air", "Other"];


// ---- Honest Skycop/Flightright-inspired guides (16 Dec 2026) ----
// Problem-first entry, jurisdiction routing, outcome split, airline/airport
// and baggage guides. No EU amounts are ever shown for India departures,
// no fees/assignment, no fake trust numbers — DGCA decides India cases.
export const INDIAN_AIRPORTS: [string, string][] = [
  ["DEL", "Delhi"], ["BOM", "Mumbai"], ["BLR", "Bengaluru"], ["HYD", "Hyderabad"],
  ["MAA", "Chennai"], ["CCU", "Kolkata"], ["PNQ", "Pune"], ["AMD", "Ahmedabad"],
  ["JAI", "Jaipur"], ["LKO", "Lucknow"], ["PAT", "Patna"], ["GAU", "Guwahati"],
  ["COK", "Kochi"], ["GOI", "Goa"], ["IDR", "Indore"], ["BBI", "Bhubaneswar"],
  ["ATQ", "Amritsar"], ["IXC", "Chandigarh"], ["SXR", "Srinagar"], ["VNS", "Varanasi"],
];
const EU_AIRPORT_CODES = new Set(["FRA","MUC","BER","HAM","CDG","ORY","AMS","MAD","BCN","FCO","MXP","VIE","ZRH","BRU","CPH","ARN","OSL","HEL","WAW","PRG","BUD","ATH","LIS","DUB","KEF","RIX","TLL","VNO","OTP","SOF","ZAG","LJU","BTS","LUX","MLA","LCA"]);
const UK_AIRPORT_CODES = new Set(["LHR","LGW","STN","LTN","MAN","EDI","GLA","BHX","BRS","NCL","LPL","BFS"]);
export type Jurisdiction = { kind: "dgca" | "eu" | "uk" | "unknown"; label: string; note: string };
export function jurisdictionForDeparture(origin: string): Jurisdiction {
  const text = origin.trim().toLowerCase();
  if (!text) return { kind: "unknown", label: "Which law applies?", note: "Enter your departure airport — the law that governs your flight depends on where it departs from, not where you live." };
  const code = (text.match(/\b([a-z]{3})\b/)?.[1] ?? "").toUpperCase();
  if (INDIAN_AIRPORTS.some(([c, city]) => code === c || text.includes(city.toLowerCase())))
    return { kind: "dgca", label: "India departure — DGCA rules apply", note: "FogRescue checks your case clause by clause under DGCA CAR. EU compensation amounts do not apply to a flight departing India." };
  if (UK_AIRPORT_CODES.has(code) || /london|manchester|edinburgh|glasgow|birmingham/.test(text))
    return { kind: "uk", label: "UK departure — UK261 may apply, not DGCA", note: "A flight departing the UK is usually governed by UK261, not DGCA CAR. FogRescue does not calculate UK amounts — claim with the airline first, then the UK CAA / ADR scheme. The DGCA verdict below would not be the governing law for this departure." };
  if (EU_AIRPORT_CODES.has(code) || /frankfurt|munich|paris|amsterdam|madrid|barcelona|rome|milan|vienna|zurich|brussels|copenhagen|stockholm|oslo|helsinki|warsaw|prague|budapest|athens|lisbon|dublin/.test(text))
    return { kind: "eu", label: "EU/EEA departure — EU261 may apply, not DGCA", note: "A flight departing the EU/EEA is usually governed by EU261, not DGCA CAR. FogRescue does not calculate EU amounts — claim with the airline first, then the National Enforcement Body of the departure country. The DGCA verdict below would not be the governing law for this departure." };
  return { kind: "unknown", label: "Departure not recognised", note: "FogRescue's verdict uses DGCA rules for India departures. If you departed outside India, another law may govern — check before relying on the verdict." };
}
export type OutcomeBucket = "cash" | "refund" | "rebook" | "care" | "expenses";
export function outcomeBuckets(title: string): OutcomeBucket[] {
  const t = title.toLowerCase();
  if (/^refund timeline/.test(t)) return [];
  if (/alternate/.test(t) && /refund/.test(t)) return ["rebook","refund"];
  if (/compensation|cash|downgrade reimbursement/.test(t)) return ["cash"];
  if (/meal|hotel|refreshment|accommodation|facilit/.test(t)) return ["care"];
  if (/alternate|rebook|rerout/.test(t)) return ["rebook"];
  if (/refund/.test(t)) return ["refund"];
  return ["expenses"];
}
export function outcomeBucket(title: string): OutcomeBucket { return outcomeBuckets(title)[0] ?? "expenses"; }
const OUTCOME_LABELS: Record<OutcomeBucket, string> = {
  cash: "Cash compensation", refund: "Refund", rebook: "Rebooking / alternate flight",
  care: "Care — meals & hotel", expenses: "Expenses & other asks",
};
const OUTCOME_LABELS_HI: Record<OutcomeBucket, string> = {
  cash: "नकद मुआवज़ा", refund: "रिफंड", rebook: "दूसरी उड़ान / रीबुकिंग",
  care: "देखभाल — खाना व होटल", expenses: "खर्च व अन्य माँगें",
};
export function outcomeSplitSummary(items: { title: string; status: string }[]) {
  return (Object.keys(OUTCOME_LABELS) as OutcomeBucket[]).map((b) => {
    const mine = items.filter((i) => outcomeBuckets(i.title).includes(b));
    const eitherOr = mine.filter((i) => outcomeBuckets(i.title).length > 1);
    const separate = mine.filter((i) => outcomeBuckets(i.title).length === 1);
    // An alternate-flight-or-refund item is ONE choice, not two separate
    // owed outcomes. Count it once as a choice in each affected bucket and
    // label it either/or so the split never implies both will be paid.
    return { bucket: b, items: mine, eitherOr: eitherOr.length, separate: separate.length,
      entitled: mine.some((i) => i.status === "entitled"),
      ask: mine.some((i) => i.status === "ask" || i.status === "uncertain") };
  });
}
function OutcomeSplit({ items, lang = "en" }: { items: { title: string; status: string }[]; lang?: "en" | "hi" }) {
  const buckets = outcomeSplitSummary(items).map(({ bucket: b, items: mine, eitherOr, separate, entitled, ask }) => {
    const status = eitherOr && entitled
      ? (lang === "hi" ? "एक चुनें — आपकी पसंद" : "Either/or — your choice")
      : lang === "hi"
      ? entitled ? "मिलना चाहिए"
        : ask ? "माँगें / सबूत चाहिए"
        : mine.length ? "नहीं मिलता" : b === "expenses" ? "रसीदें रखें" : "इस निर्णय में नहीं"
      : entitled ? "Owed"
        : ask ? "Ask / needs proof"
        : mine.length ? "Not owed" : b === "expenses" ? "Keep receipts" : "Not in this verdict";
    const countLabel = eitherOr
      ? `${eitherOr} ${lang === "hi" ? "पसंद" : eitherOr === 1 ? "choice" : "choices"}${separate ? ` + ${separate}` : ""}`
      : mine.length ? String(mine.length) : "";
    return { b, status, countLabel };
  });
  return (
    <div aria-label={lang === "hi" ? "परिणामों का विभाजन" : "Outcome split"} className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-5">
      {buckets.map(({ b, status, countLabel }) => (
        <div key={b} className="rounded-2xl bg-[var(--surface)] px-3 py-2.5 text-[var(--text)]">
          <p className="text-xs font-extrabold tracking-wide uppercase text-[var(--dim)]">{lang === "hi" ? OUTCOME_LABELS_HI[b] : OUTCOME_LABELS[b]}</p>
          <p className="mt-0.5 text-sm font-extrabold">{status}{countLabel ? <span className="font-semibold text-[var(--dim)]"> · {countLabel}</span> : null}</p>
        </div>
      ))}
      <p className="outcome-split-note col-span-2 text-xs text-stone-300 sm:col-span-5">{lang === "hi" ? "नकद मुआवज़ा, रिफंड, दूसरी उड़ान और देखभाल अलग-अलग अधिकार हैं — साबित कोहरा नकद मुआवज़ा हटा सकता है, पर रिफंड/दूसरी उड़ान/देखभाल बने रह सकते हैं। खाना, होटल और कैब की रसीदें रखें; खर्च सबूत के साथ माँगे जाते हैं, गारंटी नहीं।" : "Cash and care are separate rights; alternate flight or refund is one either/or choice, not both. Proven fog can remove cash while that choice and care remain. Keep meal, hotel and cab receipts; expenses are claimed with proof, never guaranteed."}</p>
    </div>
  );
}

const STATUS_LABELS: Record<string, string> = {
  draft: "Draft",
  claim_ready: "Claim ready",
  sent: "Sent to airline",
  waiting: "Waiting for reply",
  reply_received: "Airline replied",
  follow_up: "Follow-up needed",
  airsewa_ready: "AirSewa-ready",
  resolved: "Resolved",
  closed: "Closed",
};

// Case progress tracker (round 3): the ordered journey of a claim, and the
// single next action for wherever the case currently sits. The next DATE
// comes from the deadline engine (getReminders), not from this table.
const PIPELINE: { status: CaseDetail["status"]; label: string }[] = [
  { status: "claim_ready", label: "Claim ready" },
  { status: "sent", label: "Sent" },
  { status: "waiting", label: "Waiting" },
  { status: "reply_received", label: "Airline replied" },
  { status: "follow_up", label: "Follow-up" },
  { status: "airsewa_ready", label: "AirSewa" },
  { status: "resolved", label: "Resolved" },
];

const NEXT_STEP_TEXT: Record<string, string> = {
  draft: "Finish the claim draft, then send it to the airline and mark it sent here.",
  claim_ready: "Send the claim letter below to the airline's customer care / Nodal Officer, then tap “Sent”.",
  sent: "Wait for the airline's reply — and note the refund deadline below. No reply in 7 days? Send a follow-up.",
  waiting: "Wait for the reply. The moment it arrives, paste it into the reply checker on this page.",
  reply_received: "Paste the airline reply into the reply checker below; then send the follow-up for anything still missing.",
  follow_up: "Send the follow-up draft. Still ignored? Escalate to the airline's Nodal Officer, then prepare the AirSewa pack.",
  airsewa_ready: "Download the AirSewa pack on this page and file it at airsewa.gov.in with your evidence attached.",
  resolved: "Resolved — nothing more to do. Keep your documents until the retention date shown on this page.",
  closed: "This case is closed.",
};

function progressText(status: string): string {
  const idx = PIPELINE.findIndex((p) => p.status === status);
  if (status === "closed") return "Closed";
  if (idx < 0) return STATUS_LABELS[status] ?? status;
  return `Step ${idx + 1} of ${PIPELINE.length} · ${PIPELINE[idx]?.label}`;
}

function cx(...parts: (string | false | undefined)[]): string {
  return parts.filter(Boolean).join(" ");
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-[var(--text)]">{label}</span>
      {children}
      {hint ? <span className="mt-1 block text-xs text-[var(--dim)]">{hint}</span> : null}
    </label>
  );
}

const inputCls =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-base text-[var(--text)] outline-none focus:border-[var(--accent)] focus:ring-2 focus:ring-[var(--accent-strong)]/30";
const btnPrimary =
  "cta-dark inline-flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#7d2735] to-[#571824] px-6 py-3.5 min-h-[49px] text-base font-extrabold tracking-tight text-[var(--on-accent)] shadow-[0_14px_30px_-10px_rgb(109_31_44/0.55)] transition hover:brightness-105 hover:-translate-y-px disabled:cursor-not-allowed disabled:opacity-50";
// DD/MM/YYYY text entry (review round 3): native date inputs render
// mm/dd/yyyy in many locales and silently swap day/month for Indian
// passengers. Accept day-first text, store ISO, echo spelled-out date.
export function parseDdMmYyyy(v: string): string {
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(v.trim());
  if (!m) return "";
  const d = Number(m[1]), mo = Number(m[2]), y = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return "";
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
export function isoToDdMmYyyy(iso: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split("-").reverse().join("/") : "";
}
export function spelledDate(iso: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  return new Date(`${iso}T12:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: IST_TIME_ZONE });
}
function DateField({ label, value, onChange, hint, onValidityChange }: { label: string; value: string; onChange: (iso: string) => void; hint?: string; onValidityChange?: (invalid: boolean) => void }) {
  const [text, setText] = useState(() => isoToDdMmYyyy(value));
  const [touched, setTouched] = useState(false);
  // Only sync from the parent when the user is not mid-edit: syncing on
  // every change erased impossible dates (31/02/2026) and let a stale
  // or empty date reach the verdict (live audit, 16 Dec 2026).
  useEffect(() => { if (!touched) setText(isoToDdMmYyyy(value)); }, [value, touched]);
  const invalid = text.trim() !== "" && parseDdMmYyyy(text) === "";
  useEffect(() => { onValidityChange?.(invalid); }, [invalid, onValidityChange]);
  return (
    <Field label={label} hint={invalid ? `“${text.trim()}” is not a real calendar date. Use DD/MM/YYYY, day first — for example 15/12/2026. Nothing is checked until this is fixed.` : value ? `We read this as ${spelledDate(value)}.` : hint ?? "Indian format DD/MM/YYYY: day first, then month."}>
      <input aria-label={label} inputMode="numeric" autoComplete="off" placeholder="DD/MM/YYYY" className={inputCls} value={text}
        aria-invalid={invalid || undefined}
        onChange={(e) => { setTouched(true); setText(e.target.value); onChange(parseDdMmYyyy(e.target.value)); }} />
    </Field>
  );
}
// Mask identifiers for on-screen display (screenshots). Copy/download/mail
// still use the real text, behind explicit "with real details" actions.
export function maskIdentifiers(text: string, known: (string|null|undefined)[] = []): string {
  let out = text
    .replace(/\bPNR\s*(?:is\s*)?[:#-]?\s*[A-Z0-9]{5,8}\b/gi, "PNR ••••••")
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, "•••@•••")
    .replace(/(?:\+91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}\b/g, "••••••••••");
  for (const k of known) { const v=(k??"").trim(); if (v.length>=3) out=out.split(v).join("•••"); }
  return out;
}
const btnGhost =
  "inline-flex min-h-[48px] items-center justify-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 shadow-sm text-sm font-semibold text-[var(--text)] transition hover:border-[var(--accent)] disabled:opacity-50";

// Human check (Phase 2, CAPTCHA-ready): when the AI reader is under burst
// load the server asks for a one-time challenge. The user answers here and
// the pending AI action retries with the proof attached.
function HumanCheck({
  challenge,
  answer,
  setAnswer,
  onRetry,
  busy,
}: {
  challenge: { id: string; question: string };
  answer: string;
  setAnswer: (s: string) => void;
  onRetry: () => void;
  busy: boolean;
}) {
  return (
    <div className="mt-3 rounded-2xl border border-[var(--warn)] bg-[var(--warn-bg)] px-4 py-3" role="group" aria-label="Human check">
      <p className="flex items-center gap-2 text-sm font-bold text-[var(--text)]">
        <ShieldCheck className="h-4 w-4 text-[var(--warn)]" aria-hidden /> Quick human check — the AI reader is very busy right now
      </p>
      <p className="mt-1 text-sm text-[var(--dim)]">{challenge.question} Answer it and tap retry — this keeps automated abuse from running up costs for everyone.</p>
      <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
        <input
          aria-label="Your answer to the human check"
          inputMode="numeric"
          className="w-28 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]"
          value={answer}
          onChange={(e) => setAnswer(e.target.value.replace(/[^0-9]/g, ""))}
          placeholder="Answer"
        />
        <button type="button" disabled={busy || answer.trim() === ""} onClick={onRetry} className={btnGhost}>
          {busy ? "Checking…" : "Retry with my answer"}
        </button>
      </div>
    </div>
  );
}

function isChallengeError(e: unknown): boolean {
  return e instanceof Error && e.message.includes("Human check needed");
}

// UI v3 reusable badges: the text label always carries the meaning —
// colour is only a secondary cue, never the sole signal.
type BadgeTone = "good" | "warn" | "bad" | "info" | "neutral";
function StatusBadge({ label, tone = "info" }: { label: string; tone?: BadgeTone }) {
  const Icon = tone === "good" ? BadgeCheck : tone === "bad" ? X : tone === "warn" ? AlertTriangle : tone === "neutral" ? CircleHelp : Info;
  return <span className={cx("status-chip status-badge", `status-badge-${tone}`)}><Icon className="h-3.5 w-3.5" aria-hidden />{label}</span>;
}
function FreshnessBadge({ label, tone = "info" }: { label: string; tone?: BadgeTone }) {
  const cls = tone === "good" ? "freshness-badge-good" : tone === "warn" ? "freshness-badge-warn" : tone === "neutral" ? "freshness-badge-neutral" : "";
  return <span className={cx("freshness-badge", cls)}><Clock className="h-3.5 w-3.5" aria-hidden />{label}</span>;
}
function freshnessTone(freshness: string): BadgeTone {
  return freshness === "fresh" ? "good" : freshness === "stale" ? "warn" : freshness === "unknown" ? "neutral" : "info";
}

function StatusPill({ status }: { status: string }) {
  const tone: BadgeTone =
    status === "resolved"
      ? "good"
      : status === "follow_up" || status === "airsewa_ready"
        ? "warn"
        : status === "closed"
          ? "neutral"
          : "info";
  return <StatusBadge label={STATUS_LABELS[status] ?? status} tone={tone} />;
}

function VerdictCard({ verdict, missing, readiness }: { verdict: Verdict; missing?: string[]; readiness?: Readiness }) {
  const [lang, setLang] = useState<"en" | "hi">("en");
  const [gateAgent, setGateAgent] = useState(false);
  const [verdictCopied, setVerdictCopied] = useState<"idle"|"copied"|"blocked">("idle");
  const ladder = [...verdict.items].sort((a, b) => ({ entitled: 0, ask: 1, uncertain: 1, not_entitled: 2 }[a.status] ?? 1) - ({ entitled: 0, ask: 1, uncertain: 1, not_entitled: 2 }[b.status] ?? 1));
  const hindi = verdict.hindi?.headline ? verdict.hindi : null;
  const iconFor = (s: string) =>
    s === "entitled" ? (
      <BadgeCheck className="mt-0.5 h-5 w-5 shrink-0 text-[var(--good)]" aria-hidden />
    ) : s === "not_entitled" ? (
      <X className="mt-0.5 h-5 w-5 shrink-0 text-[var(--bad)]" aria-hidden />
    ) : (
      <CircleHelp className="mt-0.5 h-5 w-5 shrink-0 text-[var(--warn)]" aria-hidden />
    );
  return (
    <section aria-label="DGCA decision cockpit verdict" className="decision-cockpit overflow-hidden rounded-[28px] border border-[var(--border)] bg-[var(--surface)] shadow-sm">
      <div className="cockpit-head px-5 py-5 sm:px-7">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="eyebrow text-amber-300">{lang === "hi" ? "DGCA निर्णय · CAR Section 3, Series M, Part IV" : "DGCA decision cockpit · CAR Section 3, Series M, Part IV"}</p>
          {hindi ? (
            <div role="group" aria-label="Result language" className="flex rounded-full border border-[var(--border)] bg-[var(--surface)] p-1">
              <button type="button" aria-pressed={lang === "en"} onClick={() => setLang("en")} className={cx("rounded-full px-3 py-1 text-sm font-bold", lang === "en" ? "bg-[var(--accent-strong)] text-[var(--on-accent)]" : "text-[var(--dim)]")}>English</button>
              <button type="button" aria-pressed={lang === "hi"} onClick={() => setLang("hi")} className={cx("rounded-full px-3 py-1 text-sm font-bold", lang === "hi" ? "bg-[var(--accent-strong)] text-[var(--on-accent)]" : "text-[var(--dim)]")}>हिंदी</button>
            </div>
          ) : null}
        </div>
        <button type="button" className="mt-3 inline-flex min-h-[48px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-sm font-bold text-[var(--text)]" onClick={async () => { const text = [lang === "hi" && hindi ? hindi.headline : verdict.headline, lang === "hi" && hindi ? hindi.summary : verdict.summary, ...ladder.map((i) => `• ${i.title} (${i.status.replace("_", " ")})${i.clause ? ` — ${i.clause}` : ""}: ${i.detail}`), verdict.refundTimeline, verdict.disclaimer].filter(Boolean).join("\n\n"); try { await navigator.clipboard.writeText(text); setVerdictCopied("copied"); } catch { setVerdictCopied("blocked"); } }}><ClipboardCopy className="h-4 w-4" aria-hidden /> {verdictCopied === "copied" ? (lang === "hi" ? "निर्णय कॉपी हो गया!" : "Verdict copied!") : verdictCopied === "blocked" ? (lang === "hi" ? "कॉपी नहीं हुआ — पाठ स्वयं चुनें" : "Copy blocked — select text manually") : (lang === "hi" ? "निर्णय कॉपी करें" : "Copy verdict")}</button>
        <h3 className="font-display mt-2 text-2xl leading-snug font-semibold text-white sm:text-3xl">{lang === "hi" && hindi ? hindi.headline : verdict.headline}</h3>
        <p className="mt-2 text-base leading-relaxed text-stone-300">{lang === "hi" && hindi ? hindi.summary : verdict.summary}</p>
        <div aria-label="Verdict receipt" className="verdict-receipt mt-4">
          <span><strong>{verdict.items.filter((i) => i.status === "entitled").length}</strong> {lang === "hi" ? "आपको मिलना चाहिए" : "owed to you"}</span>
          <span><strong>{verdict.items.filter((i) => i.status === "not_entitled").length}</strong> {lang === "hi" ? "नहीं मिलता" : "not owed"}</span>
          <span><strong>{verdict.items.filter((i) => i.status === "uncertain" || i.status === "ask").length}</strong> {lang === "hi" ? "सबूत / मानव जाँच चाहिए" : "needs proof / human"}</span>
        </div>
        <OutcomeSplit items={verdict.items} lang={lang} />
        {lang === "hi" && hindi ? (
          <ul aria-label="हिंदी परिणाम" className="mt-3 list-disc space-y-1.5 rounded-xl bg-[var(--surface)] px-6 py-3 text-base leading-relaxed text-[var(--text)]">
            {hindi.lines.map((l) => <li key={l}>{l}</li>)}
          </ul>
        ) : null}
        {verdict.consistency?.status === "needs_information" ? (
          <div role="alert" className="cockpit-panel mt-3 border border-amber-300/60">
            <p className="font-bold text-amber-200">{lang === "hi" ? "तथ्य ठीक करने हैं — केवल पूर्वावलोकन, अभी दावा न भेजें" : "Facts need correction — preview only, do not send a claim yet"}</p>
            <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-stone-200">{verdict.consistency.issues.map((i) => <li key={i}>{i}</li>)}</ul>
          </div>
        ) : null}
        {verdict.statedReason ? (
          <p className="cockpit-panel mt-3 text-sm leading-relaxed">
            <strong className="text-white">{lang === "hi" ? "एयरलाइन द्वारा बताया गया कारण:" : "Airline's stated reason:"}</strong> {verdict.statedReason}
            {verdict.extraordinary
              ? (lang === "hi" ? " — मुआवज़ा न मिलने का उत्तर तभी सही है जब यही आपकी उड़ान की असली, दर्ज वजह हो।" : " — the no-compensation answer holds only if this was the real, recorded cause of your flight's disruption.")
              : ""}
          </p>
        ) : null}
        {verdict.evidenceStrength && verdict.evidenceStrength.note ? (
          <div className="cockpit-panel mt-3">
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <strong>{lang === "hi" ? `दर्ज कानूनी तथ्य: ${verdict.evidenceStrength.level}` : `Legal facts recorded: ${verdict.evidenceStrength.level}`}</strong> <span className="text-stone-400">{lang === "hi" ? "(दस्तावेज़ और AirSewa तैयारी नीचे अलग से गिनी जाती है)" : "(documents attached and AirSewa readiness are counted separately below)"}</span>
              <span className="evidence-count">{missing && missing.length > 0 ? (lang === "hi" ? `${missing.length} चीज़ें अभी जुटानी हैं` : `${missing.length} item${missing.length === 1 ? "" : "s"} still to collect`) : (lang === "hi" ? "कोई सबूत बाकी नहीं बताया गया" : "No missing evidence listed")}</span>
            </p>
            <p className="mt-1.5 text-sm leading-relaxed text-stone-300">{verdict.evidenceStrength.note} Shown as a checklist, not a score — a percentage would pretend to a precision the facts do not support.</p>
          </div>
        ) : null}
        {verdict.ruleTrace?.length ? (<>
          <p className="mt-4 text-xs font-extrabold tracking-widest text-amber-300 uppercase">{lang === "hi" ? "नियम-चिह्न — यह निर्णय कैसे हुआ" : "Rule trace — how this verdict was reached"}</p>
          <ol aria-label="How this verdict was reached" className="rule-trace mt-2">
            {verdict.ruleTrace.map((s) => (
              <li key={s.step} className="rule-trace-step">
                <span className="rule-trace-node" aria-hidden>{s.step}</span>
                <span className="min-w-0"><strong>{s.label}</strong>
                <span className="mt-0.5 block text-stone-300">{s.detail}</span></span>
              </li>
            ))}
          </ol></>
        ) : null}
        {verdict.skeptic?.note ? (
          <div aria-label="Airline claim versus DGCA" className="cockpit-panel mt-3">
            <p className="text-sm font-bold">{lang === "hi" ? "एयरलाइन ने कहा बनाम तथ्यों से निकला निष्कर्ष — केवल एयरलाइन की बात न मानें" : "Airline said vs inferred — do not just take the airline's word"}</p>
            <div className="mt-2 grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg bg-[var(--surface-2)] px-3 py-2.5 text-[var(--text)]">
                <p className="text-xs font-bold tracking-wide uppercase text-[var(--dim)]">{lang === "hi" ? "एयरलाइन ने कहा" : "Airline said"}</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-sm">{verdict.skeptic.airlineClaims.map((c)=><li key={c}>{c}</li>)}</ul>
              </div>
              <div className="rounded-lg bg-[var(--good-bg)] px-3 py-2.5 text-[var(--text)]">
                <p className="text-xs font-bold tracking-wide uppercase text-[var(--dim)]">{lang === "hi" ? "आपके पुष्ट तथ्यों + DGCA से निष्कर्ष" : "Inferred from your confirmed facts + DGCA"}</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-sm">{verdict.skeptic.dgcaRequires.map((c)=><li key={c}>{c}</li>)}</ul>
              </div>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-stone-300">{verdict.skeptic.note}</p>
          </div>
        ) : null}
        {readiness ? (
          <div aria-label="AirSewa evidence readiness" className="cockpit-panel mt-3">
            <p className="flex flex-wrap items-center gap-2 text-sm"><strong>{lang === "hi" ? `AirSewa सबूत सूची: ${readiness.checklist.filter((c) => c.done).length} / ${readiness.checklist.length} तैयार` : `AirSewa evidence checklist: ${readiness.checklist.filter((c) => c.done).length} of ${readiness.checklist.length} ready`}</strong><span className="evidence-count">{readiness.level.replace("_"," ")}</span></p>
            <ul className="mt-2 space-y-1 text-sm">
              {readiness.checklist.map((c)=>(<li key={c.label} className="flex gap-2">{c.done?<Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" aria-hidden />:<X className="mt-0.5 h-4 w-4 shrink-0 text-red-300" aria-hidden />}<span>{c.label}{c.done?"":<span className="text-stone-300"> — {c.hint}</span>}</span></li>))}
            </ul>
            <p className="mt-1.5 text-sm text-stone-300">{readiness.note} Keep meal/hotel/cab receipts separately to attach.</p>
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2 px-5 pt-4 sm:px-7">
        <FreshnessBadge label={lang === "hi" ? `स्रोत: DGCA CAR · नियम सत्यापित ${verdict.verifiedOn}` : `Source: DGCA CAR · Rules verified ${verdict.verifiedOn}`} />
        <span className="text-xs font-semibold text-[var(--dim)]">{verdict.rulesVersion}</span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4 sm:px-7">
        <p className="text-sm font-extrabold">{lang === "hi" ? "अधिकारों की सूची (विवरण अंग्रेज़ी में — हिंदी सारांश ऊपर है)" : "Entitlement ladder"} <span className="font-semibold text-[var(--dim)]">{lang === "hi" ? "— सबसे मज़बूत पहले" : "— strongest first"}</span></p>
        <button type="button" onClick={() => setGateAgent(true)} className={btnGhost}>{lang === "hi" ? "गेट एजेंट को दिखाएँ" : "Show gate agent"}</button>
      </div>
      {gateAgent ? (
        <div role="dialog" aria-label="Show gate agent card" className="gate-agent-card mx-5 mt-3 sm:mx-7">
          <p className="text-xs font-extrabold tracking-widest text-amber-300 uppercase">{lang === "hi" ? "यह गेट एजेंट को दिखाएँ · इस कार्ड पर PNR नहीं है" : "Show this to the gate agent · No PNR on this card"}</p>
          <p className="font-display mt-2 text-2xl font-semibold text-white">{verdict.headline}</p>
          <ul className="mt-3 grid gap-2">
            {ladder.filter((i) => i.status === "entitled" || i.status === "ask").map((i) => (
              <li key={i.title} className="rounded-2xl bg-white/10 px-4 py-3 text-white"><strong>{i.title}</strong> <span className="flight-data text-sm text-amber-200">{i.clause}</span><span className="mt-0.5 block text-sm text-stone-200">{i.detail}</span></li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-stone-300">{lang === "hi" ? `कृपया इस बाधा की दर्ज वजह लिखित में बताएँ। नियम सत्यापित ${verdict.verifiedOn}।` : `Please confirm the recorded cause of this disruption in writing. Rules verified ${verdict.verifiedOn}.`}</p>
          <button type="button" onClick={() => setGateAgent(false)} className="mt-4 min-h-[48px] rounded-full bg-amber-400 px-5 font-extrabold text-[#1a1205]">{lang === "hi" ? "कार्ड बंद करें" : "Close gate agent card"}</button>
        </div>
      ) : null}
      <ol aria-label="Your entitlements, clause by clause" className="entitlement-ladder grid gap-3 px-5 py-4 sm:px-7">
        {ladder.map((item, rung) => (
          <li key={item.title} data-status={item.status} className="entitlement-card flex gap-3">
            {iconFor(item.status)}
            <div className="min-w-0">
              <p className="font-semibold text-[var(--text)]">{item.title}</p>
              <p className="mt-2 flex flex-wrap items-center gap-2">
                <StatusBadge
                  label={lang === "hi" ? (item.status === "entitled" ? "हक़ है" : item.status === "not_entitled" ? "हक़ नहीं है" : item.status === "ask" ? "एयरलाइन से माँगें" : "अनिश्चित — सबूत चाहिए") : (item.status === "entitled" ? "Entitled" : item.status === "not_entitled" ? "Not entitled" : item.status === "ask" ? "Ask the airline" : "Uncertain — needs proof")}
                  tone={item.status === "entitled" ? "good" : item.status === "not_entitled" ? "bad" : "warn"}
                />
                <span className="clause-badge"><Scale className="h-3.5 w-3.5" aria-hidden />{lang === "hi" ? "DGCA धारा" : "DGCA clause"}: {item.clause}</span>
              </p>
              <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">{item.detail}</p>
            </div>
            <span className="ladder-rung" aria-hidden>{rung + 1}</span>
          </li>
        ))}
      </ol>
      {verdict.humanReview ? (
        <div className="border-t border-[var(--border)] bg-[var(--warn-bg)] px-5 py-4 sm:px-7">
          <p className="flex items-center gap-2 text-sm font-bold text-[var(--warn)]">
            <UserRound className="h-4 w-4" aria-hidden /> This one needs a human look
          </p>
          <p className="mt-1.5 text-sm leading-relaxed text-[var(--text)]">{verdict.humanReview}</p>
        </div>
      ) : null}
      <p className="border-t border-[var(--border)] px-5 py-3 text-xs leading-relaxed text-[var(--dim)] sm:px-7">
        {verdict.rulesVersion} · Last verified {verdict.verifiedOn}. Plain-language summary — the official CAR text prevails.
      </p>
      <p className="border-t border-[var(--border)] px-5 py-3 text-xs leading-relaxed text-[var(--dim)] sm:px-7">
        How this was decided: AI/on-device reading only fills the form from your message; the verdict itself comes from FogRescue's fixed deterministic DGCA rules table ({verdict.rulesVersion}, verified {verdict.verifiedOn}) — never from a model. Independent guidance, not legal advice.
        {" "}<ReportIssue compact />
      </p>
      {verdict.disclaimer ? (
        <p className="border-t border-[var(--border)] px-5 py-3 text-xs leading-relaxed text-[var(--dim)] sm:px-7">{lang === "hi" && hindi ? hindi.disclaimer : verdict.disclaimer}</p>
      ) : null}
      {missing && missing.length > 0 ? (
        <div className="border-t border-[var(--border)] bg-[var(--warn-bg)] px-5 py-4 sm:px-7">
          <p className="flex items-center gap-2 text-sm font-bold text-[var(--warn)]">
            <AlertTriangle className="h-4 w-4" aria-hidden /> Evidence still missing — collect this to make your case strong
          </p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-[var(--text)]">
            {missing.map((m) => (
              <li key={m}>{m}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

// Shareable rights report (round 3): a plain-text summary of the verdict —
// flight, headline, entitlements with clauses, refund timeline, disclaimer
// — built by the server from flight facts only. It has no PNR, name, or
// contact field anywhere in its inputs, so it is always safe to forward to
// family or a travel group. The WhatsApp button shares the branded PDF file itself
// (Web Share API, download fallback); nothing is posted by FogRescue itself.
function ShareReport({ facts }: { facts: Facts }) {
  const [copied, setCopied] = useState(false);
  const q = useQuery({
    queryKey: ["share-report", JSON.stringify(facts)],
    queryFn: () => api.shareReport({ ...facts, language: "en" }),
  });
  const report = q.data?.report ?? "";
  const [shareNote, setShareNote] = useState("");
  const shareWhatsAppPdf = async () => {
    try {
      const how = await sharePdf("fogrescue-rights-report.pdf", "FogRescue rights report", report);
      setShareNote(how === "shared" ? "PDF shared - pick WhatsApp in the share sheet." : "This browser cannot share files directly, so the PDF downloaded instead - attach it in WhatsApp, or use the WhatsApp text link below.");
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") { setShareNote("Share cancelled. Use Download PDF or the WhatsApp text link instead."); return; }
      downloadPdf("fogrescue-rights-report.pdf", "FogRescue rights report", report);
      setShareNote("Direct PDF sharing is unavailable in this browser, so the PDF downloaded instead - attach it in WhatsApp, or use the WhatsApp text link below.");
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(report);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };
  return (
    <section aria-label="Share your rights report" className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
      <h3 className="flex items-center gap-2 font-bold">
        <Share2 className="h-5 w-5 text-[var(--accent)]" aria-hidden /> Share this result
      </h3>
      <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
        Send your rights summary to family or your travel group. The shared report contains your flight, what you're owed, and the
        DGCA clauses — <strong className="text-[var(--text)]">never your PNR, name, or contact details</strong>.
      </p>
      <div className="mt-4 flex flex-wrap gap-2.5">
        <button type="button" disabled={!report} onClick={() => void shareWhatsAppPdf()} aria-label="Share PDF on WhatsApp — rights report" className={cx("inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl px-5 py-3 text-base font-bold shadow-sm transition", report ? "bg-[#0f6b34] text-white hover:brightness-105" : "cursor-wait bg-[var(--surface-2)] text-[var(--dim)]")}>
          <MessageCircle className="h-5 w-5" aria-hidden /> {q.isPending ? "Preparing PDF — please wait…" : q.error ? "PDF not ready — retry above" : "Share PDF on WhatsApp"}
        </button>
        <a aria-label="WhatsApp text — share report text" href={report ? `https://wa.me/?text=${encodeURIComponent(report)}` : undefined} target="_blank" rel="noreferrer" aria-disabled={!report || undefined} className={cx(btnGhost, !report && "pointer-events-none opacity-50")}>
          <MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp text
        </a>
        <button type="button" disabled={!report} onClick={() => downloadPdf("fogrescue-rights-report.pdf", "FogRescue rights report", report)} className={btnGhost}>
          <Download className="h-4 w-4" aria-hidden /> Download PDF
        </button>
        <button type="button" disabled={!report} onClick={() => void copy()} className={btnGhost}>
          <ClipboardCopy className="h-4 w-4" aria-hidden /> {copied ? "Copied!" : "Copy report text"}
        </button>
      </div>
      {shareNote ? <p className="mt-3 text-sm font-semibold text-[var(--dim)]">{shareNote}</p> : null}
      {q.error ? (
        <p role="alert" className="mt-3 text-sm font-semibold text-[var(--bad)]">
          Could not prepare the share report. Your verdict above is unaffected. <button type="button" className="underline" onClick={() => void q.refetch()}>Retry preparing PDF</button>
        </p>
      ) : null}
    </section>
  );
}

// Clean wine/brass theme (15 Dec 2026, Akshat approved preview v3):
// light porcelain / dark espresso-plum, choice saved, system first visit.
type ThemeMode = "light" | "dark";
function initialTheme(): ThemeMode {
  const attr = document.documentElement.dataset.theme;
  if (attr === "dark" || attr === "light") return attr;
  try {
    const saved = localStorage.getItem("fogrescue-theme");
    if (saved === "dark" || saved === "light") return saved;
  } catch { /* private mode */ }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
function ThemeToggle({ theme, onToggle }: { theme: ThemeMode; onToggle: () => void }) {
  const dark = theme === "dark";
  return (
    <button type="button" onClick={onToggle} aria-pressed={dark}
      aria-label={dark ? "Dark mode — switch to light mode" : "Light mode — switch to dark mode"}
      className="theme-toggle">
      <span>{dark ? "Light mode" : "Dark mode"}</span>
      <span className="theme-toggle-track" aria-hidden><span className="theme-toggle-knob" aria-hidden /></span>
    </button>
  );
}

function HelpAssistant({ go }: { go: (v: View) => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open ]);
  const jump = (v: View) => { setOpen(false); go(v); };
  return (
    <div className="help-assistant">
      {open ? (
        <section role="dialog" aria-label="FogRescue assistant" className="help-assistant-panel">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-semibold">FogRescue Assistant</h2>
              <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">Quick help, one step at a time. DGCA rules decide your rights — never AI guesswork, and nothing is sent for you.</p>
            </div>
            <button type="button" aria-label="Close assistant" onClick={() => setOpen(false)} className="shrink-0 rounded-full border border-[var(--border)] p-2"><X className="h-4 w-4" aria-hidden /></button>
          </div>
          <div className="mt-4 grid gap-2">
            <button type="button" onClick={() => jump("check")} className={btnPrimary}>Check my rights</button>
            <button type="button" onClick={() => jump("delayed")} className={btnGhost}>My flight is delayed</button>
            <button type="button" onClick={() => jump("weather")} className={btnGhost}>Fog watch</button>
            <button type="button" onClick={() => jump("rights")} className={btnGhost}>Read the DGCA guide</button>
          </div>
          <p className="mt-3 text-xs leading-relaxed text-[var(--dim)]">In a panic? Go home and paste the airline SMS — it is read on your device and your name/PNR are removed.</p>
        </section>
      ) : null}
      <button type="button" aria-expanded={open} aria-label={open ? "Close AI Assistant" : "Open AI Assistant"} onClick={() => setOpen((v) => !v)} className="help-assistant-btn">
        <Sparkles className="h-5 w-5" aria-hidden /> Assistant
      </button>
    </div>
  );
}

export function App() {
  // Account state: logged-in user, guest, or owner mode (admin token).
  const account = useQuery({ queryKey: ["account"], queryFn: () => api.getAccount({}), staleTime: 30_000 });
  const authPending = account.isPending && !account.data;
  const ownerMode = !!account.data?.ownerMode;
  const [theme, setTheme] = useState<ThemeMode>(() => initialTheme());
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem("fogrescue-theme", theme); } catch { /* private mode */ }
  }, [theme]);
  const toggleTheme = () => setTheme((t) => (t === "dark" ? "light" : "dark"));
  const pathView = (): View => { const p = location.pathname.replace(/^\//,""); return p === "" ? "home" : (["dashboard","delayed","family","check","cases","weather","rights","privacy","terms","disclaimer","login","register","forgot","reset","account"].includes(p) ? p : "notfound") as View; };
  const [view, setView] = useState<View>(() => pathView());
  const [navDepth, setNavDepth] = useState(0);
  useEffect(() => { const titles: Record<string,string> = { home:"FogRescue — DGCA rights after fog flight disruption", delayed:"My flight is delayed — FogRescue", check:"Check my rights — FogRescue", cases:"My cases — FogRescue", case:"Case detail — FogRescue", dashboard:"Dashboard — FogRescue", weather:"Fog watch — FogRescue", rights:"DGCA rights guide — FogRescue", login:"Log in — FogRescue", register:"Create account — FogRescue", forgot:"Forgot password — FogRescue", reset:"Reset password — FogRescue", account:"My account — FogRescue", notfound:"Page not found — FogRescue", family:"Family flight watch — FogRescue", privacy:"Privacy — FogRescue", terms:"Terms — FogRescue", disclaimer:"Disclaimer — FogRescue" }; document.title = titles[view] ?? titles.home!; }, [view]);
  useEffect(()=>{const onPop=()=>{setView(pathView());setNavDepth(d=>Math.max(0,d-1));};window.addEventListener("popstate",onPop);return ()=>window.removeEventListener("popstate",onPop);},[]);
  const [facts, setFacts] = useState<Facts>(EMPTY_FACTS);
  const [evidence, setEvidence] = useState("");
  const [pnr, setPnr] = useState("");
  const [extractionNotes, setExtractionNotes] = useState<string[]>([]);
  const [checkSource, setCheckSource] = useState("manual");
  const [selectedCase, setSelectedCase] = useState<number | null>(null);
  const [scenarioPreset, setScenarioPreset] = useState(false);
  const [panicAutoCheck, setPanicAutoCheck] = useState(false);
  const [rightsAnchor, setRightsAnchor] = useState<string | null>(null);
  const caseTokens = useMemo(() => Object.values(loadCaseTokens()), []);
  const [accountDeleted, setAccountDeleted] = useState(false);
  const casesQuery = useQuery({
    queryKey: ["cases"],
    queryFn: () => api.listCases({ accessTokens: caseTokens }),
  });
  const caseCount = casesQuery.data?.cases.length ?? 0;
  const accountCaseCount = account.data?.accountCases ?? 0;
  const guestCaseCount = Math.max(0, caseCount - accountCaseCount);
  // Privacy (16 Dec 2026): private query data is not account-scoped by
  // key, so whenever the signed-in identity changes (logout, login as a
  // different account, session expiry) drop every private cache entry
  // and any in-memory case/draft state before the new identity renders.
  const queryClient = useQueryClient();
  const identity = account.isPending && !account.data
    ? "pending"
    : account.data?.user
      ? `user:${account.data.user.id}`
      : account.data?.ownerMode
        ? "owner"
        : "guest";
  const prevIdentity = useRef<string | null>(null);
  useEffect(() => {
    if (identity === "pending") return;
    if (prevIdentity.current !== null && prevIdentity.current !== identity) {
      for (const key of ["cases", "reminders", "dashboard", "case", "documents", "notifications", "familyWatches", "stats"])
        queryClient.removeQueries({ queryKey: [key] });
      setSelectedCase(null);
      setFacts(EMPTY_FACTS);
      setEvidence("");
      setPnr("");
      setExtractionNotes([]); setCheckSource("manual");
      try { localStorage.removeItem("fogrescue-check-draft"); } catch { /* private mode */ }
    }
    prevIdentity.current = identity;
  }, [identity, queryClient]);

  // Magic link (round 4): a copied private link carries the case id and
  // access key in the URL fragment (never sent to the server). Import the
  // key into this browser, open the case, and scrub the fragment so it
  // does not linger in history or get shared by accident.
  useEffect(() => {
    const m = /^#case=(\d+)&key=([A-Za-z0-9._~-]+)$/.exec(window.location.hash);
    if (!m) return;
    saveCaseToken(Number(m[1]), m[2]!);
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    setSelectedCase(Number(m[1]));
    setView("case");
    void casesQuery.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const go = (v: View) => {
    setNavDepth(d=>d+1);
    setView(v);
    const path = v === "home" || v === "notfound" ? "/" : v === "case" ? "/cases" : `/${v}`;
    if (location.pathname !== path) window.history.pushState(null, "", path);
    window.scrollTo({ top: 0 });
  };
  const back = () => { if (navDepth > 0) history.back(); else go("home"); };
  const openCase = (id: number) => {
    setSelectedCase(id);
    go("case");
  };

  const navBtn = (v: View, label: string, short?: string) => (
    <button
      type="button"
      onClick={() => go(v)}
      aria-current={view === v || (v === "cases" && view === "case") ? "page" : undefined}
      className={cx(
        "nav-pill rounded-full px-2.5 py-2 text-[13px] font-semibold whitespace-nowrap sm:px-3 sm:text-sm xl:px-4",
        view === v || (v === "cases" && view === "case")
          ? "bg-[var(--accent-strong)] text-[var(--on-accent)]"
          : "text-stone-300 hover:bg-white/10 hover:text-white",
      )}
    >
      <span className="sm:hidden">{short ?? label}</span>
      <span className="hidden sm:inline">{label}</span>
      {v === "cases" && caseCount > 0 ? <span className="ml-1.5 rounded-full bg-[var(--ink)]/15 px-1.5 text-xs">{caseCount}</span> : null}
    </button>
  );

  return (
    <div className="app-shell min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <a href="#main-content" className="skip-link sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 focus:rounded-full focus:bg-[var(--accent-strong)] focus:px-4 focus:py-2 focus:font-bold focus:text-[var(--on-accent)]">Skip to main content</a>
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      {view !== "family" ? <aside aria-label="Desktop rail" className="desktop-rail">
        <span className="brand-mark font-bold tracking-tight text-white"><span className="brand-badge"><CloudFog className="h-5 w-5" aria-hidden /></span><span>FogRescue<span className="block text-[10px] font-extrabold tracking-[.18em] text-amber-300 uppercase">Control tower</span></span></span>
        <nav aria-label="Desktop sections" className="mt-6 grid gap-1">
          {([["home","Home"],["delayed","My flight is delayed"],["check","Check my rights"],["cases","My cases"],["dashboard","Dashboard"],["weather","Fog watch"],["rights","DGCA rights"]] as [View,string][]).map(([v,label])=><span key={v} className="grid">{navBtn(v,label)}</span>)}
          {authPending?<span className="auth-pending skeleton" aria-busy="true" aria-label="Checking account" role="status" />:<span className="grid">{account.data?.user?navBtn("account","Account"):navBtn("login","Log in")}</span>}
        </nav>
        <div className="mt-auto"><ThemeToggle theme={theme} onToggle={toggleTheme} /></div>
        <p className="mt-3 text-xs leading-relaxed text-stone-400">Real data only. DGCA rules decide rights — AI never does.</p>
      </aside> : null}
      {view !== "family" ? <header className="tower-header sticky top-0 z-40 lg:hidden border-b border-stone-700/60 pt-safe backdrop-blur">
        <nav aria-label="FogRescue sections" className="mx-auto flex max-w-7xl flex-wrap items-center gap-1 px-3 py-2.5 sm:px-6">
          <span className="brand-mark mr-1 shrink-0 font-bold tracking-tight text-white">
            <span className="brand-badge"><CloudFog className="h-5 w-5" aria-hidden /></span>
            <span className="hidden sm:inline">FogRescue<span className="hidden text-[10px] font-extrabold tracking-[.18em] text-amber-300 uppercase 2xl:block">Control tower for passengers</span></span>
          </span>
          {navBtn("home", "Home")}
          {navBtn("delayed", "My flight is delayed", "Delayed")}
          {navBtn("check", "Check my rights", "Check rights")}
          {navBtn("cases", "My cases", "Cases")}
          {navBtn("dashboard", "Dashboard", "Dash")}
          {navBtn("weather", "Fog watch", "Fog")}
          {navBtn("rights", "DGCA rights", "DGCA")}
          {authPending ? <span className="auth-pending skeleton" aria-busy="true" aria-label="Checking account" role="status" /> : account.data?.user ? navBtn("account", "Account", "Account") : navBtn("login", "Log in", "Log in")}
          <span className="ml-auto"><ThemeToggle theme={theme} onToggle={toggleTheme} /></span>
          <span
            className="hidden min-w-0 max-w-[13rem] items-center gap-1.5 rounded-full bg-[var(--surface-2)] px-3 py-1.5 text-xs font-semibold text-[var(--dim)] sm:inline-flex"
            title={ownerMode ? "Owner mode" : account.data?.user ? `Signed in as ${account.data.user.email}` : "Guest — checking is free; log in to save cases"}
          >
            <UserRound className="h-3.5 w-3.5" aria-hidden />
            <span className="hidden truncate sm:inline" title={account.data?.user?.email}>{authPending ? "…" : ownerMode ? "Owner mode" : account.data?.user ? account.data.user.email : "Guest · this browser"}</span>
            {ownerMode ? <span className="rounded-full bg-[var(--accent-strong)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--on-accent)]">Owner</span> : null}
          </span>
          <a
            href="https://airsewa.gov.in"
            target="_blank"
            rel="noreferrer"
            className="hidden min-h-[48px] shrink-0 items-center gap-1.5 rounded-full border border-stone-500 px-3.5 py-2 text-sm font-semibold text-stone-200 hover:border-amber-400 hover:text-white 2xl:inline-flex"
          >
            <Landmark className="h-4 w-4" aria-hidden /> AirSewa portal
          </a>
        </nav>
      </header> : null}
      <div id="main-content" className="app-main">
      {accountDeleted ? (
        <div role="status" className="mx-auto mt-4 flex max-w-6xl flex-wrap items-center gap-3 px-4 sm:px-6">
          <p className="flex-1 rounded-2xl bg-[var(--good-bg)] px-4 py-3 font-semibold text-[var(--good)]">Your FogRescue account and its saved cases have been deleted from the live database. Encrypted backups taken earlier may retain a copy until they rotate or expire.</p>
          <button type="button" onClick={() => setAccountDeleted(false)} className={btnGhost} aria-label="Dismiss account deleted message">Dismiss</button>
        </div>
      ) : null}
      {view !== "home" && view !== "dashboard" && view !== "family" && view !== "notfound" ? <BackBar label={{delayed:"delayed flight help",check:"rights check",cases:"my cases",case:"case detail",dashboard:"dashboard",weather:"fog watch",rights:"DGCA rights",login:"log in",register:"create account",forgot:"forgot password",reset:"reset password",account:"my account",privacy:"privacy",terms:"terms",disclaimer:"disclaimer"}[view] ?? view} onBack={back} /> : null}

      {view === "notfound" ? (
        <main className="mx-auto max-w-3xl px-4 py-16 text-center sm:px-6">
          <p className="eyebrow eyebrow-dark">404 · Lost in the fog</p>
          <h1 className="font-display mt-3 text-4xl font-semibold">This page was not found</h1>
          <p className="mx-auto mt-3 max-w-xl text-[var(--dim)]">The link may be old or mistyped. Your cases and rights check are unaffected.</p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <button type="button" onClick={() => go("home")} className={btnPrimary}>Go to FogRescue home</button>
            <button type="button" onClick={() => go("check")} className={btnGhost}>Check my rights</button>
          </div>
        </main>
      ) : null}
      {view === "home" ? (
        <Home
          onExtracted={(f, ev, p, notes, auto, source) => {
            setFacts(f);
            setEvidence(ev);
            setPnr(p || ""); // a new flight must never inherit the previous PNR
            setExtractionNotes(notes); setCheckSource(source ?? "manual");
            setScenarioPreset(true);
            setPanicAutoCheck(!!auto);
            go("check");
          }}
          onCheck={() => {
            // Manual entry starts blank: demo/draft facts must never be
            // submitted as the passenger's own (live audit, 16 Dec 2026).
            setFacts(EMPTY_FACTS); setEvidence(""); setPnr(""); setExtractionNotes([]); setCheckSource("manual"); setScenarioPreset(false); setPanicAutoCheck(false);
            try { localStorage.removeItem("fogrescue-check-draft"); } catch { /* private mode */ }
            go("check");
          }}
          onProblem={(t) => { setFacts((f) => factsForDisruption({ ...EMPTY_FACTS, ...f }, t)); setScenarioPreset(true); setExtractionNotes([]); setPanicAutoCheck(false); go("check"); }}
          onBaggage={() => { setRightsAnchor("baggage-guide"); go("rights"); }}
          onDelayed={() => go("delayed")}
          onWeather={() => go("weather")}
          onRights={() => go("rights")}
          onCases={() => go("cases")}
          caseCount={caseCount} accountCaseCount={accountCaseCount} guestCaseCount={guestCaseCount}
        />
      ) : null}
      {view === "dashboard" ? <DashboardPage accessTokens={caseTokens} onOpenCase={openCase} onCheck={() => go("check")} onLogin={() => go("login")} /> : null}
      {view === "delayed" ? <DelayedPage onCheck={() => go("check")} onWeather={() => go("weather")} /> : null}
      {view === "family" ? <><div className="theme-toggle-float"><ThemeToggle theme={theme} onToggle={toggleTheme} /></div><FamilyPage /></> : null}
      {view === "check" ? (
        <CheckRights
          facts={facts}
          setFacts={setFacts}
          evidence={evidence}
          setEvidence={setEvidence}
          pnr={pnr}
          setPnr={setPnr}
          extractionNotes={extractionNotes}
          source={checkSource}
          scenarioPreset={scenarioPreset}
          autoCheck={panicAutoCheck}
          onAutoConsumed={() => setPanicAutoCheck(false)}
          onSaved={openCase}
        />
      ) : null}
      {view === "login" || view === "register" || view === "forgot" || view === "reset" ? <AuthPage key={view} mode={view} go={go} onDone={() => { queryClient.removeQueries({ queryKey: ["cases"] }); queryClient.removeQueries({ queryKey: ["reminders"] }); queryClient.removeQueries({ queryKey: ["dashboard"] }); queryClient.removeQueries({ queryKey: ["case"] }); void account.refetch(); go("account"); }} /> : null}
      {view === "account" ? <AccountPage user={account.data?.user ?? null} go={go} onLogout={async () => { await authCall("/auth/logout", {}); queryClient.clear(); await account.refetch(); go("home"); }} onDeleted={async () => { queryClient.clear(); await account.refetch(); setAccountDeleted(true); go("home"); }} /> : null}
      {view === "cases" ? <CasesList onOpen={openCase} onCheck={() => go("check")} onLogin={() => go("login")} /> : null}
      {view === "case" && selectedCase != null ? (
        <CaseView id={selectedCase} onBack={() => go("cases")} />
      ) : null}
      {view === "weather" ? <WeatherPage onCheck={() => go("check")} /> : null}
      {view === "rights" ? <RightsLibrary anchor={rightsAnchor} onCheck={() => go("check")} onWeather={() => go("weather")} onCheckAirline={(a) => { setFacts((f) => ({ ...f, airline: a })); go("check"); }} onCheckAirport={(code, city) => { setFacts((f) => ({ ...f, origin: `${city} (${code})` })); go("check"); }} /> : null}
      {view === "privacy" || view === "terms" || view === "disclaimer" ? <LegalPage section={view} /> : null}

      </div>
      {view !== "family" ? <HelpAssistant go={go} /> : null}
      {view !== "family" ? <nav aria-label="Mobile" className="bottom-nav bottom-nav-safe fixed inset-x-3 z-40 grid grid-cols-5 rounded-[26px] p-1.5 sm:hidden">
        {([["home","Home",House],["delayed","Delayed",Plane],["check","Check",SearchCheck],["cases","Cases",FolderOpen],[authPending?"home":account.data?.user?"account":"login",authPending?"Checking":account.data?.user?"Account":"Log in",UserRound]] as const).map(([v,label,Icon])=>(
          <button key={label} type="button" onClick={()=>go(v as View)} aria-current={view===v?"page":undefined} className={cx("mobile-companion-btn flex min-h-[52px] flex-col items-center justify-center gap-0.5 rounded-[20px] px-2 py-2 text-[11px] font-bold", view===v && "mobile-companion-active")}><Icon className="h-5 w-5" aria-hidden/>{label}</button>))}
      </nav> : null}
      {view !== "family" ? <footer className="app-main border-t border-[var(--border)] px-4 py-10 pb-28 sm:pb-10">
        <div className="mx-auto max-w-6xl text-sm leading-relaxed text-[var(--dim)]">
          <p className="font-display text-lg font-semibold text-[var(--text)]">FogRescue — your fog-disruption caseworker</p>
          <p className="independent-note"><strong>Independent guidance, not legal advice.</strong> FogRescue is an independent tool, not affiliated with DGCA, AirSewa, MoCA or any airline, and it never sends or files anything for you.</p>
          <p className="mt-2 max-w-3xl">
            Rights shown here come from the DGCA Civil Aviation Requirements, Section 3, Series M, Part IV (Rev. 4, 25 Jan 2023)
            and Part II refund timelines (Rev. 3, 2026). FogRescue prepares your case, drafts and deadlines — you review and send
            everything yourself. It is not a law firm and does not replace the airline, AirSewa, or legal advice. Rules can change;
            check the latest DGCA circulars before filing.
          </p>
          <p className="mt-2">
            FogRescue is an independent tool. It is not affiliated with, endorsed by, or connected to the DGCA, the Ministry
            of Civil Aviation, AirSewa, or any airline. Family-share links expire in 7 days and can be revoked by the traveller;
            exported files contain your case details (PNRs masked) — store them like documents, not screenshots. Rebooking options
            shown are official airline channels only, never live seat availability.
          </p>
          <p className="mt-3 flex flex-wrap gap-x-5 gap-y-2">
            <a className="font-semibold text-[var(--accent)] underline-offset-2 hover:underline" href="https://www.dgca.gov.in/digigov-portal/Upload?flag=iframeAttachView&attachId=we1PSlOuQhYdHcwKKrm7ew%3D%3D" target="_blank" rel="noreferrer">
              DGCA CAR Part IV (PDF)
            </a>
            <a className="font-semibold text-[var(--accent)] underline-offset-2 hover:underline" href="https://airsewa.gov.in" target="_blank" rel="noreferrer">
              AirSewa — official grievance portal
            </a>
            <button type="button" onClick={() => go("privacy")} className="font-semibold text-[var(--accent)] underline-offset-2 hover:underline">
              Privacy policy
            </button>
            <button type="button" onClick={() => go("terms")} className="font-semibold text-[var(--accent)] underline-offset-2 hover:underline">
              Terms of use
            </button>
            <button type="button" onClick={() => go("disclaimer")} className="font-semibold text-[var(--accent)] underline-offset-2 hover:underline">
              Disclaimer
            </button>
          </p>
          <ReportIssue key={view} />
        </div>
      </footer> : null}
    </div>
  );
}

// Phase 1: report a wrong rule / bounced grievance email. No personal
// data asked; server masks anything pasted by mistake.
function ReportIssue({ compact = false }: { compact?: boolean } = {}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<"wrong_rule" | "bounced_email" | "other">("wrong_rule");
  const [airline, setAirline] = useState("");
  const [detail, setDetail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const submit = useMutation({
    mutationFn: () => api.reportIssue({ kind, airline, detail }),
    onSuccess: () => { setSent(true); setError(""); },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not send the report."),
  });
  if (!open)
    return (
      <p className="mt-4">
        <button type="button" onClick={() => setOpen(true)} className="font-semibold text-[var(--accent)] underline-offset-2 hover:underline">
          {compact ? "Report a wrong rule here" : "Report a wrong rule or bounced email"}
        </button>
      </p>
    );
  return (
    <section aria-label="Report a problem" className="mt-4 max-w-3xl rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <p className="font-bold text-[var(--text)]">Report a wrong rule or bounced email</p>
      <p className="mt-1">Tell us what looked wrong. Please do not paste your PNR, name or phone number.</p>
      {sent ? <p className="mt-3 font-semibold text-[var(--accent)]">Thank you — report received. We re-check rules and airline emails from these reports.</p> : (
        <div className="mt-3 grid gap-3">
          <label className="grid gap-1 font-semibold text-[var(--text)]">Problem
            <select aria-label="Problem type" className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
              <option value="wrong_rule">A rule / entitlement looks wrong</option>
              <option value="bounced_email">Airline grievance email bounced</option>
              <option value="other">Something else</option>
            </select>
          </label>
          <label className="grid gap-1 font-semibold text-[var(--text)]">Airline (optional)
            <input aria-label="Airline" className={inputCls} maxLength={80} value={airline} onChange={(e) => setAirline(e.target.value)} placeholder="Example only: IndiGo" />
          </label>
          <label className="grid gap-1 font-semibold text-[var(--text)]">What happened?
            <textarea aria-label="Report detail" data-private="true" className={inputCls} rows={3} maxLength={500} value={detail} onChange={(e) => setDetail(e.target.value)} placeholder="Example only: Nodal officer email bounced on 13 Dec" />
          </label>
          {error ? <p className="font-semibold text-red-600">{error}</p> : null}
          <div className="flex gap-2">
            <button type="button" disabled={submit.isPending || detail.trim().length < 3} onClick={() => submit.mutate()} className={btnPrimary}>
              {submit.isPending ? "Sending…" : "Send report"}
            </button>
            <button type="button" onClick={() => setOpen(false)} className={btnGhost}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}

function Home({
  onExtracted,
  onDelayed,
  onWeather,
  onCheck,
  onProblem,
  onBaggage,
  onRights,
  onCases,
  caseCount,
  accountCaseCount,
  guestCaseCount,
}: {
  onExtracted: (f: Facts, evidence: string, pnr: string, notes: string[], auto?: boolean, source?: string) => void;
  onDelayed: () => void;
  onWeather: () => void;
  onCheck: () => void;
  onProblem: (t: Facts["disruptionType"]) => void;
  onBaggage: () => void;
  onRights: () => void;
  onCases: () => void;
  caseCount: number;
  accountCaseCount: number;
  guestCaseCount: number;
}) {
  // Creative round: beacon cord toggles fog <-> clear in the hero. The cord
  // is a real labelled button (keyboard + touch), and a conventional switch
  // beside it does the same thing — novelty is never the only control.
  const [beaconOn, setBeaconOn] = useState(false);
  const SIGNAL_PHRASES = ["know your DGCA rights", "track rebooking options", "tell family without your PNR", "send a claim letter yourself"];
  const [signalIdx, setSignalIdx] = useState(0);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setInterval(() => setSignalIdx((i) => (i + 1) % SIGNAL_PHRASES.length), 2800);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Panic flow: parsed on-device (PanicFlow/panic.ts), confirmed with one
  // tap, then the deterministic DGCA verdict runs. No PNR is collected.
  const handlePanic = (p: PanicParsed, ev: string, auto: boolean, source = "manual") => {
    onExtracted(
      {
        ...EMPTY_FACTS,
        airline: p.airline,
        flightNumber: p.flightNumber,
        origin: p.origin,
        destination: p.destination,
        flightDate: p.flightDate,
        departureTime: p.departureTime,
        delayHours: p.disruptionType === "delayed" ? p.delayHours : null,
        disruptionType: p.disruptionType ?? "cancelled",
        reasonCategory: p.reasonCategory,
        reasonText: p.reasonText,
        noticeTiming: "unknown",
        fareInr: p.fareInr,
      },
      ev,
      "",
      p.missing,
      auto,
      p.isDemo ? "demo" : source,
    );
  };

  return (
    <main>
      {/* Hero */}
      <section className={`editorial-hero mist-hero lamp-hero beacon-hero relative overflow-hidden bg-[#f7f3e8] text-[#123528] ${beaconOn ? "beacon-clear" : "beacon-fog"}`} data-beacon={beaconOn ? "clear" : "fog"}>
        <div className="relative mx-auto max-w-6xl px-4 pt-6 pb-10 sm:px-6 sm:pt-10 sm:pb-14">
          <div className="editorial-split">
            <div className="rise editorial-copy">
              <p className="eyebrow eyebrow-light editorial-eyebrow">
                <Scale className="h-4 w-4" aria-hidden /> DGCA passenger rights · India fog season
              </p>
              <h1 className="font-display editorial-title">
                Your flight changed.
                <span className="editorial-rights">Your rights didn't.</span>
              </h1>
              <p className="editorial-sub">
                Tell us the flight — one small step. FogRescue checks the official DGCA rules clause by clause,
                drafts your claim, and tracks it until the airline answers — or you escalate to AirSewa.
              </p>
              <div className="editorial-ctas">
                <a href="#panic-flight-number" className="emerald-cta">Check my rights <ArrowRight className="h-5 w-5" aria-hidden /></a>
                <button type="button" onClick={onRights} className="editorial-secondary">Read the DGCA guide</button>
              </div>
              <p className="editorial-proof"><ShieldCheck className="h-4 w-4" aria-hidden /> Rules cited clause by clause · No invented seats, prices or status</p>
            </div>
            <figure className="hero-frame">
              <img src={heroImg} alt="Passenger plane taking off through fog from a wet runway, with a FogRescue DGCA Passenger Rights sign" className="hero-photo" />
              <div className="beacon-fog-layer pointer-events-none absolute inset-0" aria-hidden />
              <div className="beacon-cone pointer-events-none absolute inset-0" aria-hidden />
              <button type="button" onClick={() => setBeaconOn((v) => !v)} aria-pressed={beaconOn}
                aria-label={beaconOn ? "Pull the beacon cord to dim the light back to fog" : "Pull the beacon cord to switch the beacon light on and clear the fog"}
                className="beacon-cord">
                <span className="beacon-cord-line" aria-hidden />
                <span className="beacon-bulb" aria-hidden><Lightbulb className="h-5 w-5" aria-hidden /></span>
                <span className="beacon-cord-label" aria-hidden>{beaconOn ? "Clear" : "Pull"}</span>
              </button>
              <figcaption className="hero-caption"><span>DGCA Passenger Rights</span><span>Refund · Rebook · Meals / Hotel · AirSewa</span></figcaption>
            </figure>
          </div>

          <div className="rise mt-5 max-w-4xl sms-hero boarding-pass tarmac-pass rounded-[28px] p-4 shadow-2xl backdrop-blur sm:p-6" style={{ animationDelay: "80ms" }}>
            <PanicFlow
              sampleSms={sampleSms()}
              onConfirm={(p, ev, src) => handlePanic(p, ev, true, src)}
              onFix={(p, ev, src) => handlePanic(p, ev, false, src)}
              onManual={onCheck}
            />
            <p className="sms-next" aria-label="What happens next">
              <span className="sms-next-step"><strong>Next:</strong> confirm the details we spotted</span>
              <ArrowRight className="h-4 w-4" aria-hidden />
              <span className="sms-next-step">clause-by-clause DGCA verdict</span>
              <ArrowRight className="h-4 w-4" aria-hidden />
              <span className="sms-next-step">claim letter you send yourself</span>
            </p>
          </div>

            <div className="mt-4 flex flex-wrap items-center gap-3"><p className="signal-board"><span className="sr-only">FogRescue helps you know your DGCA rights, track rebooking options, tell family without your PNR, and send a claim letter yourself.</span>
              <span aria-hidden>FogRescue helps you</span>
              <span className="signal-phrase" aria-hidden key={signalIdx}>{SIGNAL_PHRASES[signalIdx]}</span>
            </p>
              <button type="button" role="switch" aria-checked={beaconOn} onClick={() => setBeaconOn((v) => !v)} className="beacon-switch">
                <span className="beacon-switch-track" aria-hidden><span className="beacon-switch-thumb" aria-hidden /></span>
                Beacon light: {beaconOn ? "Clear" : "Fog"}
              </button>
              <span className="text-sm font-semibold text-stone-200" role="status">{beaconOn ? "Beacon on — fog cleared." : "Beacon off — pull the cord, or use this switch."}</span>
            </div>
            <p className="expectation-note">
              <span aria-hidden>⚠</span>
              <span><strong>Honest expectation first:</strong> if fog is the proven cause, cash compensation is usually
              <strong> not payable</strong> under DGCA rules — but an alternate flight or full refund, meals/hotel on long
              waits, and refund deadlines may still apply. FogRescue checks your facts; the airline and AirSewa decide.</span>
            </p>

          <ul className="trust-strip mt-8 max-w-3xl" aria-label="Why you can trust FogRescue">
            <li><Scale className="h-4 w-4 text-amber-300" aria-hidden /> DGCA rules cited clause by clause</li>
            <li><ShieldCheck className="h-4 w-4 text-amber-300" aria-hidden /> No fake data — no invented seats, prices or status</li>
            <li><ReceiptText className="h-4 w-4 text-amber-300" aria-hidden /> Privacy: PNR stored encrypted, never in family messages</li>
            <li><BookOpenText className="h-4 w-4 text-amber-300" aria-hidden /> Hindi verdict + claim letter included</li>
            <li><CalendarClock className="h-4 w-4 text-amber-300" aria-hidden /> DGCA rules checked <time dateTime="2026-12-13">13 Dec 2026</time> · weather shows source + IST time</li>
            <li><ShieldCheck className="h-4 w-4 text-amber-300" aria-hidden /> Independent tool — not DGCA, AirSewa or any airline</li>
          </ul>
          <div className="mt-10 max-w-3xl" role="group" aria-label="What went wrong">
            <p className="eyebrow eyebrow-light">What went wrong?</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" onClick={() => onProblem("cancelled")} className="filter-chip">Flight cancelled</button>
              <button type="button" onClick={() => onProblem("delayed")} className="filter-chip">Flight delayed</button>
              <button type="button" onClick={() => onProblem("denied_boarding")} className="filter-chip">Denied boarding</button>
              <button type="button" onClick={onBaggage} className="filter-chip">Baggage lost / delayed / damaged</button>
              <button type="button" onClick={onWeather} className="filter-chip">Fog risk at my airport</button>
            </div>
            <p className="mt-2 text-sm text-[var(--dim)]">Start from the problem — we pre-select it in the checker, you confirm every fact. Fog risk is a visibility indicator, not an official warning.</p>
          </div>
          <p className="eyebrow eyebrow-light mt-10">Four doors. Pick your mission.</p>
          <div className="mission-doors mt-4 max-w-3xl" role="group" aria-label="FogRescue mission doors">
            {[
              { n: "Door 1", icon: Plane, title: "My flight is delayed", body: "Rebooking options + family ETA + rights", go: onDelayed, tone: "door-terra" },
              { n: "Door 2", icon: CloudFog, title: "Winter fog alerts", body: "Airport visibility map across India", go: onWeather, tone: "door-amber" },
              { n: "Door 3", icon: Scale, title: "Check my rights", body: "DGCA verdict with clauses cited", go: onCheck, tone: "door-olive" },
              { n: "Door 4", icon: BookOpenText, title: "DGCA rights guide", body: "The honest fog rule, in plain words", go: onRights, tone: "door-sepia" },
            ].map((d) => (
              <button key={d.n} type="button" onClick={d.go} className={`mission-door ${d.tone} text-left`}>
                <span className="mission-door-arch" aria-hidden />
                <span className="mission-door-knob" aria-hidden />
                <span className="mission-door-num" aria-hidden>{d.n}</span>
                <d.icon className="h-6 w-6 text-amber-300" aria-hidden />
                <span className="mt-2 block font-extrabold text-white">{d.title}</span>
                <span className="mt-1 block text-sm text-stone-200">{d.body}</span>
                <span className="mission-door-open">Open door <ArrowRight className="h-4 w-4" aria-hidden /></span>
              </button>
            ))}
          </div>
        </div>
        <div className="runway-strip relative" aria-hidden />
      </section>

      {/* Fog truth */}
      <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
        <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
          <div>
            <p className="eyebrow eyebrow-dark">DGCA truth first</p>
            <h2 className="font-display mt-2 text-3xl font-semibold sm:text-4xl">The honest fog rule, in plain words</h2>
            <p className="mt-4 text-lg leading-relaxed text-[var(--dim)]">
              Fog is an <strong className="text-[var(--text)]">extraordinary circumstance</strong> in DGCA rules. So when fog
              genuinely caused a cancellation there is <strong className="text-[var(--text)]">no cash compensation</strong> —
              para 1.5 and 3.3.4 are clear, and anyone promising you compensation money for fog is misleading you. But the
              exception is not automatic: the disruption must be clearly attributable to the weather, and you can ask the
              airline to state the recorded cause of your flight in writing.
            </p>
            <p className="mt-3 text-lg leading-relaxed text-[var(--dim)]">
              But that is not the end of your rights. The <strong className="text-[var(--text)]">choice</strong> of an alternate
              flight or a <strong className="text-[var(--text)]">full refund</strong> is still yours, refund deadlines still apply,
              and on long delays meals, the 6-hour alternate/refund choice, and hotel rules still matter. FogRescue makes sure you
              claim everything that is actually yours — and nothing that isn't.
            </p>
            <button type="button" onClick={onRights} className={cx(btnGhost, "mt-6")}>
              <BookOpenText className="h-4 w-4" aria-hidden /> Read the DGCA rights guide
            </button>
          </div>
          <div className="grid gap-3">
            {[
              { icon: PlaneTakeoff, title: "Cancelled", body: "Alternate flight or full refund — your choice (para 3.3.1). Compensation ₹5,000–₹10,000 only for late notice outside extraordinary causes (3.3.2)." },
              { icon: CalendarClock, title: "Delayed", body: "Meals at 2/3/4 hours by flight length (3.4.1). Past 6 hours domestic: alternate within 6h or full refund (3.4.2). Hotel on overnight waits (3.4.3)." },
              { icon: UtensilsCrossed, title: "Denied boarding", body: "Overbooked and refused a seat? 200%/400% of basic fare + fuel charge, up to ₹10,000/₹20,000 (para 3.2.2). Volunteers must be asked first." },
            ].map((c) => (
              <TiltCard key={c.title} className="panel flex gap-4 p-5">
                <span className="tilt-layer-3 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[var(--surface-2)] text-[var(--accent)]">
                  <c.icon className="h-5 w-5" aria-hidden />
                </span>
                <div>
                  <h3 className="font-bold">{c.title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{c.body}</p>
                </div>
              </TiltCard>
            ))}
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="border-y border-[var(--border)] bg-[var(--surface)]">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
          <p className="eyebrow eyebrow-dark">Three steps</p>
          <h2 className="font-display mt-2 text-3xl font-semibold sm:text-4xl">How FogRescue works for you</h2>
          <ol className="steps-connector mt-8 grid gap-6 sm:grid-cols-3">
            {[
              { n: "1", title: "Paste the airline message", body: "Your cancellation/delay SMS, email, screenshot, or ticket text. No message? Enter the details manually instead." },
              { n: "2", title: "Confirm, then see your rights", body: "You confirm or correct every extracted field first. Then a fixed DGCA rules table — not AI guesswork — decides what you are owed, what you are not, and what evidence is missing, each cited to its clause." },
              { n: "3", title: "Send the claim and track it", body: "A ready claim letter (English + Hindi) you send yourself, deadline reminders, reply checking, and an AirSewa-ready pack if the airline ignores you." },
            ].map((s) => (
              <TiltCard as="li" key={s.n} className="panel relative p-5">
                <span className="step-num tilt-layer-3" aria-hidden>{s.n}</span>
                <h3 className="mt-2 font-bold">{s.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{s.body}</p>
              </TiltCard>
            ))}
          </ol>
          <div className="mt-8 flex flex-wrap gap-3">
            <button type="button" onClick={onCheck} className={btnPrimary}>
              Start a rights check <ArrowRight className="h-5 w-5" aria-hidden />
            </button>
            {caseCount > 0 ? (
              <button type="button" onClick={onCases} className={btnGhost}>
                <FolderOpen className="h-4 w-4" aria-hidden /> Open my {caseCount} case{caseCount === 1 ? "" : "s"}{guestCaseCount > 0 ? ` (${accountCaseCount} in account, ${guestCaseCount} guest in this browser)` : ""}
              </button>
            ) : null}
          </div>
        </div>
      </section>

      {/* Rescue journey timeline (creative round) */}
      <section className="journey-band border-y border-[var(--border)]">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 sm:py-16">
          <p className="eyebrow eyebrow-dark">The rescue journey</p>
          <h2 className="font-display mt-2 text-3xl font-semibold sm:text-4xl">From fog message to final answer</h2>
          <ol className="journey-timeline mt-10">
            {[
              ["T+0", "Message lands", "The airline SMS or email arrives. You paste it — nothing is sent anywhere yet."],
              ["T+2 min", "Rights checked", "You confirm the facts; the fixed DGCA table gives a clause-cited verdict."],
              ["T+5 min", "Letter ready", "English + Hindi claim letter and AirSewa pack, ready for you to send yourself."],
              ["Days 1-30", "Deadline tracked", "Refund and reply deadlines are watched; follow-up drafts are prepared."],
              ["If ignored", "Escalate", "Nodal Officer, then AirSewa — with your evidence pack already assembled."],
            ].map(([t, title, body]) => (
              <li key={title} className="journey-stop">
                <span className="journey-node" aria-hidden />
                <span className="journey-time flight-data">{t}</span>
                <h3 className="font-bold">{title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Escalation ladder + FAQ */}
      <section className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 sm:py-16 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div>
          <h2 className="font-display text-3xl font-semibold">If the airline ignores you</h2>
          <ol className="mt-6 space-y-0">
            {[
              ["Airline customer care", "Write first, keep the complaint reference number — every complaint must get one (para 3.10.5)."],
              ["Nodal Officer, then Appellate Authority", "Every airline must appoint and publish both (para 3.10.4). Find them on the airline's website under grievance / nodal officer."],
              ["AirSewa portal", "The Ministry of Civil Aviation's official grievance portal (para 3.9.2). FogRescue prepares the pack; you file it in minutes."],
              ["Statutory body / court", "Not satisfied with the airline or AirSewa outcome? You may approach a statutory body or court (para 3.9.3)."],
            ].map(([t, b], i) => (
              <li key={t} className="relative flex gap-4 pb-6 last:pb-0">
                {i < 3 ? <span className="absolute top-9 left-[15px] h-[calc(100%-2rem)] w-px bg-[var(--border)]" aria-hidden /> : null}
                <span className="z-10 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--accent-strong)] text-sm font-extrabold text-[var(--on-accent)]">
                  {i + 1}
                </span>
                <div>
                  <h3 className="font-bold">{t}</h3>
                  <p className="mt-0.5 text-sm leading-relaxed text-[var(--dim)]">{b}</p>
                </div>
              </li>
            ))}
          </ol>
        </div>
        <Faq />
      </section>
    </main>
  );
}

function Faq() {
  const faqs: [string, string][] = [
    [
      "My flight was cancelled due to fog. Can I get compensation money?",
      "Not when fog genuinely caused the cancellation. DGCA CAR Part IV para 1.5 says airlines are not liable to pay compensation for cancellations clearly attributable to meteorological conditions, and para 3.3.4 repeats this for extraordinary circumstances. The exception is not automatic, though — you can ask the airline to confirm the recorded cause of your flight in writing; if the real cause was crew or aircraft, the normal compensation rules can apply. Either way you get your choice of an alternate flight or a full refund (para 3.3.1), with refund deadlines under CAR Part II. Be careful of services that promise fog compensation.",
    ],
    [
      "The airline offered a credit shell instead of a refund. Must I accept?",
      "No. Holding your refund as a credit shell is the passenger's choice, not the airline's default, under the DGCA refund rules (CAR Part II, Rev. 3, 2026). If you want money back, say so in writing and cite the refund timeline: 7 days for credit card, immediate for cash, 14 working days for agent/portal bookings.",
    ],
    [
      "How fast must my refund arrive?",
      "Credit card: within 7 days of cancellation to the card account. Cash: immediately at the airline office where you bought the ticket. Booked through an agent or portal: the airline must ensure completion within 14 working days, and the airline remains responsible (CAR Part II, Rev. 3).",
    ],
    [
      "Does FogRescue send the claim or file on AirSewa for me?",
      "No — and it will never pretend to. FogRescue prepares the verdict, letter, follow-up drafts, deadlines and an AirSewa-ready pack. You review everything and send/file it yourself, so you always know exactly what was submitted in your name.",
    ],
    [
      "What evidence should I save?",
      "The cancellation/delay SMS or email with its timestamp, your ticket/PNR, boarding pass if issued, the airline's replies with complaint reference number, and receipts for meals, hotel or transport you paid for. Notice timing and timestamps decide compensation in non-weather cases.",
    ],
    [
      "My delay crossed 6 hours. What can I demand?",
      "For a domestic flight expected to be delayed more than 6 hours from the published departure time, the airline must offer an alternate flight within 6 hours or a full refund (para 3.4.2). Meals apply earlier (2/3/4 hours by block time, para 3.4.1), and hotel + transfers on delays over 24 hours, or over 6 hours for 8pm–3am departures (para 3.4.3) — though in fog the facilities duty is softened by para 3.4.4, so ask and keep receipts.",
    ],
  ];
  const [open, setOpen] = useState(0);
  return (
    <div>
      <h2 className="font-display text-3xl font-semibold">Questions passengers ask</h2>
      <div className="mt-6 divide-y divide-[var(--border)] rounded-3xl border border-[var(--border)] bg-[var(--surface)]">
        {faqs.map(([q, a], i) => (
          <div key={q}>
            <button
              type="button"
              onClick={() => setOpen(open === i ? -1 : i)}
              aria-expanded={open === i}
              className="flex w-full items-center justify-between gap-3 px-5 py-4 text-left font-semibold"
            >
              {q}
              <ChevronDown className={cx("h-5 w-5 shrink-0 text-[var(--dim)] transition", open === i && "rotate-180")} aria-hidden />
            </button>
            {open === i ? <p className="px-5 pb-5 text-sm leading-relaxed text-[var(--dim)]">{a}</p> : null}
          </div>
        ))}
      </div>
    </div>
  );
}

function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T | null;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
}) {
  return (
    <div>
      <span className="mb-1.5 block text-sm font-semibold">{label}</span>
      <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            aria-pressed={value === o.value}
            className={cx(
              "rounded-full border px-3.5 py-2 text-sm font-semibold transition",
              value === o.value
                ? "border-[var(--accent-strong)] bg-[var(--accent-strong)] text-[var(--on-accent)]"
                : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] hover:text-[var(--text)]",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// Every exact yes/no fact offers Not sure, which maps to null — never
// silently to false. Only the passenger confirms these; AI/OCR never
// infers overcapacity, check-in, volunteering or connections.
function YesNoNotSure({ label, value, onChange }: { label: string; value: boolean | null; onChange: (v: boolean | null) => void }) {
  return (
    <Segmented
      label={label}
      value={value == null ? "unknown" : value ? "yes" : "no"}
      onChange={(v) => onChange(v === "unknown" ? null : v === "yes")}
      options={[
        { value: "yes", label: "Yes" },
        { value: "no", label: "No" },
        { value: "unknown", label: "Not sure" },
      ]}
    />
  );
}

function CheckRights({
  facts,
  setFacts,
  evidence,
  setEvidence,
  pnr,
  setPnr,
  extractionNotes,
  source = "manual",
  scenarioPreset,
  autoCheck,
  onAutoConsumed,
  onSaved,
}: {
  facts: Facts;
  setFacts: (f: Facts) => void;
  evidence: string;
  setEvidence: (s: string) => void;
  pnr: string;
  setPnr: (s: string) => void;
  extractionNotes: string[];
  source?: string;
  scenarioPreset?: boolean;
  autoCheck?: boolean;
  onAutoConsumed?: () => void;
  onSaved: (id: number) => void;
}) {
  const account = useQuery({ queryKey: ["account"], queryFn: () => api.getAccount({}) });
  const [result, setResult] = useState<{ verdict: Verdict; missing: string[]; readiness: Readiness; hindiLetter: string; fingerprint: string; snapshotFacts: Facts; identity: string } | null>(null);
  const isDemo = /^XX[- ]?0+$/i.test(facts.flightNumber.trim());
  const [hindiCopied, setHindiCopied] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  useEffect(() => { const u = account.data?.user; if (u) { setName((n) => n || u.name || ""); setEmail((e) => e || u.email || ""); } }, [account.data]);
  const [error, setError] = useState("");
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [scenarioChosen, setScenarioChosen] = useState(extractionNotes.length > 0 || !!scenarioPreset);
  const [flightDateInvalid, setFlightDateInvalid] = useState(false);
  // Name/PNR/email sign the letter; they do not change entitlements, so
  // typing them after a verdict must not stale it or block Hindi copy/save.
  const identity = JSON.stringify({ pnr, name, email });
  const [showOptional, setShowOptional] = useState(extractionNotes.length > 0);
  // Draft autosave (facts + evidence only, never PNR/name/email) so a
  // stressed passenger on a weak airport network loses nothing.
  useEffect(() => {
    try {
      const raw = localStorage.getItem("fogrescue-check-draft");
      if (raw && extractionNotes.length === 0 && !facts.airline && !facts.flightNumber) {
        const d = JSON.parse(raw) as { facts?: Facts; evidence?: string };
        if (d.facts) { setFacts({ ...EMPTY_FACTS, ...d.facts }); setScenarioChosen(true); }
        if (d.evidence) setEvidence(d.evidence);
      }
    } catch { /* draft is best-effort */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    try { localStorage.setItem("fogrescue-check-draft", JSON.stringify({ facts, evidence })); } catch { /* best-effort */ }
  }, [facts, evidence]);
  const verdictRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    setBannerDismissed(false);
  }, [extractionNotes]);
  const set = <K extends keyof Facts>(k: K, v: Facts[K]) => setFacts({ ...facts, [k]: v });
  // Exact-fact date/time inputs (Task 4). The passenger picks the
  // date/time shown on the message/ticket; minutes are derived here
  // on wall-clock values (see wallClockMinutes). Blank = unknown.
  // Source date/times live in facts (not component state) so the
  // draft autosave below persists them across a refresh and the
  // saved case reopens with them visible.
  const { notifiedAt, revisedDepartureAt, revisedCommunicatedAt, alternateDepartureAt, finalArrivalScheduledAt, finalArrivalActualAt } = facts;
  const scheduledWall = scheduledDepartureWall(facts);
  const derivedNoticeMinutes = notifiedAt && scheduledWall != null && wallClockMinutes(notifiedAt) != null
    ? Math.round(scheduledWall - wallClockMinutes(notifiedAt)!) : null;
  const derivedAlternateMinutes = alternateDepartureAt && scheduledWall != null && wallClockMinutes(alternateDepartureAt) != null
    ? Math.round(wallClockMinutes(alternateDepartureAt)! - scheduledWall) : null;
  const derivedDelayHours = revisedDepartureAt && scheduledWall != null && wallClockMinutes(revisedDepartureAt) != null
    ? Math.max(0, (wallClockMinutes(revisedDepartureAt)! - scheduledWall) / 60) : null;
  const derivedFinalArrivalMinutes = minutesBetweenWall(finalArrivalScheduledAt ?? "", finalArrivalActualAt ?? "");
  // What is actually checked/saved: exact minutes derived from the
  // date/time inputs win over any stale stored value, and facts from
  // a previously selected scenario are stripped (factsForDisruption).
  const submitFacts: Facts = factsForDisruption({
    ...facts,
    noticeMinutesBeforeDeparture: derivedNoticeMinutes ?? facts.noticeMinutesBeforeDeparture,
    alternateDepartureAfterOriginalMinutes: derivedAlternateMinutes ?? facts.alternateDepartureAfterOriginalMinutes,
    finalArrivalDelayMinutes: derivedFinalArrivalMinutes ?? facts.finalArrivalDelayMinutes,
    delayHours: derivedDelayHours ?? facts.delayHours,
  }, facts.disruptionType);
  // Revised-time communication moment is evidence only: it is recorded
  // with the case evidence without changing any entitlement rule
  // (the CAR 3.4.2 ambiguity stays explicitly unresolved).
  const submitEvidence = revisedCommunicatedAt && facts.disruptionType === "delayed"
    ? `${evidence}${evidence.trim() ? "\n" : ""}Revised departure communicated to passenger at ${revisedCommunicatedAt.replace("T", " ")} (airport-local time as entered).`
    : evidence;
  const fingerprint = JSON.stringify({ facts: submitFacts, evidence: submitEvidence });
  const stale = !!result && (result.fingerprint !== fingerprint || flightDateInvalid);

  const check = useMutation({
    mutationFn: () => api.checkRights({ ...submitFacts, evidenceText: submitEvidence, pnr, passengerName: name, contactEmail: email }),
    onSuccess: (r) => {
      setResult({ ...r, fingerprint, snapshotFacts: submitFacts, identity });
      setError("");
      requestAnimationFrame(() => verdictRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not run the check. Please try again."),
  });
  // Panic flow: the passenger already confirmed with one tap on Home, so
  // run the deterministic verdict immediately — no second form hunt.
  const autoRan = useRef(false);
  useEffect(() => {
    if (autoCheck && scenarioChosen && !autoRan.current) {
      autoRan.current = true;
      onAutoConsumed?.();
      check.mutate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoCheck, scenarioChosen]);
  const save = useMutation({
    mutationFn: () =>
      api.createCase({ ...submitFacts, evidenceText: submitEvidence, pnr, passengerName: name, contactEmail: email }),
    onSuccess: (r) => {
      // Account-owned cases open by account ownership alone. Do not keep
      // their bearer token in localStorage: it survived logout and let
      // the next account on this browser see the case (16 Dec 2026).
      if (account.data?.user) forgetCaseToken(r.id);
      else saveCaseToken(r.id, r.accessToken);
      onSaved(r.id);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not save the case. Please try again."),
  });

  const num = (v: string): number | null => {
    const n = Number(v);
    return v.trim() === "" || Number.isNaN(n) ? null : n;
  };

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 pb-safe sm:px-6 sm:py-12">
      <h1 className="font-display text-3xl font-semibold sm:text-4xl">Check your rights</h1>
      <p className="mt-2 max-w-2xl text-base leading-relaxed text-[var(--dim)]">
        Step 1: what happened, the reason, and the date. Optional details can wait. Confirm the facts below. The verdict comes from a fixed DGCA rules table — the same clauses an airline or AirSewa officer
        will check — never from a guess. Anything left as “Not sure” is treated as needs-information, never as a “no”.
      </p>

      {extractionNotes.length > 0 && !bannerDismissed ? (
        <div className="mt-6 flex items-start gap-3 rounded-3xl border border-[var(--warn)] bg-[var(--warn-bg)] px-5 py-4" role="note" aria-label="Confirm the extracted details">
          <SearchCheck className="mt-0.5 h-5 w-5 shrink-0 text-[var(--warn)]" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-bold text-[var(--text)]">{isDemo ? "DEMO example — not your flight. Change the flight number to your own before saving." : source === "flight_number" ? "You typed the flight number — please confirm the rest before the verdict." : source === "boarding_pass" ? "We read these details from your boarding pass on this device — please confirm them." : source === "screenshot" ? "We read these details from your screenshot on this device — please confirm them." : "We read these details from your message on this device; name/PNR/email/phone were removed — please confirm them before the verdict."}</p>
            <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
              A wrong date, flight number, or reason produces a wrong legal answer.{autoCheck ? " You already confirmed once, so the verdict below ran from those confirmed facts — change anything and it is marked stale until you re-run." : " The rules only run when you tap “Show my rights”."} These fields were missing or unclear — check them first:{" "}
              <strong className="text-[var(--text)]">{extractionNotes.join(", ")}</strong>.
            </p>
          </div>
          <button type="button" onClick={() => setBannerDismissed(true)} aria-label="Dismiss confirmation reminder" className="shrink-0 rounded-full p-1.5 text-[var(--dim)] hover:text-[var(--text)]">
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
      ) : null}

      <div className="mt-8 grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)]">
        <form
          className="space-y-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-7"
          onSubmit={(e) => {
            e.preventDefault();
            const missingFacts = [!facts.airline.trim() && "airline", !facts.flightNumber.trim() && "flight number", !facts.origin.trim() && "From airport", !facts.destination.trim() && "To airport", !facts.flightDate.trim() && "flight date"].filter(Boolean);
            if (missingFacts.length) { setError(`Enter your ${missingFacts.join(", ")} first — FogRescue will not give a firm verdict without the airline and route. The grey text is only an example.`); return; }
            setError("");
            check.mutate();
          }}
        >
          <Segmented
            label="What happened?"
            value={scenarioChosen ? facts.disruptionType : null}
            onChange={(v) => { setFacts(factsForDisruption(facts, v)); setScenarioChosen(true); }}
            options={[
              { value: "cancelled", label: "Flight cancelled" },
              { value: "delayed", label: "Flight delayed" },
              { value: "denied_boarding", label: "Denied boarding" },
            ]}
          />
          <Segmented
            label="Reason the airline gave"
            value={facts.reasonCategory}
            onChange={(v) => set("reasonCategory", v)}
            options={[
              { value: "fog_weather", label: "Fog / weather" },
              { value: "atc", label: "Air traffic control" },
              { value: "technical", label: "Technical" },
              { value: "crew_operations", label: "Crew / operations" },
              { value: "overbooking", label: "Overbooking" },
              { value: "security", label: "Security" },
              { value: "other", label: "Other" },
              { value: "unknown", label: "Not told" },
            ]}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Airline">
              <input {...FIELDS.checkRights.airline} aria-label="Airline" list="airlines" className={inputCls} value={facts.airline} onChange={(e) => set("airline", e.target.value)} placeholder="Example only: IndiGo" />
              <datalist id="airlines">
                {AIRLINES.map((a) => (
                  <option key={a} value={a} />
                ))}
              </datalist>
            </Field>
            <Field label="Flight number">
              <input {...FIELDS.checkRights.flightNumber} aria-label="Flight number" className={inputCls} value={facts.flightNumber} onChange={(e) => { const v = e.target.value; set("flightNumber", v); if (isDemo && !/^XX[- ]?0+$/i.test(v.trim()) && /XX[- ]?0+/i.test(evidence)) setEvidence(""); }} placeholder="Example only: XX-0000" />
            </Field>
            <Field label="From">
              <input {...FIELDS.checkRights.origin} aria-label="From airport or city" className={inputCls} value={facts.origin} onChange={(e) => set("origin", e.target.value)} placeholder="Example only: Delhi (DEL)" />
            </Field>
            <Field label="To">
              <input {...FIELDS.checkRights.destination} aria-label="To airport or city" className={inputCls} value={facts.destination} onChange={(e) => set("destination", e.target.value)} placeholder="Example only: Hyderabad (HYD)" />
            </Field>
            <DateField label="Flight date (DD/MM/YYYY)" value={facts.flightDate} onChange={(iso) => set("flightDate", iso)} onValidityChange={setFlightDateInvalid} />
            <Field label="Scheduled departure time">
              <input aria-label="Scheduled departure time" type="time" className={inputCls} value={/^\d{2}:\d{2}$/.test(facts.departureTime) ? facts.departureTime : ""} onChange={(e) => set("departureTime", e.target.value)} />
            </Field>
          </div>

          {(() => { const j = jurisdictionForDeparture(facts.origin); return (
            <div role="note" aria-label="Which law applies" className="rounded-2xl border border-[var(--border)] bg-[var(--surface-2)] px-4 py-3">
              <p className="text-sm font-extrabold">{j.label}</p>
              <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">{j.note}</p>
            </div> ); })()}

          {facts.disruptionType === "cancelled" ? (
            <div className="space-y-4">
              <Segmented
                label="When did the airline inform you?"
                value={facts.noticeTiming}
                onChange={(v) => set("noticeTiming", v)}
                options={[
                  { value: "over_2_weeks", label: "2+ weeks before" },
                  { value: "2_weeks_to_24h", label: "Under 2 weeks, over 24h" },
                  { value: "under_24h", label: "Under 24 hours" },
                  { value: "at_airport", label: "At the airport" },
                  { value: "unknown", label: "Not sure" },
                ]}
              />
              <Field label="Exact date and time the airline first informed you" hint={derivedNoticeMinutes != null ? `That is ${Math.floor(Math.abs(derivedNoticeMinutes) / 1440)}d ${Math.floor((Math.abs(derivedNoticeMinutes) % 1440) / 60)}h ${Math.abs(derivedNoticeMinutes) % 60}m ${derivedNoticeMinutes >= 0 ? "before" : "after"} the scheduled departure — the exact time decides the 24-hour and 14-day boundaries.` : "Optional but decisive: pick the SMS/email time as shown (airport-local). Leave blank if you do not know — never guess."}>
                <input aria-label="Exact date and time the airline first informed you" type="datetime-local" className={inputCls} value={notifiedAt ?? ""} onChange={(e) => set("notifiedAt", e.target.value || null)} />
              </Field>
              <YesNoNotSure label="Did you miss a connecting flight booked on the same ticket?" value={facts.missedConnectionSameTicket} onChange={(v) => set("missedConnectionSameTicket", v)} />
            </div>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Flight duration (hours)" hint="Block time — decides meal & compensation tiers.">
              <input {...FIELDS.checkRights.blockTimeHours} aria-label="Flight duration in hours" type="number" className={inputCls} value={facts.blockTimeHours ?? ""} onChange={(e) => set("blockTimeHours", num(e.target.value))} placeholder="Example only: 2.2" />
            </Field>
            {facts.disruptionType === "delayed" ? (
              <Field label="Expected delay (hours)">
                <input {...FIELDS.checkRights.delayHours} aria-label="Expected delay in hours" type="number" className={inputCls} value={facts.delayHours ?? ""} onChange={(e) => set("delayHours", num(e.target.value))} placeholder="Example only: 7" />
              </Field>
            ) : (
              <Field label="One-way basic fare + fuel charge (₹)" hint="Optional — caps compensation in non-weather cases.">
                <input {...FIELDS.checkRights.fareInr} aria-label="One-way basic fare plus fuel charge in rupees" type="number" className={inputCls} value={facts.fareInr ?? ""} onChange={(e) => set("fareInr", num(e.target.value))} placeholder="Example only: 4500" />
              </Field>
            )}
          </div>

          {facts.disruptionType === "delayed" || facts.downgraded ? (
            <Segmented
              label="Domestic or international sector?"
              value={facts.sectorType ?? "unknown"}
              onChange={(v) => setFacts({ ...facts, sectorType: v === "unknown" ? null : v, ...(v === "international" ? {} : { downgradeDistanceKm: null }) })}
              options={[
                { value: "domestic", label: "Domestic (within India)" },
                { value: "international", label: "International" },
                { value: "unknown", label: "Not sure" },
              ]}
            />
          ) : null}

          {facts.disruptionType === "delayed" ? (
            <div className="space-y-4">
              <YesNoNotSure label="Did you check in on time?" value={facts.checkedIn} onChange={(v) => set("checkedIn", v)} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Revised departure date and time" hint={derivedDelayHours != null ? `Exact delay from scheduled departure: ${derivedDelayHours.toFixed(2)} hours. This replaces the rounded delay estimate above.` : "Pick the new departure time the airline announced (airport-local). The exact delay is worked out for you."}>
                  <input aria-label="Revised departure date and time" type="datetime-local" className={inputCls} value={revisedDepartureAt ?? ""} onChange={(e) => set("revisedDepartureAt", e.target.value || null)} />
                </Field>
                <Field label="When was the revised time communicated to you?" hint="Evidence only — recorded with your case; it does not change the DGCA calculation.">
                  <input aria-label="When was the revised time communicated to you" type="datetime-local" className={inputCls} value={revisedCommunicatedAt ?? ""} onChange={(e) => set("revisedCommunicatedAt", e.target.value || null)} />
                </Field>
              </div>
            </div>
          ) : null}

          {facts.disruptionType === "denied_boarding" ? (
            <div className="space-y-4">
              <p className="text-sm leading-relaxed text-[var(--dim)]">Denied-boarding compensation depends on these exact facts. Answer only what you know — “Not sure” stays unknown and the verdict will say what to confirm, never assume.</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <YesNoNotSure label="Did you have a confirmed ticket for this flight?" value={facts.confirmedTicket} onChange={(v) => set("confirmedTicket", v)} />
                <YesNoNotSure label="Did you report at the airport on time?" value={facts.reportedOnTime} onChange={(v) => set("reportedOnTime", v)} />
                <YesNoNotSure label="Did you volunteer to give up your seat?" value={facts.volunteer} onChange={(v) => set("volunteer", v)} />
                <YesNoNotSure label="Were you denied because the flight was over capacity / overbooked?" value={facts.deniedDueOvercapacity} onChange={(v) => set("deniedDueOvercapacity", v)} />
                <YesNoNotSure label="Did you check in on time?" value={facts.checkedIn} onChange={(v) => set("checkedIn", v)} />
                <YesNoNotSure label="Did the airline offer you an alternate flight?" value={facts.alternateOffered} onChange={(v) => setFacts({ ...facts, alternateOffered: v, ...(v === true ? {} : { alternateDepartureAfterOriginalMinutes: null, passengerAcceptsAlternate: null, alternateDepartureAt: null }) })} />
              </div>
              {facts.alternateOffered ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Alternate flight departure date and time" hint={derivedAlternateMinutes != null ? `That departs ${derivedAlternateMinutes} minutes after your original flight — the 1-hour and 24-hour boundaries decide the amount.` : "Pick the alternate departure as announced (airport-local); the gap is worked out for you."}>
                    <input aria-label="Alternate flight departure date and time" type="datetime-local" className={inputCls} value={alternateDepartureAt ?? ""} onChange={(e) => set("alternateDepartureAt", e.target.value || null)} />
                  </Field>
                  <YesNoNotSure label="Did you accept the alternate flight?" value={facts.passengerAcceptsAlternate} onChange={(v) => set("passengerAcceptsAlternate", v)} />
                </div>
              ) : null}
              <div className="grid gap-4 sm:grid-cols-2">
                <YesNoNotSure label="Were you booked on connecting flights?" value={facts.bookedConnectingFlights} onChange={(v) => setFacts({ ...facts, bookedConnectingFlights: v, ...(v === true ? {} : { finalArrivalDelayMinutes: null, finalArrivalScheduledAt: null, finalArrivalActualAt: null }) })} />
                <YesNoNotSure label="Were you denied boarding on the first leg?" value={facts.deniedFirstLeg} onChange={(v) => set("deniedFirstLeg", v)} />
              </div>
              {facts.bookedConnectingFlights ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Scheduled final arrival date and time" hint="As on your original ticket (airport-local).">
                    <input aria-label="Scheduled final arrival date and time" type="datetime-local" className={inputCls} value={finalArrivalScheduledAt ?? ""} onChange={(e) => set("finalArrivalScheduledAt", e.target.value || null)} />
                  </Field>
                  <Field label="Actual final arrival date and time" hint={derivedFinalArrivalMinutes != null ? `Final arrival was ${derivedFinalArrivalMinutes} minutes late — 180 minutes (3 hours) is the boundary.` : "When you actually reached the final destination; the delay is worked out for you."}>
                    <input aria-label="Actual final arrival date and time" type="datetime-local" className={inputCls} value={finalArrivalActualAt ?? ""} onChange={(e) => set("finalArrivalActualAt", e.target.value || null)} />
                  </Field>
                </div>
              ) : null}
            </div>
          ) : null}

          <button type="button" aria-expanded={showOptional} onClick={() => setShowOptional((v) => !v)} className={btnGhost}>
            {showOptional ? "Hide optional details" : "Add optional details (booking, payment, downgrade)"}
          </button>
          {showOptional ? <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Segmented
              label="Booked through"
              value={facts.bookingChannel}
              onChange={(v) => set("bookingChannel", v)}
              options={[
                { value: "airline_direct", label: "Airline directly" },
                { value: "agent_portal", label: "Agent / portal" },
                { value: "unknown", label: "Not sure" },
              ]}
            />
            <Segmented
              label="Paid by"
              value={facts.paymentMethod}
              onChange={(v) => set("paymentMethod", v)}
              options={[
                { value: "credit_card", label: "Credit card" },
                { value: "cash", label: "Cash" },
                { value: "other", label: "Other" },
                { value: "unknown", label: "Not sure" },
              ]}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {facts.disruptionType === "cancelled" ? (
              <YesNoNotSure label="Did you check in on time?" value={facts.checkedIn} onChange={(v) => set("checkedIn", v)} />
            ) : null}
            <Segmented
              label="Email/phone on the booking?"
              value={facts.contactProvided == null ? "unknown" : facts.contactProvided ? "yes" : "no"}
              onChange={(v) => set("contactProvided", v === "unknown" ? null : v === "yes")}
              options={[
                { value: "yes", label: "Yes" },
                { value: "no", label: "No" },
                { value: "unknown", label: "Not sure" },
              ]}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Segmented
              label="Downgraded to a lower class without your choice?"
              value={facts.downgraded == null ? "unknown" : facts.downgraded ? "yes" : "no"}
              onChange={(v) => setFacts({ ...facts, downgraded: v === "unknown" ? null : v === "yes", ...(v === "yes" ? {} : { downgradeDistanceKm: null, ticketCostInr: null, ...(facts.disruptionType === "delayed" ? {} : { sectorType: null }) }) })}
              options={[
                { value: "yes", label: "Yes, downgraded" },
                { value: "no", label: "No" },
                { value: "unknown", label: "Not sure" },
              ]}
            />
            {facts.downgraded ? (
              <Field label="Full ticket cost incl. taxes (₹)" hint="Para 3.5.1 base: domestic reimbursement is 75% of this.">
                <input aria-label="Full ticket cost including taxes in rupees" type="number" min={0} max={10000000} step={1} inputMode="numeric" className={inputCls} value={facts.ticketCostInr ?? ""} onChange={(e) => set("ticketCostInr", num(e.target.value))} placeholder="Example only: 20000" />
              </Field>
            ) : null}
            {facts.downgraded && facts.sectorType === "international" ? (
              <Field label="Flight distance in km (only if the airline showed it)" hint="International downgrade bands are 30% / 50% / 75% by distance. Leave blank if not shown — unknown stays unknown, never guessed.">
                <input aria-label="Flight distance in kilometres" type="number" min={0} max={20000} step={1} inputMode="numeric" className={inputCls} value={facts.downgradeDistanceKm ?? ""} onChange={(e) => set("downgradeDistanceKm", num(e.target.value))} placeholder="Example only: 4500" />
              </Field>
            ) : null}
          </div>

          <Field label="Reason in the airline's words" hint="Copy it exactly if you have it — it matters for the weather exception.">
            <input {...FIELDS.checkRights.reasonText} aria-label="Reason in the airline's words" className={inputCls} value={facts.reasonText} onChange={(e) => set("reasonText", e.target.value)} placeholder="Example only: low visibility / fog at Delhi" />
          </Field>
          </> : null}
          <Segmented label="If you can choose: alternate flight or refund?" value={facts.preferredOption} onChange={(v) => set("preferredOption", v)} options={[{value:"alternate",label:"Alternate flight"},{value:"refund",label:"Full refund"},{value:"undecided",label:"Not decided"}]} />
          <Field label="Airline message (evidence)">
            <textarea {...FIELDS.checkRights.evidenceText} aria-label="Airline message evidence" data-private="true" className={inputCls} rows={3} value={evidence} onChange={(e) => setEvidence(e.target.value)} placeholder="Paste the SMS/email here. Name, PNR, email and phone are removed before saving or quoting in a letter." />
            <CharCount value={evidence} max={4000} />
            <span className="text-xs font-semibold text-[var(--dim)]">Privacy: name, PNR, email, phone and ticket numbers in this box are removed before the evidence is saved or quoted in any letter. Keep your original screenshot yourself.</span>
            <button type="button" className="mt-2 min-h-[48px] rounded-full border border-[var(--border)] px-4 py-2 text-sm font-bold" disabled={evidence.trim().length < 10}
              onClick={() => { const p = parsePanicText(evidence, istToday()); setFacts({ ...facts,
                airline: p.airline || facts.airline, flightNumber: p.flightNumber || facts.flightNumber,
                origin: p.origin || facts.origin, destination: p.destination || facts.destination,
                flightDate: p.flightDate || facts.flightDate, departureTime: p.departureTime || facts.departureTime,
                disruptionType: p.disruptionType ?? facts.disruptionType, ...(() => { const c = factsForDisruption(facts, p.disruptionType ?? facts.disruptionType); return { noticeMinutesBeforeDeparture: c.noticeMinutesBeforeDeparture, missedConnectionSameTicket: c.missedConnectionSameTicket, alternateOffered: c.alternateOffered, alternateDepartureAfterOriginalMinutes: c.alternateDepartureAfterOriginalMinutes, passengerAcceptsAlternate: c.passengerAcceptsAlternate, volunteer: c.volunteer, confirmedTicket: c.confirmedTicket, reportedOnTime: c.reportedOnTime, deniedDueOvercapacity: c.deniedDueOvercapacity, bookedConnectingFlights: c.bookedConnectingFlights, deniedFirstLeg: c.deniedFirstLeg, finalArrivalDelayMinutes: c.finalArrivalDelayMinutes, sectorType: c.sectorType, downgradeDistanceKm: c.downgradeDistanceKm, ticketCostInr: c.ticketCostInr, notifiedAt: c.notifiedAt, revisedDepartureAt: c.revisedDepartureAt, revisedCommunicatedAt: c.revisedCommunicatedAt, alternateDepartureAt: c.alternateDepartureAt, finalArrivalScheduledAt: c.finalArrivalScheduledAt, finalArrivalActualAt: c.finalArrivalActualAt }; })(),
                // A parsed delay only counts for a delayed scenario.
                // Never revive the previous delayHours when re-reading
                // changes the disruption away from delayed (the
                // normaliser's null must stand), and only keep the
                // entered estimate when we were already delayed.
                delayHours: p.disruptionType === "delayed" ? (p.delayHours ?? (facts.disruptionType === "delayed" ? facts.delayHours : null)) : null,
                reasonCategory: p.reasonCategory !== "unknown" ? p.reasonCategory : facts.reasonCategory,
                reasonText: p.reasonText || facts.reasonText, fareInr: p.fareInr ?? facts.fareInr });
                setEvidence(scrubPanicText(evidence)); setScenarioChosen(true); }}>
              Re-read this evidence on my device
            </button>
            <span className="block text-xs font-semibold text-[var(--dim)]">Use after pasting a newer delay update: scheduled and revised times are read separately and the delay length is derived. Your evidence text is kept (with PII removed), never replaced by a summary.</span>
          </Field>

          {error ? (
            <p role="alert" className="rounded-xl bg-[var(--bad-bg)] px-4 py-3 text-sm font-semibold text-[var(--bad)]">
              {error}
            </p>
          ) : null}
          <button type="submit" disabled={check.isPending || !scenarioChosen || flightDateInvalid} className={cx(btnPrimary, "w-full sm:w-auto")}>
            <SearchCheck className="h-5 w-5" aria-hidden /> {check.isPending ? "Checking DGCA rules…" : flightDateInvalid ? "Fix the flight date first" : scenarioChosen ? "Show my rights" : "First choose what happened above"}
          </button>
        </form>

        <div ref={verdictRef} className="scroll-mt-24 space-y-5">
          {result ? (
            <>
              {isDemo ? <p role="note" className="rounded-2xl border border-[var(--warn)] bg-[var(--warn-bg)] px-4 py-3 font-bold text-[var(--text)]">DEMO verdict — XX-0000 is fictional and cannot be saved as a real case.</p> : null}
              {stale ? <p role="alert" className="rounded-2xl border border-[var(--bad)] bg-[var(--bad-bg)] px-4 py-3 font-bold text-[var(--bad)]">Facts changed — this verdict is stale. Tap “Show my rights” again before sharing, copying or saving.</p> : null}
              <VerdictCard verdict={result.verdict} missing={result.missing} readiness={result.readiness} />
              {!stale ? <ShareReport facts={result.snapshotFacts} /> : null}
              <section aria-label="Hindi claim letter" className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
                <h3 className="font-bold">हिंदी दावा पत्र (Hindi claim letter)</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">Same DGCA clauses, in Hindi. Review it, add your name/contact, and send it yourself — FogRescue never sends it for you.</p>
                <p className="mt-2 text-xs font-semibold text-[var(--dim)]">Identifiers masked on screen for screenshot safety. Copy uses the real letter.</p>
                <textarea aria-label="Hindi claim letter text" data-private="true" readOnly rows={10} value={maskIdentifiers(result.hindiLetter, [name, email, pnr])} className={cx(inputCls, "mt-3 text-sm leading-relaxed")} />
                <button type="button" disabled={stale} className={cx(btnGhost, "mt-3")} onClick={async () => { try { let letter = result.hindiLetter; if (result.identity !== identity) { const fresh = await api.checkRights({ ...result.snapshotFacts, evidenceText: evidence, pnr, passengerName: name, contactEmail: email }); letter = fresh.hindiLetter; setResult({ ...result, hindiLetter: letter, identity }); } await navigator.clipboard.writeText(letter); setHindiCopied(true); } catch { setHindiCopied(false); } }}>
                  <ClipboardCopy className="h-4 w-4" aria-hidden /> {hindiCopied ? "Copied!" : "Copy Hindi letter with real details"}
                </button>
              </section>
              <section aria-label="Save as a case" className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-7">
                <h3 className="font-display text-2xl font-semibold">Save this as a case</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
                  FogRescue will draft your claim letter, track deadlines, check the airline's reply, and prepare your AirSewa pack. {account.data?.user ? `Saving as ${account.data.user.email}.` : "Please log in first to save — checking rights stays free."}
                  {account.data?.ownerMode
                    ? " You are in owner mode, so this case is bound to the site owner identity — you can open it wherever you unlock owner mode, and it cannot be opened by guessing its number."
                    : " Your case is locked to this browser with a private access key — it cannot be opened by guessing its number."}{" "}
                  {account.data?.pnrEncryption === "enabled"
                    ? "Your PNR is stored encrypted, shown masked everywhere, and is deleted with the case."
                    : "PNR encryption is not configured on this deployment, so FogRescue will refuse to save a PNR — clear the PNR field to save without it."}
                </p>
                <div className="mt-4 grid gap-4 sm:grid-cols-3">
                  <Field label="Full name as on ticket">
                    <input {...FIELDS.createCase.passengerName} aria-label="Full name as on ticket" data-private="true" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Your full name — this signs your letter" />
                  </Field>
                  <Field label="Your email / phone">
                    <input data-private="true" {...FIELDS.createCase.contactEmail} aria-label="Your email or phone" data-private="true" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Example only: you@example.com or phone" />
                  </Field>
                  <Field label="PNR">
                    <input data-private="true" {...FIELDS.createCase.pnr} aria-label="PNR" data-private="true" className={inputCls} value={pnr} onChange={(e) => setPnr(e.target.value.toUpperCase())} placeholder="Example only: X7K2PQ" />
                  </Field>
                </div>
                <button type="button" disabled={save.isPending || flightDateInvalid || stale || isDemo} onClick={() => save.mutate()} className={cx(btnPrimary, "mt-5")}>
                  <FolderOpen className="h-5 w-5" aria-hidden /> {save.isPending ? "Saving…" : isDemo ? "DEMO cannot be saved" : stale ? "Re-run check before saving" : "Save case & draft my claim"}
                </button>
                <ol className="mt-6 space-y-2.5">
                  {result.verdict.nextSteps.map((s, i) => (
                    <li key={s} className="flex gap-3 text-sm leading-relaxed text-[var(--dim)]">
                      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] text-xs font-extrabold text-[var(--text)]">{i + 1}</span>
                      {s}
                    </li>
                  ))}
                </ol>
              </section>
            </>
          ) : (
            <div className="rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-8 text-center">
              <Plane className="mx-auto h-10 w-10 text-[var(--dim)]" aria-hidden />
              <p className="font-display mt-3 text-2xl font-semibold">Your verdict will appear here</p>
              <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-[var(--dim)]">
                Fill the facts and tap “Show my rights”. You will see what you are owed, what you are not owed, and which DGCA clause
                says so.
              </p>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

function CasesList({ onOpen, onCheck, onLogin }: { onOpen: (id: number) => void; onCheck: () => void; onLogin: () => void }) {
  const queryClient = useQueryClient();
  const [ownerHash, setOwnerHash] = useState(() => typeof location !== "undefined" && location.hash === "#owner");
  useEffect(() => { const f = () => setOwnerHash(location.hash === "#owner"); window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); }, []);
  const [adminTokenInput, setAdminTokenInput] = useState("");
  const [adminError, setAdminError] = useState("");
  const caseTokens = useMemo(() => Object.values(loadCaseTokens()), []);
  const q = useQuery({
    queryKey: ["cases"],
    queryFn: () => api.listCases({ accessTokens: caseTokens }),
  });
  const account = useQuery({ queryKey: ["account"], queryFn: () => api.getAccount({}) });
  const remindersQ = useQuery({
    queryKey: ["reminders"],
    queryFn: () => api.getReminders({ accessTokens: caseTokens }),
  });
  const stats = useQuery({
    queryKey: ["stats"],
    queryFn: () => api.getStats({}),
    enabled: !!account.data?.ownerMode,
  });
  const cases = q.data?.cases ?? [];
  const reminders = remindersQ.data?.reminders ?? [];
  // UI v3: client-side search + status filter over the real cases only.
  const [caseSearch, setCaseSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const statusesPresent = Object.keys(STATUS_LABELS).filter((st) => cases.some((c) => c.status === st));
  const caseQuery = caseSearch.trim().toLowerCase();
  const filteredCases = cases.filter((c) => {
    if (statusFilter !== "all" && c.status !== statusFilter) return false;
    if (!caseQuery) return true;
    const haystack = [c.title, c.airline, c.flightNumber, c.origin, c.destination, c.flightDate, c.headline, c.pnrMasked, c.disruptionType.replace("_", " "), STATUS_LABELS[c.status] ?? c.status]
      .join(" ")
      .toLowerCase();
    return haystack.includes(caseQuery);
  });
  return (
    <main className="mx-auto max-w-6xl px-4 py-8 pb-safe sm:px-6 sm:py-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold sm:text-4xl">My cases</h1>
          <p className="mt-2 text-base text-[var(--dim)]">Every disruption you are chasing, with its status and next step.</p>
        </div>
        <button type="button" onClick={onCheck} className={btnPrimary}>
          <SearchCheck className="h-5 w-5" aria-hidden /> New rights check
        </button>
      </div>

      <section aria-label="Your account" className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] px-5 py-4 text-sm">
        <p className="flex items-center gap-2 font-semibold">
          <UserRound className="h-4 w-4 text-[var(--accent)]" aria-hidden />
          {account.isPending ? "Checking your account…" : account.data?.ownerMode
            ? `Owner mode — ${account.data.accountCases} owner case${account.data.accountCases === 1 ? "" : "s"}`
            : account.data?.user
              ? `Signed in as ${account.data.user.email} — ${account.data.accountCases} account case${account.data.accountCases === 1 ? "" : "s"}${cases.length > account.data.accountCases ? ` + ${cases.length - account.data.accountCases} older guest case${cases.length - account.data.accountCases === 1 ? "" : "s"} in this browser only (not in your account)` : ""}`
              : "Guest in this browser — checking rights is free; log in to save new cases"}
        </p>
        <p className="mt-2 text-[var(--dim)]">
          {account.data?.user
            ? "Account cases are available after login on any device. Any older guest cases in this browser are shown only while their private access key remains here."
            : "Cases below are older guest cases unlocked by a private key stored only in this browser. If you clear browser data, that key cannot be recovered. New cases are saved to an account."}
          {" "}Export and delete-account controls live only in Account, behind stronger confirmation. Finished cases are automatically deleted {account.data?.retentionDays ?? 180} days after their last update; download your letter and AirSewa pack if you need them longer.
        </p>
        {!account.data?.user && !account.data?.ownerMode ? <button type="button" onClick={onLogin} className={`${btnGhost} mt-3`}>Log in to save cases</button> : null}
        {(account.data?.ownerMode || ownerHash) ? (
          <div className="mt-4 border-t border-[var(--border)] pt-4">
            <p className="font-bold">Site owner only</p>
            {!account.data?.ownerMode ? (
              <div className="mt-2 flex flex-wrap items-center gap-2.5">
                <input type="password" aria-label="Site owner admin token" data-private="true" autoComplete="off" className="w-64 max-w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]" value={adminTokenInput} onChange={(e) => setAdminTokenInput(e.target.value)} placeholder="Site owner admin token" />
                <button type="button" className={btnGhost} disabled={adminTokenInput.trim() === ""} onClick={async () => { setAdminToken(adminTokenInput.trim()); const fresh = await api.getAccount({}).catch(() => null); if (fresh?.ownerMode) { setAdminError(""); setAdminTokenInput(""); await queryClient.invalidateQueries(); } else { setAdminToken(null); setAdminError("That token was not accepted."); } }}>Unlock owner mode</button>
                {adminError ? <span role="alert" className="font-semibold text-[var(--bad)]">{adminError}</span> : null}
              </div>
            ) : <button type="button" className={`${btnGhost} mt-2`} onClick={async () => { setAdminToken(null); await queryClient.invalidateQueries(); }}>Lock owner mode</button>}
          </div>
        ) : null}
      </section>

      {reminders.length > 0 ? (
        <section aria-label="Deadlines and reminders" className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
          <h2 className="flex items-center gap-2 font-bold">
            <CalendarClock className="h-5 w-5 text-[var(--accent)]" aria-hidden /> Deadlines &amp; reminders
          </h2>
          <ul className="mt-4 space-y-3">
            {reminders.map((r) => (
              <li key={`${r.caseId}-${r.kind}`} className="flex flex-wrap items-start gap-3">
                <span
                  className={cx(
                    "mt-0.5 inline-flex shrink-0 rounded-full px-2.5 py-1 text-xs font-bold",
                    r.overdue ? "bg-[var(--bad-bg)] text-[var(--bad)]" : "bg-[var(--warn-bg)] text-[var(--warn)]",
                  )}
                >
                  {r.kind === "refund_due" ? "Refund due" : r.kind === "follow_up" ? "Follow up" : r.kind === "escalate" ? "Escalate" : "Auto-delete"}
                  {" · "}
                  {new Date(`${r.dueAt}T12:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: IST_TIME_ZONE })}
                </span>
                <p className="min-w-0 flex-1 text-sm leading-relaxed text-[var(--dim)]">
                  <button type="button" onClick={() => onOpen(r.caseId)} className="font-bold text-[var(--text)] underline-offset-2 hover:underline">
                    {r.title}
                  </button>{" "}
                  — {r.message}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {account.data?.ownerMode && stats.error ? (
        <p role="alert" className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 font-semibold text-[var(--bad)]">
          Site health is owner-only and could not be loaded — the admin token was not accepted. Lock owner mode and unlock again with the deployment token.
        </p>
      ) : null}
      {account.data?.ownerMode && stats.data ? (
        <section aria-label="Site health (owner)" className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
          <h2 className="flex items-center gap-2 font-bold">
            <ShieldCheck className="h-5 w-5 text-[var(--accent)]" aria-hidden /> Site health — owner view
          </h2>
          <div className="mt-4 grid gap-4 text-sm sm:grid-cols-3">
            <p>
              <span className="font-display block text-3xl font-semibold">{stats.data.casesTotal}</span>
              <span className="text-[var(--dim)]">cases in total ({stats.data.casesByStatus.map((s) => `${s.count} ${STATUS_LABELS[s.status] ?? s.status}`).join(", ") || "none"})</span>
            </p>
            <p>
              <span className="font-display block text-3xl font-semibold">
                {stats.data.aiCallsToday} <span className="text-base font-normal text-[var(--dim)]">/ {stats.data.aiDailyCap}</span>
              </span>
              <span className="text-[var(--dim)]">AI calls today against the daily safety cap ({stats.data.aiCalls7d} in the last 7 days)</span>
            </p>
            <p>
              <span className="font-display block text-3xl font-semibold">{stats.data.events7d.reduce((n, e) => n + e.count, 0)}</span>
              <span className="text-[var(--dim)]">
                product events in 7 days ({stats.data.events7d.map((e) => `${e.count} ${e.kind.replaceAll("_", " ")}`).join(", ") || "none yet"}) — counts only, no personal data
              </span>
            </p>
            <p>
              <span className="font-display block text-3xl font-semibold">{stats.data.usersTotal}</span>
              <span className="text-[var(--dim)]">registered users · {stats.data.notificationsTotal} notifications ({stats.data.notificationsUnread} unread) · {stats.data.appEventsTotal} product events all-time</span>
            </p>
            <p>
              <span className="font-display block text-3xl font-semibold">{Math.floor(stats.data.uptimeSeconds / 3600)}h {Math.floor((stats.data.uptimeSeconds % 3600) / 60)}m</span>
              <span className="text-[var(--dim)]">server uptime · {stats.data.adminAccess7d} admin views in 7 days (audit-logged as counts only) · {stats.data.issueReportsTotal} issue reports all-time</span>
            </p>
            <p className="sm:col-span-3 text-[var(--dim)]">
              Config status (booleans only, never values): backup {stats.data.config.backupConfigured ? "configured" : "not configured"} ·
              purge schedule {stats.data.config.purgeScheduleEnabled ? "on" : "off"} ·
              reset email {stats.data.config.mailConfigured ? "configured" : "not configured"} ·
              flight provider {stats.data.config.flightProviderConfigured ? "configured" : "not configured"} ·
              AI inference {stats.data.config.inferenceConfigured ? "configured" : "fallback only"} ·
              PNR encryption {stats.data.config.pnrEncryption}.<br />
              Rules: {stats.data.rulesVersion}. Full counts are also at the owner-only <code>/metrics</code> endpoint (admin-token header); <code>/healthz</code> and <code>/readyz</code> stay minimal.
            </p>
          </div>
        </section>
      ) : null}

      {q.isPending ? <div className="mt-10 grid gap-3" role="status" aria-label="Loading your cases"><p className="text-[var(--dim)]">Loading your cases…</p><div className="skeleton h-20" aria-hidden /><div className="skeleton h-20" aria-hidden /></div> : null}
      {q.error ? (
        <div role="alert" className="mt-10 flex flex-wrap items-center gap-3 rounded-xl bg-[var(--bad-bg)] px-4 py-3 font-semibold text-[var(--bad)]">
          <span>Could not load cases. {q.error instanceof Error ? q.error.message : ""} Your saved cases are not deleted — please try again.</span>
          <button type="button" disabled={q.isFetching} onClick={() => void q.refetch()} className={btnGhost}>{q.isFetching ? "Retrying…" : "Retry"}</button>
        </div>
      ) : null}
      {!q.isPending && !q.error && cases.length === 0 ? (
        <div className="mt-10 rounded-3xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-10 text-center">
          <FolderOpen className="mx-auto h-10 w-10 text-[var(--dim)]" aria-hidden />
          <p className="font-display mt-3 text-2xl font-semibold">No cases yet</p>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[var(--dim)]">
            When a flight is cancelled or delayed, run a rights check and save it here. FogRescue will draft the claim and track the
            airline's response with you.
          </p>
          <button type="button" onClick={onCheck} className={cx(btnPrimary, "mt-6")}>
            Check my rights <ArrowRight className="h-5 w-5" aria-hidden />
          </button>
        </div>
      ) : cases.length > 0 ? (
        <>
          <section aria-label="Search and filter your cases" className="panel mt-8 p-5">
            <label className="grid gap-1.5 text-sm font-bold">Search cases
              <input aria-label="Search cases" data-private="true" type="search" className={`${inputCls} case-search-input`} value={caseSearch} onChange={(e) => setCaseSearch(e.target.value)} placeholder="Example: airline, flight number, Delhi or refund" />
            </label>
            <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Filter cases by status">
              <button type="button" aria-pressed={statusFilter === "all"} onClick={() => setStatusFilter("all")} className="filter-chip">All cases ({cases.length})</button>
              {statusesPresent.map((st) => (
                <button key={st} type="button" aria-pressed={statusFilter === st} onClick={() => setStatusFilter(st)} className="filter-chip">
                  {STATUS_LABELS[st] ?? st} ({cases.filter((c) => c.status === st).length})
                </button>
              ))}
            </div>
            <p className="mt-3 text-sm text-[var(--dim)]" aria-live="polite">
              Showing {filteredCases.length} of {cases.length} case{cases.length === 1 ? "" : "s"}
              {statusFilter !== "all" ? ` with status ${STATUS_LABELS[statusFilter] ?? statusFilter}` : ""}
              {caseSearch.trim() ? ` matching “${caseSearch.trim()}”` : ""}.
            </p>
          </section>
          {filteredCases.length === 0 ? (
            <div className="empty-state mt-6">
              <FolderOpen className="mx-auto h-10 w-10 text-[var(--dim)]" aria-hidden />
              <p className="font-display mt-3 text-2xl font-semibold">No cases match your search</p>
              <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[var(--dim)]">No saved case matches that search and status filter. Try a different flight, airline or status — nothing is hidden or guessed.</p>
              <button type="button" onClick={() => { setCaseSearch(""); setStatusFilter("all"); }} className={cx(btnGhost, "mt-5")}>Clear search and filters</button>
            </div>
          ) : (
        <ul className="mt-8 grid gap-4 sm:grid-cols-2">
          {filteredCases.map((c: CaseSummary) => (
            <li key={c.id}>
              <button
                type="button"
                onClick={() => onOpen(c.id)}
                className="w-full rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 text-left transition hover:border-[var(--accent)]"
              >
                <div className="flex items-start justify-between gap-3">
                  <p className="flex items-center gap-2 font-bold">
                    {c.disruptionType === "delayed" ? (
                      <CalendarClock className="h-5 w-5 shrink-0 text-[var(--accent)]" aria-hidden />
                    ) : (
                      <PlaneLanding className="h-5 w-5 shrink-0 text-[var(--accent)]" aria-hidden />
                    )}
                    {c.title}
                  </p>
                  <StatusPill status={c.status} />
                </div>
                <p className="mt-2 text-sm text-[var(--dim)]">
                  {[c.flightDate, c.pnrMasked ? `PNR ${c.pnrMasked}` : "", c.disruptionType.replace("_", " ")].filter(Boolean).join(" · ")}
                </p>
                {c.headline ? <p className="font-display mt-3 text-lg leading-snug font-medium">{c.headline}</p> : null}
                <p className="mt-2 text-xs font-bold tracking-wide text-[var(--dim)] uppercase">{progressText(c.status)}</p>
                <span aria-label={`Case tracker: ${progressText(c.status)}`} className="mt-2 flex gap-1" role="img">
                  {PIPELINE.map((p, i) => {
                    const idx = PIPELINE.findIndex((x) => x.status === c.status);
                    return <span key={p.status} title={p.label} className="h-1.5 flex-1 rounded-full" style={{ background: idx >= 0 && i <= idx ? "var(--accent)" : "var(--border)" }} />;
                  })}
                </span>
                {(() => { const r = reminders.filter((x) => x.caseId === c.id).sort((a, b) => a.dueAt.localeCompare(b.dueAt))[0]; return r ? (
                  <p className="mt-2 text-xs font-bold text-[var(--warn)]">Next: {r.kind.replace("_", " ")} by {new Date(`${r.dueAt}T12:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: IST_TIME_ZONE })}{r.overdue ? " — overdue" : ""}</p>
                ) : <p className="mt-2 text-xs font-semibold text-[var(--dim)]">Next: open the case for its next step and deadlines.</p>; })()}
                <p className="mt-2"><FreshnessBadge label={`Updated ${new Date(c.updatedAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: IST_TIME_ZONE })}`} tone="neutral" /></p>
                {c.purgeAt ? (
                  <p className="mt-2 text-xs font-semibold text-[var(--dim)]">
                    Auto-deletes {new Date(c.purgeAt).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: IST_TIME_ZONE })} (retention period for finished cases)
                  </p>
                ) : null}
                <p className="mt-3 flex items-center gap-1.5 text-sm font-semibold text-[var(--accent)]">
                  Open case <ArrowRight className="h-4 w-4" aria-hidden />
                </p>
              </button>
            </li>
          ))}
        </ul>
          )}
        </>
      ) : null}
    </main>
  );
}

function refundDeadline(c: CaseDetail): string | null {
  if (!c.sentAt) return null;
  const sent = new Date(c.sentAt);
  const fmt = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: IST_TIME_ZONE });
  if (c.facts.bookingChannel === "agent_portal") {
    const d = new Date(sent);
    let added = 0;
    while (added < 14) {
      d.setTime(d.getTime() + 86_400_000);
      const wd = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: IST_TIME_ZONE }).format(d);
      if (wd !== "Sat" && wd !== "Sun") added++;
    }
    return `Refund should be completed by about ${fmt(d)} (14 working days from when you sent the claim, CAR Part II).`;
  }
  if (c.facts.paymentMethod === "credit_card") {
    const d = new Date(sent.getTime() + 7 * 86_400_000);
    return `Card refund due within 7 days of cancellation — by about ${fmt(d)} if counted from your claim date (CAR Part II).`;
  }
  return null;
}

function CaseView({ id, onBack }: { id: number; onBack: () => void }) {
  const qc = useQueryClient();
  const [token] = useState(() => getCaseToken(id));
  const q = useQuery({ queryKey: ["case", id], queryFn: () => api.getCase({ id, accessToken: token }) });
  const caseTokens = useMemo(() => Object.values(loadCaseTokens()), []);
  const remindersQ = useQuery({
    queryKey: ["reminders"],
    queryFn: () => api.getReminders({ accessTokens: caseTokens }),
  });
  const [letter, setLetter] = useState<string | null>(null);
  const [letterLang, setLetterLang] = useState<"en" | "hi">("en");
  const [revealLetter, setRevealLetter] = useState(false);
  const [reply, setReply] = useState("");
  const [analysis, setAnalysis] = useState<(ApiResponse<typeof api, "analyseReply"> & { checkedReply: string }) | null>(null);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteDetail, setNoteDetail] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [nodalEmail, setNodalEmail] = useState("");

  const invalidate = () => {
    void qc.invalidateQueries({ queryKey: ["case", id] });
    for (const k of ["cases","dashboard","notifications","reminders","account","case"]) void qc.invalidateQueries({ queryKey: [k] });
    void qc.invalidateQueries({ queryKey: ["reminders"] });
  };
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : "Something went wrong. Please try again.");

  const statusMut = useMutation({
    mutationFn: (status: CaseDetail["status"]) => api.updateCaseStatus({ id, accessToken: token, status, note: "", date: "" }),
    onSuccess: () => {
      setError("");
      setAnalysis(null); // a manual stage change makes any reply analysis stale
      setNotice("Status updated and logged on your timeline.");
      invalidate();
    },
    onError: fail,
  });
  const saveLetter = useMutation({
    mutationFn: (text: string) => api.saveClaimLetter({ id, accessToken: token, letter: text }),
    onSuccess: () => {
      setNotice("Claim letter saved.");
      invalidate();
    },
    onError: fail,
  });
  const [replyChallenge, setReplyChallenge] = useState<{ id: string; question: string } | null>(null);
  const [replyChallengeAnswer, setReplyChallengeAnswer] = useState("");
  const askReplyChallenge = useMutation({
    mutationFn: () => api.createChallenge({}),
    onSuccess: (r) => {
      setReplyChallenge({ id: r.challengeId, question: r.question });
      setReplyChallengeAnswer("");
    },
    onError: fail,
  });
  const [replyTurnstileToken, setReplyTurnstileToken] = useState("");
  const analyse = useMutation({
    mutationFn: () =>
      api.analyseReply({
        id,
        accessToken: token,
        replyText: reply.trim(),
        clientId: getClientId(),
        ...(replyTurnstileToken ? { turnstileToken: replyTurnstileToken } : {}),
        ...(replyChallenge && replyChallengeAnswer.trim() !== ""
          ? { challenge: { id: replyChallenge.id, answer: Number(replyChallengeAnswer) } }
          : {}),
      }),
    onSuccess: (r) => {
      setAnalysis({ ...r, checkedReply: reply.trim() });
      setError("");
      setReplyChallenge(null);
      setReplyChallengeAnswer("");
      invalidate();
    },
    onError: (e) => {
      if (isChallengeError(e)) {
        setError("The AI reader is under heavy load. Answer the quick human check below, then retry.");
        askReplyChallenge.mutate();
        return;
      }
      fail(e);
    },
  });
  const addNote = useMutation({
    mutationFn: () => api.addCaseNote({ id, accessToken: token, title: noteTitle.trim(), detail: noteDetail.trim(), date: "" }),
    // P2 (18 Dec 2026): optimistic note with rollback — the note appears
    // on the timeline instantly; if the server refuses, the timeline is
    // restored exactly and the typed note stays in the form.
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: ["case", id] });
      const previous = qc.getQueryData<CaseDetail>(["case", id]);
      if (previous) {
        qc.setQueryData<CaseDetail>(["case", id], {
          ...previous,
          events: [...previous.events, { id: -Date.now(), kind: "note", title: noteTitle.trim(), detail: noteDetail.trim(), eventDate: null, createdAt: new Date().toISOString() }],
        });
      }
      return { previous };
    },
    onSuccess: () => {
      setNoteTitle("");
      setNoteDetail("");
      setNotice("Note added to your timeline.");
      invalidate();
    },
    onError: (e, _vars, ctx) => {
      if (ctx?.previous) qc.setQueryData(["case", id], ctx.previous);
      fail(e);
    },
  });
  const pack = useMutation({
    mutationFn: () => api.airSewaPack({ id, accessToken: token }),
    onSuccess: (r) => {
      downloadPdf(r.filename, "AirSewa grievance pack", r.content);
      setNotice("AirSewa pack PDF downloaded. File it at airsewa.gov.in with your evidence attached.");
    },
    onError: fail,
  });
  const contactsQ = useQuery({
    queryKey: ["airline-contacts", q.data?.facts.airline ?? ""],
    queryFn: () => api.airlineContacts({ airline: q.data?.facts.airline ?? "", subject: "Flight disruption claim under DGCA CAR Part IV", body: "" }),
    enabled: Boolean(q.data),
  });
  const calendar = useMutation({
    mutationFn: () => api.caseCalendar({ id, accessToken: token }),
    onSuccess: (r) => {
      const url = URL.createObjectURL(new Blob([r.content], { type: "text/calendar;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = r.filename;
      a.click();
      URL.revokeObjectURL(url);
      setNotice(`Calendar file downloaded with ${r.eventCount} deadline(s) — open it to add them to your phone calendar.`);
    },
    onError: fail,
  });
  const del = useMutation({
    mutationFn: () => api.deleteCase({ id, accessToken: token }),
    onSuccess: () => {
      forgetCaseToken(id);
      for (const k of ["cases","dashboard","notifications","reminders","account","case"]) void qc.invalidateQueries({ queryKey: [k] });
      onBack();
    },
    onError: fail,
  });

  const c = q.data;
  const englishLetter = letter ?? c?.claimLetter ?? "";
  const letterText = letterLang === "hi" ? (c?.claimLetterHindi ?? "") : englishLetter;
  const deadline = useMemo(() => (c ? refundDeadline(c) : null), [c]);

  if (q.isPending) return <main className="mx-auto max-w-6xl px-4 py-12" role="status" aria-label="Loading your case"><p className="font-bold">Loading your case…</p><div className="skeleton mt-4 h-28" aria-hidden /><div className="skeleton mt-3 h-20" aria-hidden /></main>;
  if (q.error || !c)
    return (
      <main className="mx-auto max-w-6xl px-4 py-12">
        <p role="alert" className="rounded-xl bg-[var(--bad-bg)] px-4 py-3 font-semibold text-[var(--bad)]">
          {q.error instanceof Error ? q.error.message : "Case not found."}
        </p>
        <button type="button" onClick={onBack} className={cx(btnGhost, "mt-4")}>Back to my cases</button>
      </main>
    );

  const copyText = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(`${what} copied — paste it into your email or the AirSewa form.`);
    } catch {
      setError("Copy was blocked by the browser. Select the text and copy it manually.");
    }
  };

  const subject = letterText.split("\n")[0]?.replace(/^(Subject|विषय):\s*/, "") ?? "Flight disruption claim";
  const body = letterText.split("\n").slice(2).join("\n");
  const mailto = `mailto:${encodeURIComponent(nodalEmail.trim())}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;

  const myReminders = (remindersQ.data?.reminders ?? []).filter((r) => r.caseId === id);
  const nextDeadline = myReminders.find((r) => r.kind !== "auto_delete") ?? myReminders[0];
  const deadlineDays = nextDeadline ? Math.ceil((new Date(`${nextDeadline.dueAt}T12:00:00+05:30`).getTime() - Date.now()) / 86_400_000) : null;
  const currentStep = PIPELINE.findIndex((p) => p.status === c.status);

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 pb-safe sm:px-6 sm:py-12">
      <button type="button" onClick={onBack} className="text-sm font-semibold text-[var(--accent)] underline-offset-2 hover:underline">
        ← My cases
      </button>
      <div className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-semibold sm:text-4xl">{c.title}</h1>
          <p className="mt-1.5 text-sm text-[var(--dim)]">
            {[c.facts.flightDate, c.facts.departureTime, c.pnrMasked ? `PNR ${c.pnrMasked}` : "", c.facts.reasonText].filter(Boolean).join(" · ")}
          </p>
          {[
            c.facts.notifiedAt ? `Airline first informed you: ${c.facts.notifiedAt.replace("T", " ")}` : "",
            c.facts.revisedDepartureAt ? `Revised departure: ${c.facts.revisedDepartureAt.replace("T", " ")}` : "",
            c.facts.revisedCommunicatedAt ? `Revised time communicated: ${c.facts.revisedCommunicatedAt.replace("T", " ")}` : "",
            c.facts.alternateDepartureAt ? `Alternate departure: ${c.facts.alternateDepartureAt.replace("T", " ")}` : "",
            c.facts.finalArrivalScheduledAt ? `Scheduled final arrival: ${c.facts.finalArrivalScheduledAt.replace("T", " ")}` : "",
            c.facts.finalArrivalActualAt ? `Actual final arrival: ${c.facts.finalArrivalActualAt.replace("T", " ")}` : "",
          ].filter(Boolean).length ? (
            <p className="mt-1 text-sm text-[var(--dim)]">
              {[
                c.facts.notifiedAt ? `Airline first informed you: ${c.facts.notifiedAt.replace("T", " ")}` : "",
                c.facts.revisedDepartureAt ? `Revised departure: ${c.facts.revisedDepartureAt.replace("T", " ")}` : "",
                c.facts.revisedCommunicatedAt ? `Revised time communicated: ${c.facts.revisedCommunicatedAt.replace("T", " ")}` : "",
                c.facts.alternateDepartureAt ? `Alternate departure: ${c.facts.alternateDepartureAt.replace("T", " ")}` : "",
                c.facts.finalArrivalScheduledAt ? `Scheduled final arrival: ${c.facts.finalArrivalScheduledAt.replace("T", " ")}` : "",
                c.facts.finalArrivalActualAt ? `Actual final arrival: ${c.facts.finalArrivalActualAt.replace("T", " ")}` : "",
              ].filter(Boolean).join(" · ")} (airport-local times as entered)
            </p>
          ) : null}
        </div>
        <StatusPill status={c.status} />
      </div>

      {deadline ? (
        <p className="mt-4 flex items-start gap-2 rounded-2xl bg-[var(--warn-bg)] px-4 py-3 text-sm font-semibold text-[var(--warn)]">
          <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {deadline}
        </p>
      ) : null}
      {c.purgeAt ? (
        <p className="mt-4 flex items-start gap-2 rounded-2xl bg-[var(--surface-2)] px-4 py-3 text-sm font-semibold text-[var(--dim)]">
          <Trash2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> This finished case will be automatically deleted on{" "}
          {new Date(c.purgeAt).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: IST_TIME_ZONE })} under the
          retention policy. Download your AirSewa pack or copy the letter if you want to keep them.
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="mt-4 flex items-start gap-2 rounded-2xl bg-[var(--good-bg)] px-4 py-3 text-sm font-semibold text-[var(--good)]">
          <Check className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> {notice}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-4 rounded-2xl bg-[var(--bad-bg)] px-4 py-3 text-sm font-semibold text-[var(--bad)]">
          {error}
        </p>
      ) : null}

      <div className="sticky-deadline-bar" role="status">
        <span><strong>{nextDeadline ? `Deadline ${new Date(`${nextDeadline.dueAt}T12:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: IST_TIME_ZONE })}` : "No deadline set"}</strong>{deadlineDays != null ? ` · ${deadlineDays < 0 ? `${Math.abs(deadlineDays)}d overdue` : deadlineDays === 0 ? "today" : `in ${deadlineDays}d`}` : ""}</span>
        <span className="sticky-deadline-action">{NEXT_STEP_TEXT[c.status] ?? ""}</span>
      </div>
      <section aria-label="Case cockpit" className="case-cockpit mt-6">
        <div className="cockpit-tile"><span className="cockpit-tile-label">Status</span><strong>{STATUS_LABELS[c.status] ?? c.status}</strong><span>{progressText(c.status)}</span></div>
        <div className="cockpit-tile"><span className="cockpit-tile-label">Next deadline</span><strong>{nextDeadline ? new Date(`${nextDeadline.dueAt}T12:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: IST_TIME_ZONE }) : "None set"}</strong><span>{nextDeadline ? (deadlineDays != null && deadlineDays < 0 ? `${Math.abs(deadlineDays)} day${Math.abs(deadlineDays) === 1 ? "" : "s"} overdue — act now` : deadlineDays === 0 ? "Due today" : `In ${deadlineDays} day${deadlineDays === 1 ? "" : "s"}`) : "Mark the claim sent to start deadline tracking"}</span></div>
        <div className="cockpit-tile next-action-tile"><span className="cockpit-tile-label">Next action</span><strong>{NEXT_STEP_TEXT[c.status] ?? ""}</strong></div>
      </section>
      <section aria-label="Case progress" className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
        <h2 className="font-bold">Case progress</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">
          {c.status === "closed" ? "This case is closed." : `You are at step ${Math.max(currentStep + 1, 1)} of ${PIPELINE.length}.`} Tap a
          stage when you reach it — FogRescue logs it with today's date, your paper trail for AirSewa.
        </p>
        <ol className="mt-5 flex flex-wrap items-start gap-y-4" aria-label="Claim progress steps">
          {PIPELINE.map((p, i) => {
            const done = currentStep >= 0 && i < currentStep;
            const current = i === currentStep;
            return (
              <li key={p.status} className="flex items-start">
                <button
                  type="button"
                  disabled={statusMut.isPending}
                  onClick={() => statusMut.mutate(p.status)}
                  aria-pressed={current}
                  aria-label={`Mark stage: ${p.label}${current ? " (current stage)" : done ? " (done)" : ""}`}
                  className="group flex w-[4.6rem] flex-col items-center gap-1.5 text-center"
                >
                  <span
                    className={cx(
                      "flex h-9 w-9 items-center justify-center rounded-full border-2 text-sm font-extrabold transition",
                      done
                        ? "border-[var(--good)] bg-[var(--good)] text-white"
                        : current
                          ? "border-[var(--accent-strong)] bg-[var(--accent-strong)] text-[var(--on-accent)] ring-4 ring-[var(--accent-strong)]/25"
                          : "border-[var(--border)] bg-[var(--surface)] text-[var(--dim)] group-hover:border-[var(--accent)]",
                    )}
                  >
                    {done ? <Check className="h-4.5 w-4.5" aria-hidden /> : i + 1}
                  </span>
                  <span className={cx("text-[11px] leading-tight font-semibold", current ? "text-[var(--text)]" : "text-[var(--dim)]")}>
                    {p.label}
                  </span>
                </button>
                {i < PIPELINE.length - 1 ? (
                  <span className={cx("mt-[17px] h-0.5 w-3 shrink-0 rounded sm:w-5", currentStep > i ? "bg-[var(--good)]" : "bg-[var(--border)]")} aria-hidden />
                ) : null}
              </li>
            );
          })}
        </ol>
        <div className="mt-5 rounded-2xl bg-[var(--surface-2)] px-4 py-3.5">
          <p className="text-sm leading-relaxed">
            <strong>Next step:</strong> {NEXT_STEP_TEXT[c.status] ?? ""}
          </p>
          {nextDeadline ? (
            <p className="mt-1.5 flex items-start gap-2 text-sm leading-relaxed font-semibold text-[var(--warn)]">
              <CalendarClock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>
                Next date:{" "}
                {new Date(`${nextDeadline.dueAt}T12:00:00+05:30`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: IST_TIME_ZONE })}{" "}
                — {nextDeadline.message}
              </span>
            </p>
          ) : null}
          <div className="mt-3 flex flex-wrap gap-2.5">
            <button type="button" disabled={calendar.isPending || !c.sentAt} onClick={() => calendar.mutate()} className={btnGhost} title={c.sentAt ? "Download refund / follow-up / AirSewa dates for your phone calendar" : "Mark the claim as sent first"}>
              <CalendarClock className="h-4 w-4" aria-hidden /> {calendar.isPending ? "Preparing…" : "Add deadlines to calendar (.ics)"}
            </button>
            {token ? (
              <button
                type="button"
                onClick={() => void copyText(`${window.location.origin}${window.location.pathname}#case=${id}&key=${token}`, "Private case link")}
                className={btnGhost}
                title="Copies a private link that opens this case on another device. Anyone with the link can open the case — keep it secret, never post it publicly."
              >
                <ClipboardCopy className="h-4 w-4" aria-hidden /> Copy private case link
              </button>
            ) : null}
          </div>
          {!c.sentAt ? <p className="mt-1.5 text-xs text-[var(--dim)]">Calendar deadlines unlock after you mark the claim as sent. The private case link contains your access key — treat it like a password.</p> : null}
          <button
            type="button"
            disabled={statusMut.isPending}
            onClick={() => statusMut.mutate("closed")}
            aria-pressed={c.status === "closed"}
            className="mt-3 text-sm font-semibold text-[var(--dim)] underline-offset-2 hover:text-[var(--text)] hover:underline"
          >
            Close this case instead
          </button>
        </div>
      </section>

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <VerdictCard verdict={c.verdict} missing={c.missing} readiness={c.readiness} />
          <ShareReport facts={{ ...EMPTY_FACTS, ...c.facts }} />
          {c.evidenceText ? (
            <section aria-label="Evidence on record" className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
              <h2 className="flex items-center gap-2 font-bold">
                <FileText className="h-5 w-5 text-[var(--accent)]" aria-hidden /> Airline message on record
              </h2>
              <p className="mt-3 rounded-2xl bg-[var(--surface-2)] px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap">{c.evidenceText}</p>
            </section>
          ) : null}
        </div>

        <div className="space-y-6">
          <section aria-label="Claim letter" className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
            <h2 className="flex items-center gap-2 font-bold">
              <Mail className="h-5 w-5 text-[var(--accent)]" aria-hidden /> Your claim letter
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
              Review and edit freely. Send it to the airline's customer care / Nodal Officer (published on the airline's website,
              para 3.10.4). FogRescue never sends it for you.
            </p>
            <div role="group" aria-label="Claim letter language" className="mt-3 flex w-fit rounded-full border border-[var(--border)] bg-[var(--surface-2)] p-1">
              <button type="button" aria-pressed={letterLang === "en"} onClick={() => setLetterLang("en")} className={cx("rounded-full px-3 py-1 text-sm font-bold", letterLang === "en" ? "bg-[var(--accent-strong)] text-[var(--on-accent)]" : "text-[var(--dim)]")}>English letter</button>
              <button type="button" aria-pressed={letterLang === "hi"} onClick={() => setLetterLang("hi")} className={cx("rounded-full px-3 py-1 text-sm font-bold", letterLang === "hi" ? "bg-[var(--accent-strong)] text-[var(--on-accent)]" : "text-[var(--dim)]")}>हिंदी पत्र</button>
            </div>
            <p className="mt-3 flex flex-wrap items-center gap-2 text-xs font-semibold text-[var(--dim)]">
              {revealLetter ? "Real identifiers visible — do not screenshot or share this view." : "Identifiers masked on screen for screenshot safety."}
              <button type="button" aria-pressed={revealLetter} onClick={() => setRevealLetter((v) => !v)} className="font-bold text-[var(--accent)] underline-offset-2 hover:underline">
                {revealLetter ? "Mask identifiers" : "Reveal real details to edit"}
              </button>
            </p>
            <textarea
              {...FIELDS.saveClaimLetter.letter} aria-label="Claim letter text" data-private="true"
              className={cx(inputCls, "mt-2 font-mono text-[13px] leading-relaxed")}
              rows={16}
              value={revealLetter ? letterText : maskIdentifiers(letterText, [c.passengerName, c.contactEmail])}
              readOnly={letterLang === "hi" || !revealLetter}
              onChange={(e) => { if (letterLang === "en" && revealLetter) setLetter(e.target.value); }}
            />
            <CharCount value={letterText} max={12000} />
            {contactsQ.data?.contacts ? (
              <div className="mt-3 rounded-2xl bg-[var(--surface-2)] px-4 py-3 text-sm leading-relaxed">
                <p className="font-bold">{contactsQ.data.contacts.airline} grievance contacts</p>
                <p className="mt-1 text-[var(--dim)]">
                  From the airline's official grievance page (last verified {contactsQ.data.contacts.lastVerified}; re-checked quarterly, next due {contactsQ.data.contacts.nextVerifyDue}). Write to customer care
                  first, then the Nodal Officer, then the Appellate Authority.
                </p>
                <div className="mt-2.5 flex flex-wrap gap-2">
                  {contactsQ.data.contacts.customerCare ? (
                    <button type="button" onClick={() => setNodalEmail(contactsQ.data!.contacts!.customerCare!)} className={btnGhost}>
                      Customer care
                    </button>
                  ) : null}
                  <button type="button" onClick={() => setNodalEmail(contactsQ.data!.contacts!.nodalOfficer)} className={btnGhost}>
                    Nodal Officer
                  </button>
                  <button type="button" onClick={() => setNodalEmail(contactsQ.data!.contacts!.appellateAuthority)} className={btnGhost}>
                    Appellate Authority
                  </button>
                  <a href={contactsQ.data.contacts.sourceUrl} target="_blank" rel="noreferrer" className={cx(btnGhost, "underline-offset-2 hover:underline")}>
                    Verify on airline site
                  </a>
                </div>
              </div>
            ) : contactsQ.data ? (
              <p className="mt-3 rounded-2xl bg-[var(--surface-2)] px-4 py-3 text-sm leading-relaxed text-[var(--dim)]">
                No verified grievance email on file for this airline yet (directory covers {contactsQ.data.directory.join(", ")}).
                Use the Nodal Officer address published on the airline's own grievance page — FogRescue never guesses an address.
              </p>
            ) : null}
            <p className="mt-2 text-xs text-[var(--dim)]">Contact bounced or wrong? <ReportIssue compact /></p>
            <div className="mt-3">
              <Field label="Send to (airline email)" hint="Pick a verified contact above, or paste one from the airline's grievance page.">
                <input aria-label="Airline email address" data-private="true" type="email" className={inputCls} value={nodalEmail} onChange={(e) => setNodalEmail(e.target.value)} placeholder="nodal@airline.example" />
              </Field>
            </div>
            <div className="mt-4 flex flex-wrap gap-2.5">
              <button type="button" onClick={() => void copyText(letterText, "Claim letter")} className={btnPrimary}>
                <ClipboardCopy className="h-4 w-4" aria-hidden /> Copy letter with real details
              </button>
              <button type="button" onClick={() => downloadPdf("fogrescue-claim-letter.pdf", "Claim letter to the airline", englishLetter)} className={btnGhost}>
                <Download className="h-4 w-4" aria-hidden /> Download letter PDF (real details)
              </button>
              <a href={mailto} className={btnGhost}>
                <Send className="h-4 w-4" aria-hidden /> Open in my mail app
              </a>
              <button type="button" disabled={saveLetter.isPending || letter == null} onClick={() => saveLetter.mutate(englishLetter)} className={btnGhost}>
                Save edits
              </button>
            </div>
          </section>

          <section aria-label="Check the airline reply" className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
            <h2 className="flex items-center gap-2 font-bold">
              <SearchCheck className="h-5 w-5 text-[var(--accent)]" aria-hidden /> Airline replied? Check it here
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">
              Paste the reply. FogRescue compares it line by line against what you are owed and drafts the follow-up for whatever is
              still missing.
            </p>
            <textarea
              {...FIELDS.analyseReply.replyText} aria-label="Airline reply text"
              className={cx(inputCls, "mt-3")}
              rows={5}
              value={reply}
              onChange={(e) => setReply(e.target.value)}
              placeholder="Example only: Dear Guest, due to low visibility your flight was cancelled. Refund will be processed as per policy…"
            />
            <CharCount value={reply} max={3000} />
            <button
              type="button"
              disabled={analyse.isPending}
              onClick={() => {
                if (reply.trim().length < 10) {
                  setError("Paste the airline's reply first (at least a sentence or two).");
                  return;
                }
                setError("");
                analyse.mutate();
              }}
              className={cx(btnPrimary, "mt-3")}
            >
              {analyse.isPending ? "Checking reply…" : "Check this reply"}
            </button>
            <TurnstileWidget onToken={setReplyTurnstileToken} />
            {replyChallenge ? (
              <HumanCheck
                challenge={replyChallenge}
                answer={replyChallengeAnswer}
                setAnswer={setReplyChallengeAnswer}
                onRetry={() => analyse.mutate()}
                busy={analyse.isPending}
              />
            ) : null}
            {analysis ? (
              <div className="mt-5 space-y-4">
                {analysis.checkedReply !== reply.trim() ? (
                  <p role="alert" className="rounded-2xl bg-[var(--warn-bg)] px-4 py-3 text-sm font-semibold text-[var(--warn)]">
                    Reply text changed after this check — the analysis below is stale. Check the edited reply again before using the follow-up draft.
                  </p>
                ) : null}
                <p className="rounded-2xl bg-[var(--surface-2)] px-4 py-3 text-sm leading-relaxed">
                  <strong className="capitalize">{analysis.assessment}.</strong> {analysis.explanation}
                </p>
                {analysis.offered.length ? (
                  <div>
                    <h3 className="text-sm font-bold text-[var(--good)]">Clearly offered</h3>
                    <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-[var(--dim)]">
                      {analysis.offered.map((o) => (
                        <li key={o}>{o}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {analysis.gaps.length ? (
                  <div>
                    <h3 className="text-sm font-bold text-[var(--warn)]">Still missing</h3>
                    <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-[var(--dim)]">
                      {analysis.gaps.map((g) => (
                        <li key={g}>{g}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                <div>
                  <h3 className="text-sm font-bold">Follow-up draft</h3>
                  <p className="mt-1.5 rounded-2xl bg-[var(--surface-2)] px-4 py-3 font-mono text-[13px] leading-relaxed whitespace-pre-wrap">
                    {analysis.followUpDraft}
                  </p>
                  <button type="button" disabled={analysis.checkedReply !== reply.trim()} onClick={() => void copyText(analysis.followUpDraft, "Follow-up draft")} className={cx(btnGhost, "mt-3")}>
                    <ClipboardCopy className="h-4 w-4" aria-hidden /> Copy follow-up
                  </button>
                </div>
              </div>
            ) : null}
          </section>

          <DocumentsPanel caseId={id} accessToken={token} />
          <section aria-label="AirSewa escalation" className="rounded-3xl border border-[var(--border)] bg-[var(--ink)] p-5 text-white sm:p-6">
            <h2 className="flex items-center gap-2 font-bold">
              <Landmark className="h-5 w-5 text-amber-300" aria-hidden /> Escalate to AirSewa
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-stone-300">
              If the airline has not resolved this, file on the official AirSewa portal (para 3.9.2). The pack contains every field,
              the grievance summary with clauses, your case history, and the evidence checklist.
            </p>
            <div className="mt-4 flex flex-wrap gap-2.5">
              <button type="button" disabled={pack.isPending} onClick={() => pack.mutate()} className={btnPrimary}>
                <Download className="h-4 w-4" aria-hidden /> {pack.isPending ? "Preparing…" : "Download AirSewa pack (PDF)"}
              </button>
              <a
                href="https://airsewa.gov.in"
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-2 rounded-xl border border-white/30 px-4 py-2.5 text-sm font-semibold text-white hover:border-amber-300"
              >
                Open airsewa.gov.in
              </a>
            </div>
          </section>
        </div>
      </div>

      <section aria-label="Case timeline" className="case-timeline-panel mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
        <h2 className="font-bold">Case timeline</h2><p className="mt-1 text-sm text-[var(--dim)]">Every logged event, in order — your paper trail for the airline and AirSewa.</p>
        <ol className="mt-4 space-y-0">
          {c.events.map((e, i) => (
            <li key={e.id} className="relative flex gap-4 pb-5 last:pb-0">
              {i < c.events.length - 1 ? <span className="absolute top-4 left-[7px] h-full w-px bg-[var(--border)]" aria-hidden /> : null}
              <span className="z-10 mt-1 h-[15px] w-[15px] shrink-0 rounded-full border-[3px] border-[var(--accent-strong)] bg-[var(--surface)]" aria-hidden />
              <div className="min-w-0">
                <p className="font-semibold">
                  {e.title} <span className="ml-1 text-xs font-semibold text-[var(--dim)]">{e.eventDate ?? ""}</span>
                </p>
                {e.detail ? <p className="mt-0.5 text-sm leading-relaxed whitespace-pre-wrap text-[var(--dim)]">{e.detail}</p> : null}
              </div>
            </li>
          ))}
        </ol>
        <div className="mt-6 grid gap-3 border-t border-[var(--border)] pt-5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_auto]">
          <input {...FIELDS.addCaseNote.title} aria-label="Note title" data-private="true" className={inputCls} value={noteTitle} onChange={(e) => setNoteTitle(e.target.value)} placeholder="Note title — e.g. Complaint ref received" />
          <input {...FIELDS.addCaseNote.detail} aria-label="Note detail" data-private="true" className={inputCls} value={noteDetail} onChange={(e) => setNoteDetail(e.target.value)} placeholder="Detail — e.g. Ref 6E-2026-8841, refund promised in 7 days" />
          <button
            type="button"
            disabled={addNote.isPending}
            onClick={() => {
              if (!noteTitle.trim()) {
                setError("Give the note a title first — for example “Complaint reference received”.");
                return;
              }
              setError("");
              addNote.mutate();
            }}
            className={btnGhost}
          >
            Add note
          </button>
        </div>
      </section>

      <section aria-label="Delete case" className="mt-6 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
        {!confirmDelete ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-[var(--dim)]">Done with this case? Deleting removes the PNR, evidence and timeline permanently.</p>
            <button type="button" onClick={() => setConfirmDelete(true)} className="inline-flex items-center gap-2 rounded-xl border border-[var(--bad)] px-4 py-2.5 text-sm font-semibold text-[var(--bad)]">
              <Trash2 className="h-4 w-4" aria-hidden /> Delete case
            </button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="font-semibold text-[var(--bad)]">Delete this case permanently? <span className="font-normal text-[var(--dim)]">Press and hold to confirm — release to cancel.</span></p>
            <div className="flex gap-2.5">
              <HoldToDelete label="Hold to delete case" pendingLabel="Deleting…" durationMs={1400} disabled={del.isPending} onConfirm={() => del.mutate()} className="rounded-xl bg-[var(--bad)] px-4 py-2.5 text-sm font-bold text-white" />
              <button type="button" onClick={() => setConfirmDelete(false)} className={btnGhost}>
                Keep it
              </button>
            </div>
          </div>
        )}
      </section>
    </main>
  );
}

function LegalPage({ section }: { section: "privacy" | "terms" | "disclaimer" }) {
  const content: Record<
    "privacy" | "terms" | "disclaimer",
    { title: string; intro: string; blocks: [string, string][] }
  > = {
    privacy: {
      title: "Privacy policy",
      intro:
        "FogRescue is a personal casework tool. This page says exactly what is stored, why, and how you stay in control of it. Last updated 1 January 2027.",
      blocks: [
        [
          "What is stored",
          "When you save a case, FogRescue stores the details you entered: flight facts (airline, flight, route, date), the airline message you pasted as evidence, your verdict and claim letter, timeline notes, and — only if you type them — your PNR, name, and email/phone for the letter signature. The rights check itself can be used without saving anything. Optional bot-detection telemetry is off unless you accept it (see below).",
        ],
        [
          "How your cases are protected",
          "FogRescue accounts: log in to save cases to your account. Account cases open only for your signed-in account — logging out hides them, and another account on the same browser cannot see them. Older guest cases (saved before accounts) use a long, unguessable private access key kept in your browser; the server stores only a one-way hash of that key, and after 10 wrong key attempts a case locks its key access for an hour. The site owner, using the deployment admin token, can additionally open cases bound to the owner identity (their own cases); the admin token alone does not open guest cases.",
        ],
        [
          "If you lose your access key",
          "A guest key cannot be recovered or re-issued: FogRescue deliberately keeps no copy that could open your case, and support cannot reset it. If you clear this browser's data, that case stays locked forever — which is the same protection that keeps strangers out. Keep your own copies of the claim letter and AirSewa pack (both downloadable from the case page) if the case matters to you.",
        ],
        [
          "PNR and personal details",
          "When the operator has configured a PNR encryption key (the normal production setup), your PNR field is stored encrypted (AES-256-GCM) with the key kept outside the database; if no key is configured, FogRescue refuses to store a PNR at all rather than keep it in plain text. Your PNR is shown masked (for example X7••••) in case lists and on the case page; the full PNR appears inside documents you generate for yourself — your claim letter draft and AirSewa pack — and in evidence text you paste manually on the check form, stored as written, so treat a saved case as sensitive. Panic-flow evidence has PNR, email and phone removed on your device first. Your PNR, name, and contact details are never sent to the AI reader: the reply-check feature describes your case to the model using flight facts only.",
        ],
        [
          "How long cases are kept",
          "Cases marked resolved or closed are automatically deleted after the retention period (180 days by default; the operator may set 90 days) from their last update, together with their PNR, evidence, and timeline. Open cases are kept while you are still working on them. The case page shows the exact deletion date for a finished case, and you can delete any case yourself at any time.",
        ],
        [
          "Optional bot-detection telemetry (SentinelTrace)",
          "FogRescue does not load the SentinelTrace script or send any telemetry unless you press Accept on the telemetry banner. If you accept, SentinelTrace sends tab, session/page-visit, previous-visit, pending-previous-visit, visitor, journey and site IDs; this site's hostname/origin, page and referrer paths without query or hash, tab visibility and timing/duration; mouse, scroll and click positions, click category and whether events were trusted; keyboard timing; and input metadata such as input type, paste/trusted/programmatic flags and length changes for ordinary fields. Field values are never sent. Password fields and fields marked private for PNR, name, email, phone or evidence are excluded from keyboard, input and paste metadata too; general mouse, scroll and click position/category may still be sent. It also sends browser/device signals such as user agent, platform, language, screen/viewport size, touch, hardware concurrency, timezone offset, webdriver status, pointer type (mouse, touch or pen) and device pixel ratio, so the site owner can tell people from bots and AI agents. The receiving server also sees your IP address, as with any web request, and closing or leaving the page may queue a final beacon payload — never what you type, and never passwords. It never receives your PNR, name, email, phone, evidence text, or case details. If you reject, nothing is loaded or sent. You can change your mind at any time with the Bot-detection telemetry button: turning it off clears pending events, removes the stored visitor, tab, journey, previous-visit and pending-previous-visit identifiers and stops later collection; the current page-visit, journey, previous-visit and pending-previous-visit identifiers remain in memory only and may be reused and sent again if you turn it back on on the same page (with new visitor and tab identifiers). Telemetry already sent is not recalled, and a request already in flight, or a beacon already queued, when you turn it off may still arrive.",
        ],
        [
          "Usage counts",
          "FogRescue counts product events — for example how many rights checks ran or cases were created — so the site owner can see usage and keep the AI safety caps tuned. These counts store only the event type and time: never your PNR, name, message text, or which case an event belonged to. There are no advertising trackers; the only optional telemetry is the consent-gated SentinelTrace described above.",
        ],
        [
          "AI processing",
          "The panic flow reads your flight number, pasted message, screenshot or boarding pass on your device only — name and PNR are removed before anything is kept, and no PNR is ever asked for. One feature uses an AI model: checking a pasted airline reply against your rights. That reply text is sent to the model for that one task; paste only what you are comfortable having processed.",
        ],
        [
          "Deletion and control",
          "You can delete any case at any time from its case page. Deletion permanently removes the case, its PNR, evidence, claim letter, and timeline. Finished cases are also deleted automatically after the retention period (see “How long cases are kept”). FogRescue does not sell data, run advertising trackers, or share your cases with airlines, DGCA, or AirSewa — it cannot send anything on your behalf.",
        ],
      ],
    },
    terms: {
      title: "Terms of use",
      intro:
        "By using FogRescue you agree to these simple terms. FogRescue is a self-help tool for Indian domestic air passengers. Last updated 12 December 2026.",
      blocks: [
        [
          "What FogRescue does",
          "FogRescue reads the airline message you paste, checks your situation against a fixed table of DGCA Civil Aviation Requirements, drafts letters and follow-ups, tracks your case, and prepares an AirSewa-ready grievance pack. You review everything and send or file it yourself — FogRescue never contacts an airline or any authority for you.",
        ],
        [
          "Your responsibilities",
          "Check every extracted detail before relying on a verdict — a wrong date, flight number, or reason can change the answer. Keep your own copies of tickets, messages, and receipts. Use FogRescue only for your own bookings, or for someone who has asked you to help them.",
        ],
        [
          "Accuracy and outcomes",
          "Rights summaries are based on DGCA CAR Section 3, Series M, Part IV (Rev. 4, 2023) and Part II refund rules (Rev. 3, 2026), with the rules version and last-verified date printed on every verdict. Rules change, airlines and AirSewa decide each case on its own facts, and no outcome is guaranteed. Verify the current rules on the DGCA website before filing.",
        ],
        [
          "Fair use",
          "The AI reading features are rate-limited per device and overall to keep the service usable and affordable for everyone — limits are counted per browser/device rather than per network address, so sharing a mobile network with other passengers never blocks you for their use. When usage is very heavy you may be asked to answer a quick human-check question before an AI feature runs. Automated or bulk use, or attempts to access another person's case, are not permitted.",
        ],
      ],
    },
    disclaimer: {
      title: "Disclaimer",
      intro: "The short version: FogRescue gives you information and drafts, not legal advice or a guaranteed result.",
      blocks: [
        [
          "Not legal advice",
          "FogRescue is not a law firm, and nothing here is legal advice or creates a lawyer–client relationship. The rights shown are plain-language summaries of the DGCA Civil Aviation Requirements; the official CAR text prevails over any summary. For a high-value or disputed claim, consult a lawyer or a consumer forum.",
        ],
        [
          "No affiliation",
          "FogRescue is an independent tool. It is not affiliated with, endorsed by, or connected to the DGCA, the Ministry of Civil Aviation, AirSewa, or any airline. Names of airlines and of AirSewa are used only to describe where you send your claim.",
        ],
        [
          "The fog rule, honestly",
          "Where a disruption is clearly attributable to fog or other meteorological conditions, DGCA rules treat it as an extraordinary circumstance and cash compensation is not payable (CAR Part IV, para 1.5 and 3.3.4). FogRescue will never promise you compensation the rules do not provide — and it will make sure you claim everything the rules do provide: your alternate flight or full refund, facilities, and refund deadlines.",
        ],
        [
          "You send everything yourself",
          "FogRescue prepares drafts and packs only. It does not email airlines, submit grievances to AirSewa, or act in your name in any way. Always read a draft before sending it, and keep the complaint reference number the airline gives you.",
        ],
      ],
    },
  };
  const c = content[section];
  return (
    <main className="mx-auto max-w-6xl px-4 py-8 pb-safe sm:px-6 sm:py-12">
      <div className="max-w-4xl"><h1 className="font-display text-3xl font-semibold sm:text-4xl">{c.title}</h1>
      <p className="mt-3 text-base leading-relaxed text-[var(--dim)]">{c.intro}</p>
      <div className="mt-8 space-y-4">
        {c.blocks.map(([h, b]) => (
          <section key={h} className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
            <h2 className="font-bold">{h}</h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[var(--dim)]">{b}</p>
          </section>
        ))}
      </div></div>
    </main>
  );
}

function RightsLibrary({ anchor, onCheck, onWeather, onCheckAirline, onCheckAirport }: {
  anchor?: string | null; onCheck: () => void; onWeather: () => void;
  onCheckAirline: (a: string) => void; onCheckAirport: (code: string, city: string) => void;
}) {
  const [scenarioFilter, setScenarioFilter] = useState<string>(anchor === "baggage-guide" ? "baggage" : "all");
  const [guideSearch, setGuideSearch] = useState("");
  useEffect(() => {
    if (anchor) document.getElementById(anchor)?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [anchor]);
  const sections: { title: string; icon: typeof Plane; rows: [string, string, string][] }[] = [
    {
      title: "Flight cancelled by the airline",
      icon: PlaneLanding,
      rows: [
        ["Told 2+ weeks before", "Alternate flight or refund, as acceptable to you", "3.3.1"],
        ["Told under 2 weeks, up to 24h before", "Alternate flight or refund, as acceptable to you", "3.3.1"],
        ["Not informed in time (under 24h)", "Alternate flight, OR full refund + compensation ₹5,000 (block ≤1h) / ₹7,500 (1–2h) / ₹10,000 (>2h), capped at one-way basic fare + fuel charge; plus airport meals while waiting", "3.3.2"],
        ["No email/phone on booking", "No financial compensation; refund/alternate + reasonable waiting facilities still apply", "3.3.3"],
        ["Fog / weather / ATC / security cause", "No cash compensation where the disruption is clearly attributable to the conditions (extraordinary circumstance). Alternate-or-refund choice remains; you may ask the airline to state the recorded cause in writing", "1.5, 3.3.4"],
      ],
    },
    {
      title: "Flight delayed",
      icon: CalendarClock,
      rows: [
        ["Meals & refreshments (checked in on time)", "Expected delay 2h+ (block ≤2.5h), 3h+ (block 2.5–5h), 4h+ (block >5h)", "3.4.1, 3.8.1(a)"],
        ["Domestic delay over 6 hours", "Alternate flight within 6 hours OR full refund — your choice", "3.4.2"],
        ["Delay over 24h, or over 6h for 8pm–3am departures", "Hotel accommodation when necessary, including transfers", "3.4.3, 3.8.1(b)"],
        ["Fog / extraordinary cause", "Airline not obliged to provide para 3.8 facilities — ask anyway, keep receipts", "3.4.4"],
        ["Who proves notice timing?", "The airline bears the burden of proof on whether/when you were informed", "3.4.5"],
      ],
    },
    {
      title: "Denied boarding (overbooking)",
      icon: PlaneTakeoff,
      rows: [
        ["First step", "Airline must ask for volunteers before denying anyone involuntarily", "3.2.1"],
        ["Alternate departs within 1 hour", "No compensation", "3.2.2"],
        ["Alternate within 24 hours", "200% of one-way basic fare + fuel charge, max ₹10,000", "3.2.2(a)"],
        ["Alternate after 24 hours", "400% of one-way basic fare + fuel charge, max ₹20,000", "3.2.2(b)"],
        ["You decline the alternate", "Full ticket refund + 400%, max ₹20,000", "3.2.2(c)"],
      ],
    },
    {
      title: "Refunds & grievances",
      icon: ReceiptText,
      rows: [
        ["Paid by credit card", "Refund within 7 days of cancellation to the card account", "Part II Rev. 3"],
        ["Paid in cash", "Immediate refund at the airline office where you bought the ticket", "Part II Rev. 3"],
        ["Agent / portal booking", "Airline must ensure refund within 14 working days; airline stays responsible", "Part II Rev. 3"],
        ["Credit shell / voucher", "Only if you choose it — never the airline's default", "Part II Rev. 3"],
        ["Complain to the airline", "Customer care → Nodal Officer → Appellate Authority; unique reference number for every complaint", "3.9.1, 3.10.4–3.10.5"],
        ["Escalate", "AirSewa portal/app; then statutory body/court if still unsatisfied", "3.9.2–3.9.3"],
      ],
    },
  ];
  return (
    <main className="mx-auto max-w-6xl px-4 py-8 pb-safe sm:px-6 sm:py-12">
      <h1 className="font-display text-3xl font-semibold sm:text-4xl">DGCA passenger rights, in plain words</h1>
      <p className="mt-3 max-w-3xl text-base leading-relaxed text-[var(--dim)]">
        From the DGCA Civil Aviation Requirements, Section 3, Series M, Part IV (Rev. 4, 25 January 2023, effective 15 February
        2023) and Part II refund rules (Rev. 3, 2026). Clause numbers are shown so you can quote them to the airline. This is a
        plain-language summary, not legal advice — the CAR text prevails. <strong>Checked against the cited CAR text on 13 Dec 2026.</strong>
      </p>
      <div className="mt-6 rounded-3xl bg-[var(--ink)] p-5 text-white sm:p-6">
        <p className="flex items-start gap-3 text-base leading-relaxed">
          <CloudFog className="mt-0.5 h-6 w-6 shrink-0 text-amber-300" aria-hidden />
          <span>
            <strong>The fog rule:</strong> meteorological conditions are an extraordinary circumstance. Where a disruption is
            clearly attributable to them, no cash compensation is payable (para 1.5, 3.3.4) — the airline should be able to show
            fog was the actual cause of your flight's disruption. Your alternate-flight-or-full-refund choice, refund deadlines,
            and grievance rights remain fully intact either way.
          </span>
        </p>
      </div>

      <nav aria-label="Rights contents" className="sticky top-2 z-10 mt-6 flex flex-wrap gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3">
        {[["all","All scenarios"],...sections.map((s)=>[s.title,s.title] as [string,string]),["baggage","Baggage"] as [string,string]].map(([v,label]) => (
          <button key={v} type="button" aria-pressed={scenarioFilter===v} onClick={() => setScenarioFilter(v!)} className="filter-chip">{label}</button>
        ))}
      </nav>
      <div className="mt-8 space-y-8">
        {sections.filter((s) => scenarioFilter === "all" || s.title === scenarioFilter).map((s) => (
          <section key={s.title} aria-label={s.title} className="overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--surface)]">
            <h2 className="flex items-center gap-2.5 border-b border-[var(--border)] bg-[var(--surface-2)] px-5 py-4 text-lg font-bold sm:px-7">
              <s.icon className="h-5 w-5 text-[var(--accent)]" aria-hidden /> {s.title}
            </h2>
            <ul className="divide-y divide-[var(--border)]">
              {s.rows.map(([when, what, clause]) => (
                <li key={when} className="grid gap-1 px-5 py-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_auto] sm:items-start sm:gap-4 sm:px-7">
                  <p className="font-semibold">{when}</p>
                  <p className="text-sm leading-relaxed text-[var(--dim)]">{what}</p>
                  <span className="w-fit rounded-md bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-bold whitespace-nowrap text-[var(--dim)]">
                    Para {clause}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>


      {scenarioFilter === "all" ? <section aria-label="Outcome split and jurisdiction" className="mt-8 grid gap-4 lg:grid-cols-2">
        <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
          <h2 className="font-display text-2xl font-semibold">Five separate outcomes</h2>
          <ul className="mt-3 space-y-2 text-sm leading-relaxed text-[var(--dim)]">
            <li><strong className="text-[var(--text)]">Cash compensation</strong> — only where DGCA provides it; proven fog usually removes it.</li>
            <li><strong className="text-[var(--text)]">Refund</strong> — full ticket refund where the rules give you that choice, with Part II deadlines.</li>
            <li><strong className="text-[var(--text)]">Rebooking</strong> — alternate flight, as acceptable to you where the clause says so.</li>
            <li><strong className="text-[var(--text)]">Care</strong> — meals, refreshments and hotel by waiting time; fog softens this duty, so ask and keep receipts.</li>
            <li><strong className="text-[var(--text)]">Expenses</strong> — meal/hotel/cab costs you paid: claim with receipts and the complaint reference; never guaranteed.</li>
          </ul>
          <p className="mt-3 text-sm font-semibold">FogRescue charges no fee and takes no assignment of your claim — the letter is yours to send.</p>
        </div>
        <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
          <h2 className="font-display text-2xl font-semibold">Which law applies?</h2>
          <ul className="mt-3 space-y-2 text-sm leading-relaxed text-[var(--dim)]">
            <li><strong className="text-[var(--text)]">Departing India</strong> — DGCA CAR governs; this guide and the checker apply. EU amounts do not apply.</li>
            <li><strong className="text-[var(--text)]">Departing the EU/EEA</strong> — EU261 may govern instead. Claim with the airline, then the departure country's National Enforcement Body.</li>
            <li><strong className="text-[var(--text)]">Departing the UK</strong> — UK261 may govern instead. Claim with the airline, then UK CAA / ADR.</li>
          </ul>
          <p className="mt-3 text-sm text-[var(--dim)]">The checker routes you by departure airport and warns when a DGCA verdict would not be the governing law. FogRescue does not calculate EU/UK amounts.</p>
        </div>
      </section> : null}

      {(scenarioFilter === "all" || scenarioFilter === "baggage") ? <section id="baggage-guide" aria-label="Baggage guide" className="mt-8 scroll-mt-24 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
        <h2 className="font-display text-2xl font-semibold">Baggage lost, delayed or damaged — separate guide</h2>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">Baggage is not decided by the fog/disruption verdict above. Do this first, in order:</p>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-[var(--dim)]">
          <li><strong className="text-[var(--text)]">Report at the airport before leaving</strong> — file a Property Irregularity Report (PIR) at the airline baggage desk and keep the PIR reference and baggage tag.</li>
          <li><strong className="text-[var(--text)]">Photograph everything</strong> — damaged bag, contents, tags and the PIR form.</li>
          <li><strong className="text-[var(--text)]">Keep essential-purchase receipts</strong> if your bag is delayed; reimbursement is assessed by the airline, not guaranteed.</li>
          <li><strong className="text-[var(--text)]">Claim in writing to the airline</strong> with PIR reference, ticket and receipts, and note the complaint reference number they must give you.</li>
          <li><strong className="text-[var(--text)]">Deadlines are short and vary</strong> by domestic/international carriage and airline conditions — check your airline's baggage page today rather than waiting. International carriage may fall under the Montreal Convention; domestic carriage under DGCA/airline conditions.</li>
          <li><strong className="text-[var(--text)]">Escalate</strong> via the airline Nodal Officer, then AirSewa, with the PIR and reference numbers.</li>
        </ol>
        <p className="mt-3 text-sm font-semibold">FogRescue does not invent baggage amounts or deadlines — your PIR, receipts and the airline's written reply decide the claim.</p>
      </section> : null}

      {scenarioFilter === "all" ? <section aria-label="Airline and airport rights pages" className="mt-8 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
        <h2 className="font-display text-2xl font-semibold">Airline &amp; airport rights pages</h2>
        <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">Same DGCA rules for every Indian airline and airport — no invented success rates. Pick yours to start a check pre-filled, or open fog risk for the airport.</p>
        <label className="mt-4 grid max-w-md gap-1.5 text-sm font-bold">Search airline or airport
          <input aria-label="Search airline or airport" type="search" className={inputCls} value={guideSearch} onChange={(e) => setGuideSearch(e.target.value)} placeholder="Example: IndiGo, Delhi, DEL" />
        </label>
        <h3 className="mt-5 font-bold">Airlines</h3>
        <div className="mt-2 flex flex-wrap gap-2">
          {AIRLINES.filter((a) => a.toLowerCase().includes(guideSearch.trim().toLowerCase())).map((a) => (
            <button key={a} type="button" onClick={() => onCheckAirline(a)} className="filter-chip">{a} rights</button>
          ))}
        </div>
        <h3 className="mt-5 font-bold">Airports — fog risk + rights</h3>
        <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {INDIAN_AIRPORTS.filter(([code, city]) => `${code} ${city}`.toLowerCase().includes(guideSearch.trim().toLowerCase())).map(([code, city]) => (
            <div key={code} className="rounded-2xl bg-[var(--surface-2)] p-3">
              <p className="font-extrabold">{city} <span className="flight-data text-sm text-[var(--dim)]">{code}</span></p>
              <p className="mt-1 flex flex-wrap gap-2 text-sm font-bold">
                <button type="button" onClick={() => onCheckAirport(code, city)} className="tap text-[var(--accent)] underline-offset-2 hover:underline">Check rights from {code}</button>
                <button type="button" onClick={onWeather} className="tap text-[var(--accent)] underline-offset-2 hover:underline">Fog risk</button>
              </p>
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs text-[var(--dim)]">Fog risk is FogRescue's visibility indicator with source + IST time — not an official IMD, DGCA or airport warning.</p>
        {guideSearch.trim() && !AIRLINES.some(a=>a.toLowerCase().includes(guideSearch.trim().toLowerCase())) && !INDIAN_AIRPORTS.some(([code,city])=>`${code} ${city}`.toLowerCase().includes(guideSearch.trim().toLowerCase())) ? <p role="status" className="mt-3 font-semibold text-[var(--dim)]">No airline or airport matches “{guideSearch.trim()}” — try a name like IndiGo or a code like DEL.</p> : null}
      </section> : null}

      <div className="mt-10 flex flex-wrap items-center gap-3">
        <button type="button" onClick={onCheck} className={btnPrimary}>
          Check my own flight <ArrowRight className="h-5 w-5" aria-hidden />
        </button>
        <a
          href="https://www.dgca.gov.in/digigov-portal/Upload?flag=iframeAttachView&attachId=we1PSlOuQhYdHcwKKrm7ew%3D%3D"
          target="_blank"
          rel="noreferrer"
          className={btnGhost}
        >
          <BookOpenText className="h-4 w-4" aria-hidden /> Read the DGCA CAR Part IV PDF
        </a>
        <a href="https://airsewa.gov.in" target="_blank" rel="noreferrer" className={btnGhost}>
          <Landmark className="h-4 w-4" aria-hidden /> AirSewa portal
        </a>
      </div>
    </main>
  );
}
