import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("warm ivory + terracotta: zero blue-dominant colours anywhere in client", () => {
  const css = read("../client/src/theme.css");
  const layer = css.slice(css.indexOf("Warm ivory + terracotta UI"));
  assert.match(layer, /--bg:#faf6ee/);
  assert.match(layer, /--surface:#fffdf8/);
  assert.match(layer, /--accent-strong:#c2410c/);
  assert.match(layer, /--terra:#c2410c/);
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
  assert.match(app, /lamp-hero relative overflow-hidden/);
  assert.match(app, /highlight-sepia">Track options\. Know your rights\. Tell family\./);
  assert.match(app, /bento-grid mt-8/);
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
