import { createHash } from "node:crypto";

export const SENTINEL_TEST_KEY = "ws_sentinel_consent_site_playwright_test";

// Route-intercepted SDK fixture. Its exact bytes are SRI-pinned through
// SENTINELTRACE_TEST_SCRIPT_INTEGRITY in playwright.config.ts, mirroring
// the production integrity gate without weakening it.
export const SENTINEL_FIXTURE_BODY = `
          (function () {
            var key = "${SENTINEL_TEST_KEY}";
            var stub = {
              granted: (function(){ try { return localStorage.getItem(key) === "granted"; } catch(e){ return false; } })(),
              grants: 0,
              declines: 0,
              listenersAttached: false,
              pending: [],
              visitorId: "visitor-fixture-1",
              journeyId: "journey-fixture",
              tabId: "tab-fixture-1",
              sessionId: "session-fixture",
              previousVisitId: "previous-visit-fixture",
              pendingPreviousVisitId: "pending-previous-visit-fixture",
              chainIncomplete: true,
              idCounter: 1,
              beacons: 0,
            };
            window.__sentinelStub = stub;
            function isSensitive(target) {
              return Boolean(target && (target.type === "password" || (target.dataset && target.dataset.private === "true") || (target.getAttribute && target.getAttribute("data-private") === "true")));
            }
            function queue(type, metadata) {
              if (!stub.granted) return;
              stub.pending.push(Object.assign({ type: type, t: Date.now() }, metadata || {}));
            }
            function flush() {
              if (!stub.granted || stub.pending.length === 0) return;
              var events = stub.pending.splice(0, stub.pending.length);
              fetch("https://sentinel.example.test/api/v1/sessions", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  site_id: "site_playwright_test",
                  visitor_id: stub.visitorId,
                  journey_id: stub.journeyId,
                  tab_id: stub.tabId,
                  session_id: stub.sessionId,
                  previous_visit_id: stub.previousVisitId,
                  pending_previous_visit_id: stub.chainIncomplete ? stub.pendingPreviousVisitId : null,
                  chain_status: stub.chainIncomplete ? "incomplete_predecessor_unacked" : "complete",
                  page_path: location.pathname,
                  page_url: location.origin + location.pathname,
                  referrer_path: document.referrer ? new URL(document.referrer).pathname : "",
                  visibility_state: document.visibilityState,
                  browser_signals: { pointer_type: "mouse", device_pixel_ratio: window.devicePixelRatio || 1 },
                  events: events,
                }),
              }).catch(function () {});
            }
            function attachListeners() {
              if (stub.listenersAttached) return;
              stub.listenersAttached = true;
              window.addEventListener("mousemove", function (e) {
                queue("mouse", { x: e.clientX, y: e.clientY, is_trusted: Boolean(e.isTrusted) });
              }, { passive: true });
              window.addEventListener("scroll", function () {
                queue("scroll", { scroll_y: Math.round(window.scrollY) });
              }, { passive: true });
              window.addEventListener("click", function (e) {
                queue("click", {
                  x: e.clientX,
                  y: e.clientY,
                  target_category: e.target && e.target.closest && e.target.closest("button") ? "button" : "general",
                  is_trusted: Boolean(e.isTrusted),
                });
              }, { passive: true, capture: true });
              window.addEventListener("keydown", function (e) {
                if (isSensitive(e.target)) return;
                queue("keyboard", { phase: "down", is_trusted: Boolean(e.isTrusted), is_paste: false });
              }, { passive: true, capture: true });
              window.addEventListener("keyup", function (e) {
                if (isSensitive(e.target)) return;
                queue("keyboard", { phase: "up", is_trusted: Boolean(e.isTrusted), is_paste: false });
              }, { passive: true, capture: true });
              document.addEventListener("beforeinput", function (e) {
                if (isSensitive(e.target)) return;
                queue("input", {
                  input_type: e.inputType || "",
                  is_paste: Boolean(e.inputType && e.inputType.toLowerCase().includes("paste")),
                  is_trusted: Boolean(e.isTrusted),
                  length_delta: typeof e.data === "string" ? e.data.length : 0,
                });
              }, { passive: true, capture: true });
              document.addEventListener("input", function (e) {
                if (isSensitive(e.target)) return;
                queue("input", {
                  input_type: e.inputType || "synthetic_value_set",
                  is_paste: Boolean(e.inputType && e.inputType.toLowerCase().includes("paste")),
                  is_trusted: Boolean(e.isTrusted),
                  is_programmatic: !e.isTrusted,
                  length_delta: e.target && typeof e.target.value === "string" ? e.target.value.length : 0,
                });
              }, { passive: true, capture: true });
              window.addEventListener("paste", function (e) {
                if (isSensitive(e.target)) return;
                queue("paste", { is_paste: true, is_trusted: Boolean(e.isTrusted) });
              }, { passive: true, capture: true });
              window.addEventListener("popstate", function () {
                queue("page_view", { page_path: location.pathname });
              });
              setInterval(flush, 250);
            }
            window.addEventListener("pagehide", function () {
              if (!stub.granted) return;
              var events = stub.pending.splice(0, stub.pending.length);
              stub.beacons++;
              var body = JSON.stringify({
                transport: "beacon", final: true,
                site_id: "site_playwright_test",
                visitor_id: stub.visitorId, journey_id: stub.journeyId,
                tab_id: stub.tabId, session_id: stub.sessionId,
                previous_visit_id: stub.previousVisitId,
                pending_previous_visit_id: stub.chainIncomplete ? stub.pendingPreviousVisitId : null,
                page_path: location.pathname, events: events,
              });
              if (navigator.sendBeacon) navigator.sendBeacon("https://sentinel.example.test/api/v1/sessions", new Blob([body], { type: "application/json" }));
            });
            window.Sentinel = {
              grantConsent: function () {
                stub.granted = true;
                stub.grants++;
                if (!stub.visitorId) { stub.idCounter++; stub.visitorId = "visitor-fixture-" + stub.idCounter; }
                if (!stub.tabId) stub.tabId = "tab-fixture-" + stub.idCounter;
                try { localStorage.setItem(key, "granted"); sessionStorage.setItem("ws_prev_visit_id", stub.previousVisitId); sessionStorage.setItem("ws_prev_visit_journey_id", stub.journeyId); sessionStorage.setItem("ws_pending_prev_visit_id", stub.pendingPreviousVisitId); sessionStorage.setItem("ws_pending_prev_journey_id", stub.journeyId); } catch(e) {}
                attachListeners();
                queue("page_view", { page_path: location.pathname });
                flush();
              },
              declineConsent: function () {
                // Actual SDK: stored visitor/tab/journey/previous/
                // pending IDs removed, visitor/tab memory cleared,
                // pending events cleared; page-visit/session, journey,
                // previous-visit and pending-previous-visit IDs stay
                // in memory and may be sent again on re-grant.
                stub.granted = false;
                stub.declines++;
                stub.pending = [];
                stub.visitorId = "";
                stub.tabId = "";
                try {
                  localStorage.setItem(key, "declined");
                  localStorage.removeItem("ws_visitor_id");
                  sessionStorage.removeItem("ws_tab_id");
                  sessionStorage.removeItem("ws_journey_id");
                  sessionStorage.removeItem("ws_prev_visit_id");
                  sessionStorage.removeItem("ws_prev_visit_journey_id");
                  sessionStorage.removeItem("ws_pending_prev_visit_id");
                  sessionStorage.removeItem("ws_pending_prev_journey_id");
                } catch(e) {}
              },
              flush: flush,
            };
            if (stub.granted) window.Sentinel.grantConsent();
          })();
`;

export const SENTINEL_FIXTURE_INTEGRITY = `sha256-${createHash("sha256").update(SENTINEL_FIXTURE_BODY).digest("base64")}`;
