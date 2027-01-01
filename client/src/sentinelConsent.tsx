import { useEffect, useRef, useState } from "react";

// P0-5 consent gate (1 Jan 2027). The server injects only public
// origin/site-id meta config — never the external sentinel.js script
// tag, because a script tag is fetched before any consent choice.
// This component is the only loader: explicit Accept loads the SDK
// once; undecided, Reject and revoke load nothing and send nothing.
// The stored choice reuses the SDK's own per-site key/values
// (ws_sentinel_consent_<siteId> = granted|declined) so a choice made
// under the old SDK banner is honoured, and the SDK still sees the
// grant when it starts. Version audit (1 Jan 2027, re-verified during
// PR #39 review): the live served SDK is v1.4.6 — fetched
// /sentinel.js (50,610 bytes, sha256
// 49eef020c5b8f9d1514b0e24c46ccade9a15b10b18ccb4434073af3d30eacb18),
// byte-identical to apps/web/public/sentinel.js at SentinelTrace main
// 8257265. It is NOT the earlier 25c9f55 build (v1.4.5, sha256
// c30a644cfffc505f1c64e333613a0374470222c05edfc8c7854ccbcc00a11db3):
// the SDK was redeployed the same day. SRI IS pinned: the server
// emits integrity meta only for the exact production origin (verified
// sha256 base64 Se7wIMW4+dFRSw4kxGzK3poVsQsYzLRDQHOvPTDqyxg=; live
// CORS exact-origin allowlist includes the FogRescue production origin, allowing crossOrigin="anonymous")
// or an injected test-fixture hash for a non-production origin. No
// valid integrity meta = this loader fails closed and loads nothing,
// so a future SDK deploy cannot silently change collected code: it
// stops telemetry until version+length+hash are re-verified and the
// pin updated. The v=1.4.6 query is only a cache-buster; the SRI SHA-256 integrity attribute is the content pin.
// Payload audit (served SDK v1.4.6): tab, session/page-visit,
// previous-visit, pending-previous-visit, visitor, journey and site IDs; hostname/origin, page
// and referrer paths (no query/hash), visibility and timing/duration;
// mouse/scroll/click positions, click category and trusted flags;
// keyboard timing/hold/interval; input metadata (type, paste,
// trusted/programmatic flags and length change) for ordinary fields
// only — password and data-private="true" fields (PNR/name/email/
// phone/evidence) are excluded from keyboard/input/paste metadata
// too, while general mouse/scroll/click position/category may still
// be sent; field values are never sent for any field; browser/device signals
// (user agent, platform, language, screen/viewport, touch, hardware
// concurrency, timezone offset, webdriver, pointer type and device
// pixel ratio); the receiving server also sees the request IP address,
// as with any web request. On pagehide the SDK may queue a final
// sendBeacon payload. Never typed characters or field values,
// passwords, form text, PNR, name, email, phone, evidence text or case
// details. declineConsent clears pending events, removes the stored
// visitor/tab/journey/previous-visit/pending-previous-visit IDs and
// blocks later sends, but the current page-visit/session, journey,
// previous-visit and pending-previous-visit IDs stay in memory
// (re-accepting on the same page may reuse/send them again, with new
// visitor/tab IDs), and it
// cannot recall a request already in flight or a beacon already
// queued.
type Choice = "granted" | "declined" | null;

declare global {
  interface Window {
    Sentinel?: {
      grantConsent?: () => void;
      declineConsent?: () => void;
    };
  }
}

function readConfig(): { origin: string; siteId: string; integrity: string } | null {
  const origin = document
    .querySelector('meta[name="fogrescue-sentinel-origin"]')
    ?.getAttribute("content");
  const siteId = document
    .querySelector('meta[name="fogrescue-sentinel-site-id"]')
    ?.getAttribute("content");
  const integrity = document
    .querySelector('meta[name="fogrescue-sentinel-integrity"]')
    ?.getAttribute("content");
  if (!origin || !siteId || !integrity || !/^sha256-[A-Za-z0-9+/]{43}=$/.test(integrity)) return null;
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:" || url.origin !== origin) return null;
  } catch {
    return null;
  }
  return { origin, siteId, integrity };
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
  const sdkLoaded = useRef(false);
  const loadAttempt = useRef(0);
  // In-memory choice is authoritative for this page: when storage is
  // unavailable the stored value cannot be read back, and the SDK's
  // own storage check would see no grant — so onload re-grants or
  // declines from this ref, never from storage alone.
  const choiceRef = useRef<Choice>(choice);

  const loadSdk = () => {
    if (!config || loadStarted.current) return;
    if (document.querySelector('script[data-fogrescue-sentinel="true"]')) {
      loadStarted.current = true;
      return;
    }
    loadStarted.current = true;
    const script = document.createElement("script");
    // Retry after reject-during-load gets a distinct URL: the browser
    // may otherwise coalesce it with the still-pending first fetch
    // and never issue a second request.
    script.src = `${config.origin}/sentinel.js?v=1.4.6${loadAttempt.current ? `&retry=${loadAttempt.current}` : ""}`;
    script.async = true;
    script.integrity = config.integrity;
    script.crossOrigin = "anonymous";
    script.dataset.fogrescueSentinel = "true";
    script.dataset.siteId = config.siteId;
    script.dataset.task = "general";
    script.dataset.requireConsent = "true";
    // FogRescue owns the banner now; the SDK must not show a second one.
    script.dataset.consentBanner = "false";
    script.onload = () => {
      sdkLoaded.current = true;
      // Grant/decline from the in-memory choice: covers storage being
      // unavailable (SDK saw no stored grant) and revoke/reject while
      // the script was in flight (stop collection at once).
      if (choiceRef.current === "granted") window.Sentinel?.grantConsent?.();
      else window.Sentinel?.declineConsent?.();
    };
    script.onerror = () => {
      // Failed fetch must not wedge later attempts.
      loadStarted.current = false;
      script.remove();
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
    choiceRef.current = "granted";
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
    choiceRef.current = "declined";
    setChoice("declined");
    setPanelOpen(false);
    // Stop an already-loaded SDK: declineConsent clears pending
    // events, removes stored visitor/tab/journey identifiers and
    // blocks later sends (page-visit/session and journey IDs remain
    // in memory only). It cannot cancel a telemetry request already
    // in flight or a pagehide beacon already queued; the banner and
    // privacy page disclose that such a request may still arrive.
    window.Sentinel?.declineConsent?.();
    document
      .querySelector('script[data-fogrescue-sentinel="true"]')
      ?.remove();
    // Rejected while the script was still loading: reset the loader
    // so a later Accept on this page can fetch it again instead of
    // being wedged by the removed element. If the removed script
    // still executes, onload declines it and sdkLoaded is set.
    if (!sdkLoaded.current) { loadStarted.current = false; loadAttempt.current++; }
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
            session/page-visit, previous-visit, pending-previous-visit, visitor, journey and site
            IDs; this site&apos;s hostname/origin, page and referrer paths
            (without query or hash), tab visibility and timing/duration;
            mouse, scroll and click positions, click category and whether
            events were trusted; keyboard timing; and input metadata such
            as input type, paste/trusted/programmatic flags and length
            changes for ordinary fields. Field values are never sent.
            Password fields and fields marked private for PNR, name,
            email, phone or evidence are excluded from keyboard, input
            and paste metadata too; general mouse, scroll and click
            position/category may still be sent. It also sends browser/device signals such as user
            agent, platform, language, screen/viewport size, touch,
            hardware concurrency, timezone offset, webdriver status,
            pointer type (mouse, touch or pen) and device pixel ratio.
            The receiving server also sees your IP address, as with any
            web request, and closing or leaving the page may queue a
            final beacon payload — never what you type, and never
            passwords. It never receives your PNR,
            name, email, phone, evidence text or case details. Turning
            telemetry off clears pending events, removes the stored
            visitor, tab, journey, previous-visit and
            pending-previous-visit identifiers and stops later
            collection; the current page-visit, journey,
            previous-visit and pending-previous-visit identifiers
            remain in memory only and may be reused and sent again if
            you turn it back on on this page (with new visitor and tab
            identifiers). A request already in flight, or a beacon
            already queued, may still arrive. Rejecting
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
