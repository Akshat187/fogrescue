import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { REAL3D_PIN_POSITIONS } from "../client/src/weather.ts";

const app = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
const panic = readFileSync(new URL("../client/src/PanicFlow.tsx", import.meta.url), "utf8");
const delayed = readFileSync(new URL("../client/src/Delayed.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../client/src/theme.css", import.meta.url), "utf8");

test("bug12: home empty submits show inline, focused validation", () => {
  assert.match(panic, /Enter your flight number first/);
  assert.match(panic, /id="panic-flight-error" role="alert"/);
  assert.match(panic, /aria-describedby=\{flightError \? "panic-flight-error"/);
  assert.match(panic, /Paste the airline's cancellation or delay message first/);
  assert.match(panic, /id="panic-sms-error" role="alert"/);
  assert.match(panic, /getElementById\("sms-input"\)\?\.focus\(\)/);
  // No far-away global error below the screenshot section any more.
  assert.doesNotMatch(panic, /\{error \? <p role="alert" className="mt-3/);
});

test("bug12: auth validates empty fields and never leaks errors across routes", () => {
  assert.match(app, /Enter your email address\./);
  assert.match(app, /Enter a valid email address\./);
  assert.match(app, /Enter your password\./);
  assert.match(app, /useEffect\(\(\) => \{ setErr\(""\); setMsg\(""\); setBusy\(false\); \}, \[mode\]\)/);
  assert.match(app, /<AuthPage key=\{view\} mode=\{view\}/);
  // Register helper is for creating an account, not the login copy.
  assert.match(app, /We will use this email for your account and password reset\./);
});

test("bug12: DEMO banner follows the flight number, not the source", () => {
  assert.match(app, /const isDemo = \/\^XX\[- \]\?0\+\$\/i\.test\(facts\.flightNumber\.trim\(\)\);/);
  assert.doesNotMatch(app, /isDemo = .*source === "demo"/);
  assert.match(app, /\{isDemo \? "DEMO example/);
  // Editing to a real flight drops demo evidence too.
  assert.match(app, /isDemo && !\/\^XX/);
});

test("bug12: assistant opens a real panel and stays clear of the bottom nav", () => {
  assert.match(app, /aria-label=\{open \? "Close AI Assistant" : "Open AI Assistant"\}/);
  assert.match(app, /role="dialog" aria-label="FogRescue assistant"/);
  assert.match(app, /DGCA rules decide your rights — never AI guesswork/);
  assert.match(css, /\.help-assistant\{position:fixed;[^}]*bottom:calc\(6\.25rem/);
  assert.match(css, /\.help-assistant-panel\{width:min\(22rem/);
});

test("bug12: delayed light contrast, placeholders, hero crop", () => {
  assert.match(css, /\[data-theme="light"\] \.empty-state-dark\{background:var\(--surface-2\);border-color:var\(--border\);color:var\(--text\)\}/);
  assert.match(delayed, /placeholder="Example only: IndiGo"/);
  assert.match(delayed, /placeholder="Example only: 1:05 PM"/);
  assert.doesNotMatch(delayed, /Example only: airline name|1:05 PM today/);
  assert.match(css, /input::placeholder,textarea::placeholder\{font-size:\.92em/);
  assert.match(css, /\.hero-frame\{padding-bottom:3\.4rem\}/);
  assert.match(css, /\.hero-photo\{object-position:50% 34%\}/);
});

test("bug12: Hindi verdict labels translate", () => {
  assert.match(app, /एयरलाइन द्वारा बताया गया कारण:/);
  assert.match(app, /दर्ज कानूनी तथ्य:/);
  assert.match(app, /निर्णय कॉपी करें/);
  assert.match(app, /गेट एजेंट को दिखाएँ/);
});

test("bug12: crowded 3D pins are spread apart", () => {
  const dist = (a: string, b: string) => {
    const p = REAL3D_PIN_POSITIONS[a]!, q = REAL3D_PIN_POSITIONS[b]!;
    return Math.hypot(p.x - q.x, p.y - q.y);
  };
  assert.ok(dist("BOM", "PNQ") >= 10, `BOM/PNQ ${dist("BOM", "PNQ")}`);
  assert.ok(dist("BLR", "MAA") >= 13, `BLR/MAA ${dist("BLR", "MAA")}`);
});
