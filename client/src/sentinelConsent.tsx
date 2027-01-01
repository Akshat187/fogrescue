import { useEffect, useRef, useState } from "react";

// P0-5 consent gate (1 Jan 2027). The server injects only public
// origin/site-id meta config — never the external sentinel.js script
// tag, because a script tag is fetched before any consent choice.
// This component is the only loader: explicit Accept loads the SDK
// once; undecided, Reject and revoke load nothing and send nothing.
// The stored choice reuses the SDK's own per-site key/values
// (ws_sentinel_consent_<siteId> = granted|declined) so a choice made
// under the old SDK banner is honoured, and the SDK still sees the
// grant when it starts. Version audit (1 Jan 2027): the verified
// served SDK is v1.4.5 (SentinelTrace main 25c9f55 deployed live;
// /sentinel.js reported v1.4.5), so the cache-bust below pins v=1.4.5.
// SentinelTrace source main later moved to v1.4.6, but that build was
// not verified deployed when this gate was reviewed — re-verify the
// served version and update this pin/audit before deploying against a
// newer SDK. Payload audit (served SDK v1.4.5): tab, session/page-visit,
// previous-visit, visitor, journey and site IDs; hostname/origin, page
// and referrer paths (no query/hash), visibility and timing/duration;
// mouse/scroll/click positions, click category and trusted flags;
// keyboard timing/hold/interval; input metadata (type, paste,
// trusted/programmatic flags and length change); browser/device signals
// (user agent, platform, language, screen/viewport, touch, hardware
// concurrency, timezone offset, webdriver). Never typed characters or
// field values, passwords, form text, PNR, name, email, phone, evidence
// text or case details. declineConsent clears pending events/IDs and
// blocks later sends, but cannot recall a request already in flight.
type Choice = "granted" | "declined" | null;

declare global {
  interface Window {
    Sentinel?: {
      grantConsent?: () => void;
      declineConsent?: () => void;
    };
  }
}

function readConfig(): { origin: string; siteId: string } | null {
  const origin = document
    .querySelector('meta[name="fogrescue-sentinel-origin"]')
    ?.getAttribute("content");
  const siteId = document
    .querySelector('meta[name="fogrescue-sentinel-site-id"]')
    ?.getAttribute("content");
  if (!origin || !siteId) return null;
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:" || url.origin !== origin) return null;
  } catch {
    return null;
  }
  return { origin, siteId };
}

function readChoice(key: string): Choice {
  try {
    const value = localStorage.getItem(key);
    return value === "granted" || value === "declined" ? value : null;
  } catch {
    return null;
  }
}

export function SentinelConsent() {
  const [config] = useState(readConfig);
  const key = config ? `ws_sentinel_consent_${config.siteId}` : "";
  const [choice, setChoice] = useState<Choice>(() =>
    config ? readChoice(key) : null,
  );
  const [panelOpen, setPanelOpen] = useState(false);
  const loadStarted = useRef(false);

  const loadSdk = () => {
    if (!config || loadStarted.current) return;
    if (document.querySelector('script[data-fogrescue-sentinel="true"]')) {
      loadStarted.current = true;
      return;
    }
    loadStarted.current = true;
    const script = document.createElement("script");
    script.src = `${config.origin}/sentinel.js?v=1.4.5`;
    script.async = true;
    script.dataset.fogrescueSentinel = "true";
    script.dataset.siteId = config.siteId;
    script.dataset.task = "general";
    script.dataset.requireConsent = "true";
    // FogRescue owns the banner now; the SDK must not show a second one.
    script.dataset.consentBanner = "false";
    script.onload = () => {
      // Revoked while the script was in flight: stop collection at once.
      if (readChoice(key) !== "granted") window.Sentinel?.declineConsent?.();
    };
    document.body.appendChild(script);
  };

  useEffect(() => {
    if (choice === "granted") loadSdk();
    // loadSdk is stable for a given config; run on choice changes only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choice]);

  if (!config) return null;

  const accept = () => {
    try {
      localStorage.setItem(key, "granted");
    } catch {
      // Storage unavailable: honour the choice for this page only.
    }
    setChoice("granted");
    setPanelOpen(false);
    // Already loaded earlier this page (revoke then re-accept): the SDK
    // cannot be re-fetched, so re-grant through its own API instead.
    if (window.Sentinel?.grantConsent) window.Sentinel.grantConsent();
    else loadSdk();
  };

  const reject = () => {
    try {
      localStorage.setItem(key, "declined");
    } catch {
      // Storage unavailable: honour the choice for this page only.
    }
    setChoice("declined");
    setPanelOpen(false);
    // Stop an already-loaded SDK: declineConsent clears pending events
    // and tab/session/visitor/journey identifiers and blocks later
    // sends. It cannot cancel a telemetry request already in flight;
    // the banner and privacy page disclose that such a request may
    // still arrive.
    window.Sentinel?.declineConsent?.();
    document
      .querySelector('script[data-fogrescue-sentinel="true"]')
      ?.remove();
  };

  const showBanner = choice === null || panelOpen;

  return (
    <>
      {choice !== null && !panelOpen ? (
        <button
          type="button"
          onClick={() => setPanelOpen(true)}
          className="fixed bottom-24 left-4 z-[60] rounded-full border border-[#c99a3c] bg-[#fff8ee] px-3 py-2 text-xs font-semibold text-[#2b2118] shadow sm:bottom-4"
        >
          Bot-detection telemetry: {choice === "granted" ? "On" : "Off"} ·
          Change
        </button>
      ) : null}
      {showBanner ? (
        <div
          role="dialog"
          aria-label="Optional bot-detection telemetry consent"
          className="fixed right-4 bottom-24 left-4 z-[60] mx-auto max-w-[560px] rounded-2xl border border-[#c99a3c] bg-[#fff8ee] p-4 text-sm leading-relaxed text-[#2b2118] shadow-xl sm:bottom-4"
        >
          <p className="font-bold">Optional bot detection</p>
          <p className="mt-1">
            FogRescue will not load SentinelTrace or send any telemetry
            unless you accept. If you accept, SentinelTrace sends tab,
            session/page-visit, previous-visit, visitor, journey and site
            IDs; this site&apos;s hostname/origin, page and referrer paths
            (without query or hash), tab visibility and timing/duration;
            mouse, scroll and click positions, click category and whether
            events were trusted; keyboard timing; and input metadata such
            as input type, paste/trusted/programmatic flags and length
            changes. It also sends browser/device signals such as user
            agent, platform, language, screen/viewport size, touch,
            hardware concurrency, timezone offset and webdriver status.
            Field values are not sent: never what you type, and never
            passwords. It never receives your PNR, name, email, phone,
            evidence text or case details. Turning telemetry off clears
            pending events and identifiers and stops later collection,
            but a request already in flight may still arrive. Rejecting
            does not affect FogRescue.{" "}
            <a href="/privacy" className="font-semibold underline">
              Privacy policy
            </a>
          </p>
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <button
              type="button"
              onClick={reject}
              className="rounded-full border border-[#6d1f2c] px-4 py-2 font-semibold text-[#6d1f2c]"
            >
              {choice === "granted" ? "Turn off telemetry" : "Reject telemetry"}
            </button>
            <button
              type="button"
              onClick={accept}
              className="rounded-full bg-[#6d1f2c] px-4 py-2 font-semibold text-white"
            >
              Accept telemetry
            </button>
          </div>
        </div>
      ) : null}
    </>
  );
}
