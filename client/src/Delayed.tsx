import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { AlertTriangle, CloudFog, Copy, ExternalLink, MessageCircle, Plane, Scale, Share2 } from "lucide-react";
import { api, type ApiResponse } from "./api";

type Result = ApiResponse<typeof api, "winterDisruption">;
const input = "min-h-[44px] w-full rounded-xl border border-slate-600 bg-[#0d1b2e] px-3.5 py-3 text-base text-white placeholder:text-slate-400 outline-none focus:border-amber-400 focus:ring-2 focus:ring-amber-400/30";
const label = "grid gap-1.5 text-sm font-bold text-slate-200";

export function DelayedPage({ onCheck, onWeather }: { onCheck: () => void; onWeather: () => void }) {
  const [airline, setAirline] = useState("");
  const [flightNumber, setFlightNumber] = useState("");
  const [flightDate, setFlightDate] = useState("");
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
  const run = useMutation({
    mutationFn: () => api.winterDisruption({
      airline, flightNumber, origin, destination, flightDate, departureTime: "",
      disruptionType, reasonCategory, reasonText: "", noticeTiming: "unknown",
      blockTimeHours: null, delayHours: delayHours === "" ? null : Number(delayHours),
      checkedIn: null, contactProvided: null, bookingChannel: "unknown",
      paymentMethod: "unknown", fareInr: null, downgraded: null, ticketCostInr: null,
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
      <section className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
        <p className="inline-flex items-center gap-2 rounded-full border border-amber-400/40 bg-amber-400/10 px-3 py-1.5 text-xs font-extrabold tracking-widest text-amber-300 uppercase">
          <CloudFog className="h-4 w-4" aria-hidden /> Winter Disruption Assistant
        </p>
        <h1 className="font-display mt-4 max-w-3xl text-4xl leading-[1.05] font-semibold text-white sm:text-5xl">
          My flight is delayed — <span className="text-amber-300">show my options.</span>
        </h1>
        <p className="mt-3 max-w-2xl text-lg text-slate-300">
          Rebooking channels, your DGCA rights, airport fog conditions, and a family ETA message you send yourself.
          No fake seats, no fake prices, no invented flight status.
        </p>

        <div className="mt-8 grid gap-5 lg:grid-cols-[3fr_2fr]">
          <section aria-label="Your flight" className="tower-card p-5 sm:p-6">
            <h2 className="flex items-center gap-2 text-lg font-extrabold text-white"><Plane className="h-5 w-5 text-amber-300" aria-hidden /> Your flight</h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className={label}>Airline<input aria-label="Airline" className={input} value={airline} onChange={(e) => setAirline(e.target.value)} placeholder="Example: IndiGo" /></label>
              <label className={label}>Flight number<input aria-label="Flight number" className={`${input} flight-data`} value={flightNumber} onChange={(e) => setFlightNumber(e.target.value.toUpperCase())} placeholder="Example: 6E2134" /></label>
              <label className={label}>Date<input aria-label="Flight date" type="date" className={`${input} flight-data`} value={flightDate} onChange={(e) => setFlightDate(e.target.value)} /><span className="text-xs font-semibold text-slate-400">Pick your flight date — nothing is pre-filled for you.</span></label>
              <label className={label}>What happened?
                <select aria-label="What happened" className={input} value={disruptionType} onChange={(e) => setDisruptionType(e.target.value as typeof disruptionType)}>
                  <option value="delayed">Delayed</option><option value="cancelled">Cancelled</option><option value="denied_boarding">Denied boarding</option>
                </select></label>
              <label className={label}>From (airport code)<input aria-label="Origin airport code" className={`${input} flight-data`} value={origin} onChange={(e) => setOrigin(e.target.value.toUpperCase())} placeholder="Example: DEL" maxLength={4} /></label>
              <label className={label}>To (airport code)<input aria-label="Destination airport code" className={`${input} flight-data`} value={destination} onChange={(e) => setDestination(e.target.value.toUpperCase())} placeholder="Example: HYD" maxLength={4} /></label>
              <label className={label}>Delay so far (hours, if known)<input aria-label="Delay hours" type="number" min="0" max="96" step="0.5" className={input} value={delayHours} onChange={(e) => setDelayHours(e.target.value)} placeholder="Example: 3" /></label>
              <label className={label}>Reason airline gave
                <select aria-label="Reason airline gave" className={input} value={reasonCategory} onChange={(e) => setReasonCategory(e.target.value as typeof reasonCategory)}>
                  <option value="unknown">Not told yet</option><option value="fog_weather">Fog / weather</option>
                  <option value="technical">Technical</option><option value="crew_operations">Crew / operations</option>
                </select></label>
              <label className={label}>Family member name (optional)<input aria-label="Family member name" className={input} value={familyName} onChange={(e) => setFamilyName(e.target.value)} placeholder="Example: Maa" /></label>
              <label className={label}>New arrival time airline told you (optional)<input aria-label="Revised arrival time" className={input} value={etaText} onChange={(e) => setEtaText(e.target.value)} placeholder="Example: 1:05 PM today" /></label>
            </div>
            <p className="mt-3 text-xs text-slate-400">Do not enter your PNR here — this page never needs it, and family messages never contain it.</p>
            {formError ? <p role="alert" className="mt-3 font-semibold text-red-300">{formError}</p> : null}
            <div className="sticky-action mt-5">
            <button type="button" disabled={run.isPending} onClick={() => {
                if (!airline.trim() || !flightNumber.trim() || !flightDate) { setFormError("Enter your own airline, flight number and flight date first — the grey text is only an example, not your flight."); return; }
                setFormError(""); run.mutate();
              }}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-2xl bg-gradient-to-b from-[#ffb52e] to-[#f2a81d] px-6 py-3.5 text-base font-extrabold text-[#1a1205] shadow-lg transition hover:brightness-105 disabled:opacity-50">
              {run.isPending ? "Checking…" : "Show my options"}
            </button>
            </div>
            {run.error ? <p role="alert" className="mt-3 font-semibold text-red-300">Could not check right now. Please try again — nothing was guessed.</p> : null}
          </section>

          <section aria-label="Boarding pass summary" className="tower-card boarding-pass-dark p-5 sm:p-6">
            <p className="text-xs font-extrabold tracking-widest text-slate-400 uppercase">Disruption mode</p>
            <p className="flight-data mt-3 text-3xl font-extrabold text-white">{flightNumber || "Your flight no."}</p>
            <p className="mt-2 flex items-center gap-3 text-2xl font-extrabold text-white">
              <span className="flight-data">{origin || "FROM"}</span><span className="route-line" aria-hidden /><Plane className="h-5 w-5 text-amber-300" aria-hidden /><span className="flight-data">{destination || "TO"}</span>
            </p>
            <p className="mt-2 text-sm text-slate-300">{airline || "Your airline"} · <span className="flight-data">{flightDate || "date not entered yet"}</span> · {disruptionType.replace("_", " ")}</p>
            {r ? (
              <div className="mt-5 grid gap-3 text-sm" aria-live="polite">
                <p className="rounded-2xl bg-white/5 p-3 text-slate-200"><strong className="text-white">Flight status:</strong> {r.flight.configured ? r.flight.status : "Live tracking not switched on"} — {r.flight.message}</p>
                {r.weather ? <p className="rounded-2xl bg-white/5 p-3 text-slate-200"><strong className="text-white">{r.weather.city} ({r.weather.airport}) {r.weather.fogRiskLabel} (not an official warning)</strong>{r.weather.visibilityM != null ? <> · <span className="flight-data">visibility {r.weather.visibilityM} m</span></> : ""} · {r.weather.condition} · {r.weather.source} · {r.weather.freshness}. Weather is context only — it does not prove why your flight was disrupted.</p>
                : <p className="rounded-2xl bg-white/5 p-3 text-slate-200">Airport weather unavailable for that origin code — nothing guessed. <button type="button" onClick={onWeather} className="font-bold text-amber-300 underline">Open Fog watch</button></p>}
              </div>
            ) : <p className="mt-5 text-sm text-slate-400">Fill your flight and tap “Show my options”. Live status appears only if a provider is configured; otherwise FogRescue says so plainly.</p>}
          </section>
        </div>

        {r ? (
          <div className="mt-5 grid items-start gap-5 lg:grid-cols-[3fr_2fr]"><div className="grid gap-5">
            <section aria-label="Rebooking options" className="tower-card p-5">
              <h2 className="text-lg font-extrabold text-white">Rebook / manage booking</h2>
              <p className="mt-1 text-sm text-slate-300">{r.rebooking.disclaimer}</p>
              <ul className="mt-4 grid gap-3">
                {r.rebooking.options.map((o) => (
                  <li key={o.url + o.label} className="rounded-2xl border border-slate-700 bg-white/5 p-4">
                    <a href={o.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-extrabold text-amber-300 underline-offset-2 hover:underline">
                      {o.label} <ExternalLink className="h-4 w-4" aria-hidden />
                    </a>
                    <p className="mt-1 text-sm text-slate-300">Seat availability: <strong className="text-white">unknown</strong> · Price: <strong className="text-white">not shown (no sourced price)</strong></p>
                    <p className="mt-1 text-sm text-slate-400">{o.note}</p>
                  </li>
                ))}
              </ul>
            </section>

            <section aria-label="Tell my family my ETA" className="tower-card p-5">
              <h2 className="flex items-center gap-2 text-lg font-extrabold text-white"><MessageCircle className="h-5 w-5 text-emerald-300" aria-hidden /> Tell my family my ETA</h2>
              <p className="mt-1 text-sm text-slate-300">{r.family.etaAvailable ? "ETA included from the time supplied/provider." : "ETA not confirmed yet — the message says so honestly instead of inventing a time."} Preview and edit, then you press send. FogRescue never sends it.</p>
              <textarea aria-label="Family ETA message preview" className={`${input} mt-3`} rows={9} value={message} onChange={(e) => setMessage(e.target.value)} />
              <div className="mt-3 flex flex-wrap gap-2">
                <a aria-label="Share ETA on WhatsApp" href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer"
                  className="inline-flex items-center gap-2 min-h-[44px] rounded-2xl bg-emerald-500 px-4 py-2.5 font-extrabold text-white shadow hover:brightness-105">
                  <MessageCircle className="h-4 w-4" aria-hidden /> WhatsApp
                </a>
                <button type="button" onClick={() => void share()} className="inline-flex items-center gap-2 min-h-[44px] rounded-2xl border border-slate-600 px-4 py-2.5 font-bold text-white hover:border-amber-400">
                  <Share2 className="h-4 w-4" aria-hidden /> Share
                </button>
                <button type="button" onClick={async () => { await navigator.clipboard.writeText(message); setCopied(true); }} className="inline-flex items-center gap-2 min-h-[44px] rounded-2xl border border-slate-600 px-4 py-2.5 font-bold text-white hover:border-amber-400">
                  <Copy className="h-4 w-4" aria-hidden /> {copied ? "Copied" : "Copy"}
                </button>
              </div>
            </section>

            </div>
            <section aria-label="Your DGCA rights" className="tower-card p-5 lg:sticky lg:top-24">
              <h2 className="flex items-center gap-2 text-lg font-extrabold text-white"><Scale className="h-5 w-5 text-amber-300" aria-hidden /> Your DGCA rights</h2>
              <p className="mt-2 font-bold text-white">{r.verdict.headline}</p>
              <p className="mt-1 text-sm text-slate-300">{r.verdict.summary}</p>
              <ul className="mt-3 grid gap-2 text-sm">
                {r.verdict.items.slice(0, 6).map((i) => (
                  <li key={i.title} className="rounded-xl bg-white/5 p-3 text-slate-200">
                    <strong className="text-white">{i.title}</strong> <span className="text-slate-400">({i.status.replace("_", " ")}{i.clause ? ` · ${i.clause}` : ""})</span>
                    <span className="mt-0.5 block text-slate-300">{i.detail}</span>
                  </li>
                ))}
              </ul>
              <p className="mt-3 flex gap-2 text-sm text-amber-200"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden /> Three separate things: what the airline offered, what DGCA may entitle you to, and what seats actually exist. FogRescue never merges them into one promise.</p>
              <button type="button" onClick={onCheck} className="mt-4 font-extrabold text-amber-300 underline-offset-2 hover:underline">Full rights check + claim letter →</button>
            </section>
          </div>
        ) : null}
      </section>
    </main>
  );
}
