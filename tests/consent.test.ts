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
  assert.ok(consent.includes("/sentinel.js?v=1.4.5"), "loader pins verified served SDK v1.4.5");
  assert.ok(!consent.includes("/sentinel.js?v=1.4.1"), "stale v1.4.1 cache-bust removed");
  assert.ok(consent.includes("verified\n// served SDK is v1.4.5"), "served-version audit is recorded");
  assert.ok(consent.includes("source main later moved to v1.4.6"), "unverified newer source is not claimed served");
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
  assert.ok(privacyDoc.includes("verified served SDK v1.4.5"), "privacy doc records served version");
  assert.ok(privacyDoc.includes("request already in flight may still arrive"), "privacy doc discloses in-flight limit");
});
