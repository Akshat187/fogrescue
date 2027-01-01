import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, BadgeCheck, CloudFog, Copy, ExternalLink, HeartHandshake, MessageCircle, Plane, Scale, Share2, Users, X } from "lucide-react";
import { api, type ApiResponse } from "./api";
import { formatVisibility, FRESHNESS_DEFINITION } from "./weather";
import { HoldToDelete } from "./HoldToDelete";

type Result = ApiResponse<typeof api, "winterDisruption">;
const input = "min-h-[48px] w-full rounded-xl border border-stone-600 bg-[#292524] px-3.5 py-3 text-base text-white placeholder:text-stone-400 outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-400/30";
const label = "grid gap-1.5 text-sm font-bold text-stone-200";

function parseDdMm(v: string): string { const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(v.trim()); if (!m) return ""; const d=Number(m[1]),mo=Number(m[2]),y=Number(m[3]); const dt=new Date(Date.UTC(y,mo-1,d)); if(dt.getUTCFullYear()!==y||dt.getUTCMonth()!==mo-1||dt.getUTCDate()!==d) return ""; return `${y}-${String(mo).padStart(2,"0")}-${String(d).padStart(2,"0")}`; }
function spelled(iso: string): string { return new Date(`${iso}T12:00:00+05:30`).toLocaleDateString("en-IN",{day:"numeric",month:"short",year:"numeric",timeZone:"Asia/Kolkata"}); }
export function DelayedPage({ onCheck, onWeather }: { onCheck: () => void; onWeather: () => void }) {
  const [airline, setAirline] = useState("");
  const [flightNumber, setFlightNumber] = useState("");
  const [flightDate, setFlightDate] = useState("");
  const [flightDateText, setFlightDateText] = useState("");
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [disruptionType, setDisruptionType] = useState<"delayed" | "cancelled" | "denied_boarding">("delayed");
  const [delayHours, setDelayHours] = useState("");
  const [reasonCategory, setReasonCategory] = useState<"fog_weather" | "technical" | "crew_operations" | "unknown">("unknown");
  const [familyName, setFamilyName] = useState("");
  const [etaText, setEtaText] = useState("");
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState(false);
  const [formError, setFormError] = useState("");
  const [watchStatus, setWatchStatus] = useState<"unknown"|"on_time"|"delayed"|"cancelled">("unknown");
  const [shareLink, setShareLink] = useState("");
  const [shareVerified, setShareVerified] = useState<boolean|null>(null);
  const account = useQuery({ queryKey: ["account"], queryFn: () => api.getAccount({}), staleTime: 30_000 });
  const watches = useQuery({ queryKey: ["familyWatches", account.data?.user?.email ?? "guest"], queryFn: () => api.listFamilyWatches({}), enabled: !account.isPending, refetchOnWindowFocus: true });
  const saveWatch = useMutation({
    mutationFn: () => api.createFamilyWatch({ airline, flightNumber, origin, destination, flightDate, departureTime: "", status: watchStatus, delayHours: delayHours === "" ? null : Number(delayHours), etaText, reasonCategory }),
    onSuccess: async (r) => { const link=`${location.origin}${r.sharePath}`; setShareLink(link); void watches.refetch();
      // Verify the fresh link actually opens before telling the user to share it.
      try { const v=await api.getFamilyWatch({shareToken:r.shareToken}); setShareVerified(v.found); } catch { setShareVerified(false); } },
  });
  const updateWatch = useMutation({
    mutationFn: (a: { id: number; status?: "unknown"|"on_time"|"delayed"|"cancelled"; revoke?: boolean; remove?: boolean }) => api.updateFamilyWatch({ id: a.id, status: a.status, revoke: a.revoke ?? false, remove: a.remove ?? false }),
    onSuccess: (_r, vars) => { if (vars.revoke || vars.remove) { setShareLink(""); setShareVerified(null); } void watches.refetch(); },
  });
  const run = useMutation({
    mutationFn: () => api.winterDisruption({
      airline, flightNumber, origin, destination, flightDate, departureTime: "",
      disruptionType, reasonCategory, reasonText: "", noticeTiming: "unknown",
      blockTimeHours: null, delayHours: delayHours === "" ? null : Number(delayHours),
      checkedIn: null, contactProvided: null, bookingChannel: "unknown",
      paymentMethod: "unknown", fareInr: null, downgraded: null, ticketCostInr: null, preferredOption: "undecided",
      familyName, etaText,
    }),
    onSuccess: (r: Result) => { setMessage(r.family.message); setCopied(false); },
  });
  const r = run.data;
  const share = async () => {
    if (navigator.share) { try { await navigator.share({ title: "Flight update", text: message }); } catch { /* user cancelled */ } }
    else { await navigator.clipboard.writeText(message); setCopied(true); }
  };
  return (
    <main className="tower-bg min-h-screen">
      <section className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12" aria-label="Disruption cockpit">
        <p className="eyebrow eyebrow-light rounded-full border border-amber-400/40 bg-amber-400/10 px-3.5 py-2">
          <CloudFog className="h-4 w-4" aria-hidden /> Winter Disruption Assistant
        </p>
        <h1 className="font-display mt-4 max-w-3xl text-4xl leading-[1.05] font-semibold text-white sm:text-5xl">
          My flight is delayed — <span className="text-amber-300">show my options.</span>
        </h1>
        <p className="mt-3 max-w-2xl text-lg text-stone-300">
          Rebooking channels, your DGCA rights, airport fog conditions, and a family ETA message you send yourself.
          No fake seats, no fake prices, no invented flight status.
        </p>

        <div className="cockpit-instruments mt-8">
          <div className="instrument"><span>Flight</span><strong className="flight-data">{flightNumber || "Not entered"}</strong><small>{airline || "Airline not entered"}</small></div>
          <div className="instrument"><span>Route</span><strong className="flight-data">{origin || "FROM"} → {destination || "TO"}</strong><small>{flightDate || "Date not entered"}</small></div>
          <div className="instrument"><span>Status source</span><strong>{r ? (r.flight.configured ? r.flight.status : "Not confirmed") : "Not checked yet"}</strong><small>{r ? r.flight.message : "Provider status only — never guessed"}</small></div>
          <div className="instrument instrument-next"><span>Next action</span><strong>{r ? "Compare rebook · rights · family" : "Enter flight, show options"}</strong><small>Three separate panels below</small></div>
        </div>
        <div className="mt-5 grid gap-5 lg:grid-cols-[3fr_2fr]">
          <section aria-label="Your flight" className="tower-card p-5 sm:p-6">
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-white"><Plane className="h-5 w-5 text-amber-300" aria-hidden /> Your flight</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className={label}>Airline<input aria-label="Airline" className={input} value={airline} onChange={(e) => setAirline(e.target.value)} placeholder="Example only: IndiGo" /></label>
              <label className={label}>Flight number<input aria-label="Flight number" className={`${input} flight-data`} value={flightNumber} onChange={(e) => setFlightNumber(e.target.value.toUpperCase())} placeholder="Example only: XX0000" /></label>
              <label className={label}>Flight date (DD/MM/YYYY)<input aria-label="Flight date (DD/MM/YYYY)" aria-invalid={flightDateText !== "" && !flightDate || undefined} inputMode="numeric" autoComplete="off" placeholder="DD/MM/YYYY" className={`${input} flight-data`} value={flightDateText} onChange={(e) => { setFlightDateText(e.target.value); setFlightDate(parseDdMm(e.target.value)); }} /><span className="text-xs font-semibold text-stone-400">{flightDate ? `We read this as ${spelled(flightDate)}.` : flightDateText ? `“${flightDateText}” is not a real calendar date. Use DD/MM/YYYY, day first — for example 15/12/2026.` : "Indian format DD/MM/YYYY: day first, then month. Nothing is pre-filled."}</span></label>
              <label className={label}>What happened?
                <select aria-label="What happened" className={input} value={disruptionType} onChange={(e) => setDisruptionType(e.target.value as typeof disruptionType)}>
                  <option value="delayed">Delayed</option><option value="cancelled">Cancelled</option><option value="denied_boarding">Denied boarding</option>
                </select></label>
              <label className={label}>From (airport code)<input aria-label="Origin airport code" className={`${input} flight-data`} value={origin} onChange={(e) => setOrigin(e.target.value.toUpperCase())} placeholder="Example only: DEL" maxLength={4} /></label>
              <label className={label}>To (airport code)<input aria-label="Destination airport code" className={`${input} flight-data`} value={destination} onChange={(e) => setDestination(e.target.value.toUpperCase())} placeholder="Example only: HYD" maxLength={4} /></label>
              <label className={label}>Delay so far (hours, if known)<input aria-label="Delay hours" type="number" min="0" max="96" step="0.5" className={input} value={delayHours} onChange={(e) => setDelayHours(e.target.value)} placeholder="Example only: 3" /></label>
              <label className={label}>Reason airline gave
                <select aria-label="Reason airline gave" className={input} value={reasonCategory} onChange={(e) => setReasonCategory(e.target.value as typeof reasonCategory)}>
                  <option value="unknown">Not told yet</option><option value="fog_weather">Fog / weather</option>
                  <option value="technical">Technical</option><option value="crew_operations">Crew / operations</option>
                </select></label>
              <label className={label}>Family member name (optional)<input aria-label="Family member name" data-private="true" className={input} value={familyName} onChange={(e) => setFamilyName(e.target.value)} placeholder="Example only: family" /></label>
              <label className={label}>New arrival time airline told you (optional)<input aria-label="Revised arrival time" className={input} value={etaText} onChange={(e) => setEtaText(e.target.value)} placeholder="Example only: 1:05 PM" /></label>
            </div>
            <p className="mt-3 text-xs text-stone-400">Your entries stay on this page; use Check my rights for the full verdict. Do not enter your PNR here — this page never needs it, and family messages never contain it.</p>
            {formError ? <p role="alert" className="mt-3 font-semibold text-red-300">{formError}</p> : null}
            <div className="sticky-action mt-5">
            <button type="button" disabled={run.isPending} onClick={() => {
                if (flightDateText && !flightDate) { setFormError(`“${flightDateText}” is not a real calendar date — fix the flight date first.`); return; }
                if (!airline.trim() || !flightNumber.trim() || !flightDate) { setFormError("Enter your own airline, flight number and flight date first — the grey text is only an example, not your flight."); return; }
                setFormError(""); run.mutate();
              }}
              className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#7d2735] to-[#571824] px-6 py-3.5 text-base font-extrabold text-[#fff7ed] shadow-lg transition hover:brightness-105 disabled:opacity-50">
              {run.isPending ? "Checking…" : "Show my options"}
            </button>
            </div>
            {run.isPending ? <div role="status" aria-label="Checking your options" className="mt-4 grid gap-2"><p className="text-sm font-bold text-stone-200">Checking rebooking, rights and weather…</p><div className="skeleton-dark h-16" aria-hidden /></div> : null}
            {run.error ? <div role="alert" className="premium-error mt-3"><p className="font-semibold text-red-200">Could not check right now — nothing was guessed.</p><button type="button" onClick={() => run.mutate()} className="mt-2 min-h-[48px] rounded-full border border-red-300/60 px-4 font-bold text-white">Retry check</button></div> : null}
          </section>

          <section aria-label="Boarding pass summary" className="tower-card boarding-pass-dark p-5 sm:p-6">
            <p className="text-xs font-extrabold tracking-widest text-stone-400 uppercase">Disruption mode</p>
            <p className="flight-data mt-3 text-3xl font-extrabold text-white">{flightNumber || "Your flight no."}</p>
            <div className="route-visual mt-4" aria-label={`Route ${origin || "origin not entered"} to ${destination || "destination not entered"}`}>
              <span className="route-node"><span className="route-node-dot" aria-hidden /><span className="route-code">{origin || "FROM"}</span><span className="route-city">Depart</span></span>
              <span className="route-airway" aria-hidden><Plane className="route-plane h-4 w-4" aria-hidden /></span>
              <span className="route-node"><span className="route-node-dot" aria-hidden /><span className="route-code">{destination || "TO"}</span><span className="route-city">Arrive</span></span>
            </div>
            <p className="mt-3"><span className="status-chip chip-dark status-chip-live">{disruptionType.replace("_", " ")}</span></p>
            <p className="mt-2 text-sm text-stone-300">{airline || "Your airline"} · <span className="flight-data">{flightDate || "date not entered yet"}</span> · {disruptionType.replace("_", " ")}</p>
            {r ? (
              <div className="mt-5 grid gap-3 text-sm" aria-live="polite">
                <p className="rounded-2xl bg-white/5 p-3 text-stone-200"><strong className="text-white">Flight status:</strong> {r.flight.configured ? r.flight.status : "Live tracking not switched on"} — {r.flight.message}</p>
                {r.weather ? <p className="rounded-2xl bg-white/5 p-3 text-stone-200"><strong className="text-white">{r.weather.city} ({r.weather.airport}) {r.weather.fogRiskLabel} (not an official warning)</strong>{r.weather.visibilityM != null ? <> · <span className="flight-data">{formatVisibility(r.weather.visibilityM).toLowerCase()}</span></> : ""} · {r.weather.condition} · {r.weather.source} · {r.weather.freshness}. Weather is context only — it does not prove why your flight was disrupted.</p>
                : <p className="rounded-2xl bg-white/5 p-3 text-stone-200">Airport weather unavailable for that origin code — nothing guessed. <button type="button" onClick={onWeather} className="font-bold text-amber-300 underline">Open Fog watch</button></p>}
              </div>
            ) : <div className="premium-empty mt-5"><p className="font-bold text-white">No disruption check yet</p><p className="mt-1 text-sm text-stone-300">Fill your flight and tap “Show my options”. Live status appears only if a provider is configured; otherwise FogRescue says so plainly.</p></div>}
          </section>
        </div>

        {r ? (
          <div className="mt-5 grid items-start gap-5 lg:grid-cols-[3fr_2fr]"><div className="grid gap-5">
            <section aria-label="Rebooking options" className="tower-card p-5">
              <h2 className="text-lg font-extrabold text-white">Rebook / manage booking</h2>
              <p className="mt-1 text-sm text-stone-300">{r.rebooking.disclaimer}</p>
              <ul className="mt-4 grid gap-3">
                {r.rebooking.options.map((o) => (
                  <li key={o.url + o.label} className="rounded-2xl border border-stone-700 bg-white/5 p-4">
                    <a href={o.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-extrabold text-amber-300 underline-offset-2 hover:underline">
                      {o.label} <ExternalLink className="h-4 w-4" aria-hidden />
                    </a>
                    <p className="mt-1 text-sm text-stone-300">Seat availability: <strong className="text-white">unknown</strong> · Price: <strong className="text-white">not shown (no sourced price)</strong></p>
                    <p className="mt-1 text-sm text-stone-400">{o.note}</p>
                  </li>
                ))}
              </ul>
            </section>

            <section aria-label="Tell my family my ETA" className="tower-card p-5">
              <h2 className="flex items-center gap-2 text-lg font-extrabold text-white"><MessageCircle className="h-5 w-5 text-emerald-300" aria-hidden /> Tell my family my ETA</h2>
              <p className="mt-1 text-sm text-stone-300">{r.family.etaAvailable ? "ETA included from the time supplied/provider." : "ETA not confirmed yet — the message says so honestly instead of inventing a time."} Preview and edit, then you press send. FogRescue never sends it.</p>
              <textarea aria-label="Family ETA message preview" data-private="true" className={`${input} mt-3`} rows={9} value={message} onChange={(e) => setMessage(e.target.value)} />
              <div className="mt-3 flex flex-wrap gap-2">
                <a aria-label="Share ETA on WhatsApp" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer"
                  className="inline-flex items-center gap-2 min-h-[48px] rounded-2xl bg-emerald-500 px-4 py-2.5 font-extrabold text-white shadow hover:brightness-105">
                  <MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp
                </a>
                <button type="button" onClick={() => void share()} className="inline-flex items-center gap-2 min-h-[48px] rounded-2xl border border-stone-600 px-4 py-2.5 font-bold text-white hover:border-amber-400">
                  <Share2 className="h-4 w-4" aria-hidden /> Share
                </button>
                <button type="button" onClick={async () => { await navigator.clipboard.writeText(message); setCopied(true); }} className="inline-flex items-center gap-2 min-h-[48px] rounded-2xl border border-stone-600 px-4 py-2.5 font-bold text-white hover:border-amber-400">
                  <Copy className="h-4 w-4" aria-hidden /> {copied ? "Copied" : "Copy"}
                </button>
              </div>
            </section>

            </div>
            <section aria-label="Your DGCA rights" className="tower-card p-5 lg:sticky lg:top-24">
              <h2 className="flex items-center gap-2 text-lg font-extrabold text-white"><Scale className="h-5 w-5 text-amber-300" aria-hidden /> Your DGCA rights</h2>
              <p className="mt-2 font-bold text-white">{r.verdict.headline}</p>
              <p className="mt-1 text-sm text-stone-300">{r.verdict.summary}</p>
              <ul className="mt-3 grid gap-2 text-sm">
                {r.verdict.items.slice(0, 6).map((i) => (
                  <li key={i.title} className="rounded-xl bg-white/5 p-3 text-stone-200">
                    <strong className="text-white">{i.title}</strong> <span className={`status-chip ${i.status==="entitled"?"chip-dark-good":i.status==="not_entitled"?"chip-dark-bad":"chip-dark"}`}>{i.status==="entitled"?<BadgeCheck className="h-3.5 w-3.5" aria-hidden />:i.status==="not_entitled"?<X className="h-3.5 w-3.5" aria-hidden />:<AlertTriangle className="h-3.5 w-3.5" aria-hidden />}{i.status.replace("_", " ")}</span>{i.clause ? <span className="clause-badge"><Scale className="h-3.5 w-3.5" aria-hidden />{i.clause}</span> : null}
                    <span className="mt-0.5 block text-stone-300">{i.detail}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 flex gap-2 text-sm text-amber-200"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> Three separate things: what the airline offered, what DGCA may entitle you to, and what seats actually exist. FogRescue never merges them into one promise.</p>
              <button type="button" onClick={onCheck} className="mt-4 font-extrabold text-amber-300 underline-offset-2 hover:underline">Full rights check + claim letter →</button>
            </section>
          </div>
        ) : null}

        <section aria-label="Family watcher" className="tower-card mt-5 p-5 sm:p-6">
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-white"><Users className="h-5 w-5 text-amber-300" aria-hidden /> Fog travel day — family watcher</h2>
          <p className="mt-1 max-w-3xl text-sm text-stone-300">Save this Delhi flight — both ways (from DEL or to DEL; one side must be DEL) — and share one family link. Family sees provider-confirmed status when a provider is configured, otherwise traveller-reported status labelled as such, and a short “what to do now” card — no PNR, no name, no repeated calls. Silent unless a disruption is reported. Log in to save; the link expires in 7 days and you can revoke it.</p>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className={label}>Status right now
              <select aria-label="Watch status" className={input} value={watchStatus} onChange={(e)=>setWatchStatus(e.target.value as typeof watchStatus)}>
                <option value="unknown">Not confirmed yet</option><option value="on_time">On time</option><option value="delayed">Delayed</option><option value="cancelled">Cancelled</option>
              </select></label>
            <button type="button" disabled={saveWatch.isPending} onClick={()=>{
                if (!airline.trim() || !flightNumber.trim() || !flightDate) { setFormError("Enter airline, flight number and date above first, then save for family."); return; }
                if (!/^[A-Z]{3}$/.test(origin) || !/^[A-Z]{3}$/.test(destination) || (origin!=="DEL" && destination!=="DEL")) { setFormError("Family watcher is for Delhi flights: enter both airport codes and one side must be DEL (from Delhi or to Delhi)."); return; }
                setFormError(""); saveWatch.mutate();
              }} className="inline-flex min-h-[48px] items-center gap-2 rounded-2xl bg-[#6d1f2c] px-5 py-3 font-extrabold text-[#fff7ed] disabled:opacity-50">
              <HeartHandshake className="h-4 w-4" aria-hidden /> {saveWatch.isPending ? "Saving…" : "Save flight + get family link"}
            </button>
          </div>
          {saveWatch.error ? <p role="alert" className="mt-3 font-semibold text-red-300">Could not save — log in first and check the Delhi route (one side DEL), then try again. Nothing was shared.</p> : null}
          {shareLink ? (
            <div className="mt-4 rounded-2xl bg-white/5 p-4" aria-live="polite">
              <p className="text-sm font-bold text-white">Family link (no PNR inside — anyone with this link can see flight status only):</p>
              <a href={shareLink} target="_blank" rel="noreferrer" className="flight-data mt-1 block break-all text-sm font-bold text-amber-200 underline">{shareLink}</a>
              <p className="mt-1 text-xs font-semibold text-stone-300" role="status">{shareVerified===true?"Verified just now: this link opens the family page.":shareVerified===false?"Warning: we could not verify this link opens — do not share it yet, tap Save again for a fresh link.":"Checking that this link opens…"}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <a aria-label="Send family link on WhatsApp" href={`https://wa.me/?text=${encodeURIComponent(`FogRescue flight update link (no PNR, expires in 7 days): ${shareLink}`)}`} target="_blank" rel="noreferrer" className="inline-flex min-h-[48px] items-center gap-2 rounded-2xl bg-emerald-500 px-4 py-2.5 font-extrabold text-white"><MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp family</a>
                <button type="button" onClick={async()=>{await navigator.clipboard.writeText(shareLink); setCopied(true);}} className="inline-flex min-h-[48px] items-center gap-2 rounded-2xl border border-stone-600 px-4 py-2.5 font-bold text-white"><Copy className="h-4 w-4" aria-hidden /> {copied ? "Copied" : "Copy link"}</button>
              </div>
            </div>
          ) : null}
          {watches.data?.watches.length ? (
            <ul className="mt-4 grid gap-2">
              {watches.data.watches.map((w)=>(
                <li key={w.id} className="flex flex-wrap items-center gap-2 rounded-2xl bg-white/5 p-3 text-sm text-stone-200">
                  <span className="flight-data font-bold text-white">{w.flightNumber}</span> {w.origin}→{w.destination || "?"} · {w.flightDate} · {w.status.replace("_"," ")}{w.revoked ? " · link revoked" : ""}
                  {!w.revoked ? <>
                    <button type="button" onClick={()=>updateWatch.mutate({id:w.id,status:"delayed"})} className="tap rounded-full border border-stone-600 px-3.5 py-1.5 font-bold text-white">Mark delayed</button>
                    <button type="button" onClick={()=>updateWatch.mutate({id:w.id,status:"cancelled"})} className="tap rounded-full border border-stone-600 px-3.5 py-1.5 font-bold text-white">Mark cancelled</button>
                    <HoldToDelete label="Hold to revoke link" pendingLabel="Revoking…" durationMs={1000} tone="dark" disabled={updateWatch.isPending} onConfirm={()=>updateWatch.mutate({id:w.id,revoke:true})} className="tap rounded-full border border-red-400/60 px-3.5 py-1.5 font-bold text-red-200" />
                    <HoldToDelete label="Hold to remove" pendingLabel="Removing…" durationMs={1000} tone="dark" disabled={updateWatch.isPending} onConfirm={()=>updateWatch.mutate({id:w.id,remove:true})} className="tap rounded-full border border-red-400/60 px-3.5 py-1.5 font-bold text-red-200" />
                  </> : null}
                </li>))}
            </ul>
          ) : <p className="empty-state-dark mt-4 text-sm">{account.isPending ? "Checking your account…" : account.data?.user ? "No saved family watches yet for your account." : "Log in to save a family watch."} Save this flight above to get one family link.</p>}
        </section>
      </section>
    </main>
  );
}

export function FamilyPage() {
  const token = (() => { const m = /[#&]t=([A-Za-z0-9._~-]+)/.exec(location.hash); return m ? decodeURIComponent(m[1]!) : ""; })();
  const [pastedLink, setPastedLink] = useState("");
  const [linkError, setLinkError] = useState("");
  const recover = () => {
    const m = /[#&]t=([A-Za-z0-9._~-]{20,})/.exec(pastedLink.trim());
    if (!m) { setLinkError("That does not contain a complete family key. Ask the traveller to copy the full link again — do not type a PNR here."); return; }
    location.hash = `t=${m[1]}`;
    location.reload();
  };
  const recovery = (
    <section aria-label="Recover your family link" className="tower-card mt-6 p-5 sm:p-6">
      <h1 className="font-display text-3xl font-semibold text-white">This family link needs its private key</h1>
      <p className="mt-3 text-stone-300">No login and no PNR are needed. The private key is the part after <span className="flight-data">#t=</span> in the traveller's full link. Links expire after 7 days and the traveller can revoke them.</p>
      <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm text-stone-300">
        <li>Ask the traveller to send the complete family link again.</li>
        <li>If you already have it, paste the complete link below.</li>
        <li>If it still fails, it may have expired or been revoked — ask the traveller to create a new one.</li>
      </ol>
      <label className="mt-5 grid gap-1.5 text-sm font-bold text-stone-200">Paste the complete family link
        <input aria-label="Complete family link" data-private="true" className={input} value={pastedLink} onChange={(e) => setPastedLink(e.target.value)} placeholder="Paste the full link sent by the traveller" autoComplete="off" />
      </label>
      {linkError ? <p role="alert" className="mt-2 font-semibold text-red-200">{linkError}</p> : null}
      <button type="button" onClick={recover} className="mt-4 inline-flex min-h-[48px] items-center rounded-2xl bg-[#6d1f2c] px-5 py-3 font-extrabold text-[#fff7ed]">Open family watch</button>
      <p className="mt-4 text-xs text-stone-400">Independent guidance, not an airline or government page. Weather is context only and never proves the cause of a disruption.</p>
    </section>
  );
  const q = useQuery({ queryKey: ["familyWatch", token], queryFn: () => api.getFamilyWatch({ shareToken: token }), enabled: token.length >= 20, refetchInterval: 60000 });
  const r = q.data;
  return (
    <main className="tower-bg min-h-screen"><section className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
      <p className="eyebrow eyebrow-light rounded-full border border-amber-400/40 bg-amber-400/10 px-3.5 py-2"><Users className="h-4 w-4" aria-hidden /> Family flight watch</p>
      {!token ? recovery
      : q.isPending ? <div className="mt-6 grid gap-3" role="status" aria-label="Loading the latest reported status"><p className="text-stone-300">Loading the latest reported status…</p><div className="skeleton-dark h-28" aria-hidden /><div className="skeleton-dark h-20" aria-hidden /></div>
      : q.isError ? <><p role="alert" className="mt-6 font-semibold text-red-200">We could not check this link right now (network/server error) — it may still be valid. <button type="button" onClick={()=>void q.refetch()} className="underline">Retry</button></p>{recovery}</>
      : !r?.found || !r.watch || !r.whatToDo ? <><p role="alert" className="mt-6 font-semibold text-red-200">{r?.liveStatusNote ?? "Link not found, expired or revoked."}</p>{recovery}</>
      : (<>
        <h1 className="font-display mt-4 text-4xl font-semibold text-white">Are we stranded? <span className="text-amber-300">{r.whatToDo.headline}</span></h1>
        <section aria-label="Flight status" className="tower-card boarding-pass-dark mt-6 p-5 sm:p-6">
          <p className="flight-data text-3xl font-extrabold text-white">{r.watch.flightNumber}</p>
          <div className="route-visual mt-4" aria-label={`Route ${r.watch.origin} to ${r.watch.destination || "destination not entered"}`}>
            <span className="route-node"><span className="route-node-dot" aria-hidden /><span className="route-code">{r.watch.origin}</span><span className="route-city">Depart</span></span>
            <span className="route-airway" aria-hidden><Plane className="route-plane h-4 w-4" aria-hidden /></span>
            <span className="route-node"><span className="route-node-dot" aria-hidden /><span className="route-code">{r.watch.destination || "?"}</span><span className="route-city">Arrive</span></span>
          </div>
          <p className="mt-3 text-lg font-bold text-white">{r.watch.airline} · <span className="flight-data">{r.watch.flightDate}{r.watch.departureTime ? ` ${r.watch.departureTime}` : ""}</span></p>
          <p className="mt-3 flex flex-wrap items-center gap-2 text-stone-200"><strong className="text-white">Status:</strong> <span className={`status-chip status-chip-live ${r.watch.status==="cancelled"?"chip-dark-bad":r.watch.status==="delayed"?"chip-dark":r.watch.status==="on_time"?"chip-dark-good":"chip-dark-neutral"}`}>{r.watch.statusLabel}</span><span>{r.watch.delayHours != null ? `delay ${r.watch.delayHours}h · ` : ""}{r.watch.etaText ? `new arrival told: ${r.watch.etaText}` : "new arrival not confirmed yet"}</span></p>
          <p className="mt-1 text-sm text-stone-400">Last updated {new Date(r.watch.updatedAt).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})} IST · traveller-reported: {r.watch.reportedStatus.replace("_"," ")} · provider: {r.provider ? r.provider.statusLabel : "Not confirmed"}{r.provider ? ` · fetched ${new Date(r.provider.fetchedAt).toLocaleString("en-IN",{timeZone:"Asia/Kolkata"})} IST (${r.provider.freshness})` : ""} · link expires {new Date(r.watch.expiresAt).toLocaleDateString("en-IN",{timeZone:"Asia/Kolkata"})}</p>
          {r.provider ? <p className="mt-2 text-sm text-stone-300">{r.provider.message}</p> : null}
          {r.weather ? <p className="mt-3 rounded-2xl bg-white/5 p-3 text-sm text-stone-200"><strong className="text-white">{r.weather.city} ({r.weather.airport})</strong> {r.weather.fogRiskLabel} (not an official warning){r.weather.visibilityM!=null?<> · <span className="flight-data">{formatVisibility(r.weather.visibilityM).toLowerCase()}</span></>:""} · {r.weather.condition} · {r.weather.source} · {r.weather.freshness}. Weather is context only. {FRESHNESS_DEFINITION}</p> : null}
          <p className="mt-3 text-xs text-stone-400">{r.liveStatusNote} No PNR or personal details are on this page.</p>
        </section>
        <section aria-label="What to do now" className="tower-card mt-5 p-5 sm:p-6">
          <h2 className="text-lg font-extrabold text-white">What to do now</h2>
          <ol className="timeline mt-4">{r.whatToDo.steps.map((st,idx)=>(
            <li key={st.kind} className="timeline-item"><span className="timeline-node timeline-node-dark" aria-hidden>{idx+1}</span><div className="rounded-2xl bg-white/5 p-4"><p className="flex flex-wrap items-center gap-2 font-extrabold text-white">{st.title} <span className="status-chip chip-dark">{st.state.replace("_"," ")}</span></p><p className="mt-1 text-sm text-stone-300">{st.detail}</p></div></li>))}
          </ol>
          <div className="mt-4 rounded-2xl bg-white/5 p-4">
            <p className="font-extrabold text-white">DGCA guidance ({r.whatToDo.dgca.certainty})</p>
            <p className="mt-1 text-sm text-stone-300">{r.whatToDo.dgca.headline}</p>
            {r.whatToDo.dgca.items.length ? <ul className="mt-2 grid gap-2">{r.whatToDo.dgca.items.map((it)=>(<li key={it.title} className="text-sm text-stone-300"><strong className="text-white">{it.title}</strong> ({it.clause}; {it.status.replace("_"," ")}) — {it.detail}</li>))}</ul> : null}
            {r.whatToDo.dgca.missingFacts.length ? <><p className="mt-3 font-bold text-amber-200">Still needed before anyone can promise:</p><ul className="mt-1 list-disc pl-5 text-sm text-stone-300">{r.whatToDo.dgca.missingFacts.map((m)=>(<li key={m}>{m}</li>))}</ul></> : null}
            <p className="mt-2 text-xs text-stone-400">{r.whatToDo.dgca.disclaimer}</p>
          </div>
          <p className="mt-3 text-sm text-stone-400">This page refreshes every minute. FogRescue stays silent otherwise — no need to call every 10 minutes; check here first.</p>
        </section>
      </>)}
    </section></main>
  );
}
