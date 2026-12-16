import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("warm ivory + terracotta: zero blue-dominant colours anywhere in client", () => {
  const css = read("../client/src/theme.css");
  const layer = css.slice(css.indexOf("Warm ivory + terracotta UI"));
  assert.match(layer, /--bg:#faf6ee/);
  assert.match(layer, /--surface:#fffdf8/);
  assert.match(layer, /--accent-strong:#1d4a38/);
  assert.match(layer, /--terra:#123528/);
  // Audit every hex/rgb colour in client sources: blue channel must never
  // dominate both red and green (that is what reads as blue/cyan/navy).
  const files: string[] = [];
  const walk = (dir: URL) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory()) walk(new URL(`${e.name}/`, dir));
      else if (/\.(tsx|ts|css|svg)$/.test(e.name)) files.push(readFileSync(new URL(e.name, dir), "utf8"));
    }
  };
  walk(new URL("../client/src/", import.meta.url));
  files.push(read("../client/index.html"));
  const bad: string[] = [];
  for (const text of files) {
    for (const m of text.matchAll(/#([0-9a-fA-F]{6})\b/g)) {
      const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16));
      if (b > r && b > g) bad.push(m[0]);
    }
    for (const m of text.matchAll(/rgb\((\d+) (\d+) (\d+)/g)) {
      const [r, g, b] = m.slice(1).map(Number);
      if (b > r && b > g) bad.push(m[0]);
    }
    assert.doesNotMatch(text, /\b(slate|cyan|sky|blue|indigo|violet)-\d+/);
  }
  assert.deepEqual(bad, [], `blue-dominant colours remain: ${bad.join(", ")}`);
});

test("status icons, SMS hero next strip, next action, citations, tabular, 48px", () => {
  const app = read("../client/src/App.tsx");
  const delayed = read("../client/src/Delayed.tsx");
  const css = read("../client/src/theme.css");
  // Status = icon + text, never colour alone.
  assert.match(app, /tone === "good" \? BadgeCheck/);
  assert.match(app, /<Clock className="h-3\.5 w-3\.5" aria-hidden \/>\{label\}/);
  assert.match(delayed, /<BadgeCheck className="h-3\.5 w-3\.5" aria-hidden \/>/);
  // SMS hero + explicit next steps.
  assert.match(app, /sms-hero boarding-pass/);
  assert.match(app, /aria-label="What happens next"/);
  assert.match(app, /confirm the details we spotted/);
  assert.match(css, /\.sms-hero\{[^}]*border-top:6px solid var\(--terra\)/);
  // Next action is the loudest tile/card/instrument.
  assert.match(app, /next-action-card/);
  assert.match(app, /cockpit-tile next-action-tile/);
  assert.match(delayed, /instrument instrument-next/);
  assert.match(css, /\.next-action-tile\{border:2px solid var\(--terra\)!important/);
  // Citations: icon + tabular mono badge.
  assert.match(app, /clause-badge"><Scale/);
  assert.match(delayed, /clause-badge"><Scale/);
  assert.match(css, /\.clause-badge\{[^}]*font-family:ui-monospace/);
  // Tabular numerals + 48px targets everywhere (no 44px left in client).
  assert.match(css, /body\{[^}]*font-variant-numeric:tabular-nums/);
  assert.match(css, /button,\[role="button"\],select,summary,input[^{]*\{min-height:49px\}/);
  assert.doesNotMatch(app + delayed + css, /min-h-\[44px\]|min-height:44px|min-height:2\.75rem/);
});

test("review fixes: scenario not preselected, route titles, identity prefill", () => {
  const app = read("../client/src/App.tsx");
  assert.match(app, /value=\{scenarioChosen \? facts\.disruptionType : null\}/);
  assert.match(app, /document\.title = titles\[view\]/);
  assert.match(app, /setName\(\(n\) => n \|\| u\.name/);
  assert.match(app, /saved case/);
  assert.doesNotMatch(app, /<BackBar label=\{view\}/);
});

test("vibrant warm-lamp UI: glow, bento, glowing route, sepia map, grain, dark CTA", () => {
  const app = read("../client/src/App.tsx");
  const css = read("../client/src/theme.css");
  const layer = css.slice(css.indexOf("Vibrant warm-lamp UI"));
  assert.match(app, /lamp-hero beacon-hero relative overflow-hidden/);
  assert.match(app, /editorial-rights">Your rights didn/);
  assert.match(app, /mission-doors mt-4/); // arched doors supersede bento tiles
  assert.match(app, /"cta-dark inline-flex/);
  assert.match(layer, /\.lamp-hero::before\{[^}]*radial-gradient\(560px 380px/);
  assert.match(layer, /\.lamp-hero::after\{[^}]*background-size:5px 5px/); // grain
  assert.match(layer, /\.bento-grid\{display:grid/);
  assert.match(layer, /\.route-plane\{[^}]*box-shadow:[^}]*rgb\(255 181 46/);
  assert.match(layer, /\.route-node-dot\{[^}]*0 0 18px rgb\(255 181 46/);
  assert.match(layer, /\.map-frame\{[^}]*#f7ead2/); // sepia map
  assert.match(layer, /\.weather-map-dot \.map-marker\{filter:drop-shadow/);
  assert.match(layer, /\.highlight-sepia\{background:linear-gradient/);
  assert.match(layer, /\.cta-dark\{background:linear-gradient\(180deg,#292019,#1a1205\)!important/);
  assert.match(layer, /\.font-display\{font-family:var\(--font-serif\)/);
  assert.match(layer, /prefers-reduced-motion:reduce/);
});

test("creative beacon UI: cord + switch, arched doors, signal board, journey", () => {
  const app = read("../client/src/App.tsx");
  const css = read("../client/src/theme.css");
  const layer = css.slice(css.indexOf("Creative beacon UI"));
  // Beacon cord is a labelled keyboard/touch button; conventional switch too.
  assert.match(app, /aria-label=\{beaconOn \? "Pull the beacon cord to dim/);
  assert.match(app, /role="switch" aria-checked=\{beaconOn\}/);
  assert.match(app, /Beacon light: \{beaconOn \? "Clear" : "Fog"\}/);
  assert.match(app, /data-beacon=\{beaconOn \? "clear" : "fog"\}/);
  // Rotating signal board: static accessible label, reduced-motion stops it.
  assert.match(app, /signal-board/);
  assert.match(app, /prefers-reduced-motion: reduce/);
  assert.match(app, /SIGNAL_PHRASES/);
  // Arched mission doors with icon + text, journey timeline stops.
  assert.match(app, /Four doors\. Pick your mission\./);
  assert.match(app, /mission-door \$\{d\.tone\}/);
  assert.match(app, /journey-timeline/);
  assert.match(app, /From fog message to final answer/);
  assert.match(layer, /\.beacon-cord\{position:absolute/);
  assert.match(layer, /\.beacon-clear \.beacon-fog-layer\{opacity:\.10\}/);
  assert.match(layer, /\.mission-door\{[^}]*border-radius:999px 999px 24px 24px/);
  assert.match(layer, /\.journey-timeline::before/);
  assert.match(layer, /@media\(prefers-reduced-motion:reduce\)\{\.beacon-fog-layer/);
});

test("hold-to-delete: warm progress, release cancels, keyboard alternative", () => {
  const hold = read("../client/src/HoldToDelete.tsx");
  const app = read("../client/src/App.tsx");
  const dash = read("../client/src/Dashboard.tsx");
  const delayed = read("../client/src/Delayed.tsx");
  const css = read("../client/src/theme.css");
  // Release / slide-off / blur / Escape all cancel; progress resets.
  assert.match(hold, /onPointerUp=\{\(\) => cancelHold\(true\)\}/);
  assert.match(hold, /onPointerLeave=\{\(\) => cancelHold\(true\)\}/);
  assert.match(hold, /onPointerCancel=\{\(\) => cancelHold\(true\)\}/);
  assert.match(hold, /e\.key === "Escape"/);
  assert.match(hold, /Cancelled — nothing was deleted/);
  assert.match(hold, /requestAnimationFrame/);
  // Keyboard alternative: hold Space, Enter twice (arm), two-step button.
  assert.match(hold, /e\.key === " ".*startHold/s);
  assert.match(hold, /e\.key === "Enter".*armedRef\.current.*confirm\(\).*arm\(\)/s);
  assert.match(hold, /Can't hold\? Two-step instead/);
  assert.match(hold, /aria-live="polite"/);
  // Warm progress fill + bar, zero blue handled by the colour audit above.
  assert.match(css, /\.hold-delete-fill\{[^}]*linear-gradient\(90deg,rgb\(255 181 46/);
  assert.match(css, /\.hold-delete-bar\{[^}]*#c2410c/);
  assert.match(css, /\.hold-delete\{[^}]*touch-action:none/);
  // Every destructive action uses it; no one-click delete remains.
  assert.match(app, /label="Hold to delete my account"[^>]*durationMs=\{1600\}/);
  assert.match(app, /label="Hold to delete case"[^>]*durationMs=\{1400\}/);
  assert.match(dash, /label="Hold to delete"/);
  assert.match(delayed, /label="Hold to revoke link"/);
  assert.match(delayed, /label="Hold to remove"/);
  assert.doesNotMatch(app, /Yes, delete/);
  assert.doesNotMatch(delayed, />Revoke link<\/button>|>Remove<\/button>/);
});

test("clean wine/brass dark-light: approved v3, no background lines, beacon+doors+hold kept", () => {
  const app = read("../client/src/App.tsx");
  const css = read("../client/src/theme.css");
  const html = read("../client/index.html");
  const layer = css.slice(css.indexOf("Clean wine + brass, dark/light"));
  // Realistic hero image embedded base64 (snapshot pushes are UTF-8-only).
  assert.match(app, /from "\.\/heroImage"/);
  assert.match(read("../client/src/heroImage.ts"), /data:image\/jpeg;base64,/);
  assert.match(app, /editorial-hero mist-hero/);
  assert.match(app, /mission-doors mt-4/);
  assert.match(app, /role="switch" aria-checked=\{beaconOn\}/);
  // Wine/brass tokens, both modes.
  assert.match(layer, /\[data-theme="light"\]\{color-scheme:light;--bg:#f7f1e6/);
  assert.match(layer, /--wine:#6d1f2c/);
  assert.match(layer, /\[data-theme="dark"\]\{color-scheme:dark;--bg:#171013/);
  assert.match(layer, /--gold:#f0d089/);
  // Clean smooth background, decorative lines removed.
  assert.match(layer, /body\{background:linear-gradient\(180deg,#faf4e8/);
  assert.match(layer, /\.runway-strip\{display:none\}/);
  assert.match(layer, /\.journey-timeline::before\{display:none!important\}/);
  assert.match(layer, /\.sms-hero\{border-top:0\}/);
  // Toggle: labelled, pressed state, saved choice, system first visit,
  // theme applied before paint in index.html.
  assert.match(app, /function ThemeToggle/);
  assert.match(app, /aria-label=\{dark \? "Dark mode — switch to light mode" : "Light mode — switch to dark mode"\}/);
  assert.match(app, /localStorage\.setItem\("fogrescue-theme", theme\)/);
  assert.match(app, /prefers-color-scheme: dark/);
  assert.match(html, /fogrescue-theme/);
  assert.match(html, /dataset\.theme/);
  assert.match(layer, /\.theme-toggle-knob\{/);
  assert.match(layer, /\[data-theme="dark"\] \.theme-toggle-knob\{left:23px\}/);
});
