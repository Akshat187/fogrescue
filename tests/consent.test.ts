import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// P0-5 consent-gate contract. Browser behaviour (network counts for
// fresh/reject/accept/revoke/navigation/reload) is proven in
// e2e-browser/sentinel-consent.spec.ts; these static checks pin the
// loader/privacy wording so a refactor cannot silently reintroduce
// pre-consent fetching or over-claiming privacy copy.
const consent = readFileSync("client/src/sentinelConsent.tsx", "utf8");
const app = readFileSync("client/src/App.tsx", "utf8");
const server = readFileSync("server/src/index.ts", "utf8");

test("consent gate: only the client loader fetches sentinel.js, after opt-in", () => {
  assert.ok(!server.includes("sentinel.js?v="), "server never injects the SDK script");
  assert.ok(consent.includes("/sentinel.js?v=1.4.1"), "loader keeps the versioned SDK URL");
  assert.ok(consent.includes('choice === "granted"'), "load is gated on a granted choice");
  assert.ok(consent.includes("ws_sentinel_consent_"), "reuses the SDK per-site consent key");
  assert.ok(consent.includes('data-consent-banner') || consent.includes("consentBanner"), "SDK banner disabled, FogRescue owns consent");
  assert.ok(consent.includes("declineConsent"), "revoke stops an already-loaded SDK");
});

test("consent gate: banner and privacy copy state the real payload", () => {
  for (const text of [consent, app]) {
    assert.ok(text.includes("never what you type"), "no typed-content claim is explicit");
    assert.ok(text.includes("PNR"), "PNR exclusion is explicit");
    assert.ok(text.includes("evidence text"), "evidence exclusion is explicit");
  }
  assert.ok(!app.includes("Nothing is collected in the background"), "old over-claim removed");
  assert.ok(app.includes("does not load the SentinelTrace script"), "privacy page states the gate");
  assert.ok(app.includes("turning it off stops later collection"), "withdrawal is described honestly");
});
