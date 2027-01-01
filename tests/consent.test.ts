import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// P0-5 consent-gate contract. Browser behaviour (realistic listener/
// flush fixture, network counts for fresh/reject/seeded choices/accept/
// revoke/re-accept/SPA navigation/reload) is proven in
// e2e-browser/sentinel-consent.spec.ts; these static checks pin the
// loader/privacy wording so a refactor cannot silently reintroduce
// pre-consent fetching or over-claiming privacy copy.
const consent = readFileSync("client/src/sentinelConsent.tsx", "utf8");
const app = readFileSync("client/src/App.tsx", "utf8");
const privacyDoc = readFileSync("docs/PRIVACY.md", "utf8");
const server = readFileSync("server/src/index.ts", "utf8");

test("consent gate: only the client loader fetches verified served SDK after opt-in", () => {
  assert.ok(!server.includes("sentinel.js?v="), "server never injects the SDK script");
  assert.ok(consent.includes("/sentinel.js?v=1.4.6"), "loader pins verified served SDK v1.4.6");
  assert.ok(!consent.includes("/sentinel.js?v=1.4.1"), "stale v1.4.1 cache-bust removed");
  assert.ok(consent.includes("live served SDK is v1.4.6"), "served-version audit is recorded");
  assert.ok(consent.includes("49eef020c5b8f9d1514b0e24c46ccade9a15b10b18ccb4434073af3d30eacb18"), "live SDK sha256 evidence recorded");
  assert.ok(consent.includes("8257265"), "live SDK matches SentinelTrace main 8257265");
  assert.ok(consent.includes("c30a644cfffc505f1c64e333613a0374470222c05edfc8c7854ccbcc00a11db3"), "earlier 25c9f55 v1.4.5 hash distinguished");
  assert.ok(consent.includes("no SRI"), "hash-pin infeasibility recorded");
  assert.ok(!consent.includes("script.integrity"), "no SRI pin on mutable SDK URL");
  assert.ok(consent.includes("choiceRef"), "in-memory choice authoritative when storage unavailable");
  assert.ok(consent.includes("sdkLoaded"), "reject-during-load resets loader");
  assert.ok(consent.includes('choice === "granted"'), "load is gated on a granted choice");
  assert.ok(consent.includes("ws_sentinel_consent_"), "reuses the SDK per-site consent key");
  assert.ok(consent.includes('data-consent-banner') || consent.includes("consentBanner"), "SDK banner disabled, FogRescue owns consent");
  assert.ok(consent.includes("declineConsent"), "revoke stops an already-loaded SDK");
});

test("consent gate: banner and privacy copy state the full real payload", () => {
  const required = [
    "tab",
    "session/page-visit",
    "previous-visit",
    "visitor",
    "journey",
    "site",
    "hostname/origin",
    "referrer paths",
    "visibility",
    "timing/duration",
    "input type",
    "paste/trusted/programmatic",
    "length",
    "Field values are not sent",
    "never what you type",
    "PNR",
    "evidence text",
    "already in flight",
    "may still arrive",
    "remain in memory only",
    "beacon",
    "IP address",
    "device pixel ratio",
    "pointer type",
  ];
  for (const text of [consent, app]) {
    const normalized = text.replace(/\s+/g, " ");
    for (const phrase of required) {
      assert.ok(normalized.includes(phrase), `copy discloses: ${phrase}`);
    }
  }
  assert.ok(!app.includes("Nothing is collected in the background"), "old over-claim removed");
  assert.ok(app.includes("does not load the SentinelTrace script"), "privacy page states the gate");
  assert.ok(app.includes("turning it off clears pending events"), "withdrawal clears pending events");
  assert.ok(app.includes("remain in memory only"), "privacy page discloses retained in-memory IDs");
  assert.ok(app.includes("beacon already queued"), "privacy page discloses queued beacon");
  assert.ok(privacyDoc.includes("live served SDK v1.4.6"), "privacy doc records served version");
  assert.ok(privacyDoc.includes("49eef020"), "privacy doc records live SDK hash");
  assert.ok(privacyDoc.includes("beacon already queued may still arrive"), "privacy doc discloses in-flight limit");
});
