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
const agents = readFileSync("AGENTS.md", "utf8");
const fixture = readFileSync("e2e-browser/sentinel-fixture.ts", "utf8");

test("consent gate: only the client loader fetches verified served SDK after opt-in", () => {
  assert.ok(!server.includes("sentinel.js?v="), "server never injects the SDK script");
  assert.ok(consent.includes("/sentinel.js?v=1.4.6"), "loader pins verified served SDK v1.4.6");
  assert.ok(!consent.includes("/sentinel.js?v=1.4.1"), "stale v1.4.1 cache-bust removed");
  assert.ok(consent.includes("live served SDK is v1.4.6"), "served-version audit is recorded");
  assert.ok(consent.includes("49eef020c5b8f9d1514b0e24c46ccade9a15b10b18ccb4434073af3d30eacb18"), "live SDK sha256 evidence recorded");
  assert.ok(consent.includes("8257265"), "live SDK matches SentinelTrace main 8257265");
  assert.ok(consent.includes("c30a644cfffc505f1c64e333613a0374470222c05edfc8c7854ccbcc00a11db3"), "earlier 25c9f55 v1.4.5 hash distinguished");
  assert.ok(consent.includes("SRI IS pinned"), "SRI pin recorded");
  assert.ok(consent.includes("script.integrity = config.integrity"), "loader sets SRI");
  assert.ok(consent.includes('script.crossOrigin = "anonymous"'), "loader uses anonymous CORS for SRI");
  assert.ok(server.includes("sha256-Se7wIMW4+dFRSw4kxGzK3poVsQsYzLRDQHOvPTDqyxg="), "verified live SRI base64 pinned");
  assert.ok(server.includes("50,610 bytes"), "live SDK length evidence recorded");
  assert.ok(server.includes("Access-Control-Allow-Origin: *"), "live CORS evidence recorded");
  assert.ok(fixture.includes("previousVisitId"), "fixture models previous-visit ID");
  assert.ok(fixture.includes("pendingPreviousVisitId"), "fixture models pending-previous-visit ID");
  assert.ok(fixture.includes("isSensitive"), "fixture excludes private-field metadata");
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
    "pending-previous-visit",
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
    "Field values are never sent",
    "excluded from keyboard, input",
    "general mouse, scroll and click",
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
  assert.ok(privacyDoc.includes("sha256-Se7wIMW4+dFRSw4kxGzK3poVsQsYzLRDQHOvPTDqyxg="), "privacy doc records SRI");
  assert.ok(privacyDoc.includes("pending-previous-visit"), "privacy doc discloses pending ID");
});

test("consent gate: version/length/hash agree across loader, AGENTS and privacy doc", () => {
  for (const [name, text] of [["loader", consent], ["AGENTS", agents], ["privacy doc", privacyDoc]] as const) {
    assert.ok(text.includes("v1.4.6"), `${name} records served v1.4.6`);
    assert.ok(text.includes("50,610"), `${name} records live length`);
    assert.ok(text.includes("49eef020c5b8f9d1514b0e24c46ccade9a15b10b18ccb4434073af3d30eacb18"), `${name} records live sha256`);
    assert.ok(!text.includes("served SDK is v1.4.5"), `${name} has no stale served-version claim`);
    assert.ok(!text.includes("cache-bust pins v=1.4.5"), `${name} has no stale cache-bust claim`);
    assert.ok(!text.includes("No SRI"), `${name} has no stale no-SRI claim`);
  }
});

test("consent gate: sensitive fields are data-private across the UI", () => {
  const ui = ["client/src/App.tsx", "client/src/Delayed.tsx", "client/src/PanicFlow.tsx", "client/src/Dashboard.tsx"]
    .map((file) => readFileSync(file, "utf8")).join("\n");
  const labels = [
    "Your name", "Email", "Reset token", "Password", "Password to confirm deletion",
    "Report detail", "Airline message evidence", "Hindi claim letter text",
    "Full name as on ticket", "Your email or phone", "PNR", "Site owner admin token",
    "Search cases", "Claim letter text", "Airline email address", "Note title", "Note detail",
    "Family member name", "Family ETA message preview", "Complete family link",
    "Upload airline message screenshot", "Upload boarding pass photo",
  ];
  for (const label of labels) {
    assert.ok(ui.includes(`aria-label="${label}" data-private="true"`), `${label} is data-private`);
  }
  assert.ok(ui.includes('<textarea id="sms-input" data-private="true"'), "SMS/evidence textarea is data-private");
  assert.ok(ui.includes('data-private="true"\n        id={`doc-upload-'), "evidence file input is data-private");
});
