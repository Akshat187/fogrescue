import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { searchWeatherEntries, visibilityBarPct } from "../client/src/weather.ts";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("weather search matches city/code/name, empty query returns all", () => {
  const entries = [
    { airport: { iata: "DEL", icao: "VIDP", city: "Delhi", name: "Indira Gandhi Intl" } },
    { airport: { iata: "BOM", icao: "VABB", city: "Mumbai", name: "Chhatrapati Shivaji Intl" } },
  ];
  assert.equal(searchWeatherEntries(entries, "").length, 2);
  assert.deepEqual(searchWeatherEntries(entries, "mum").map((e) => e.airport.iata), ["BOM"]);
  assert.deepEqual(searchWeatherEntries(entries, "vidp").map((e) => e.airport.iata), ["DEL"]);
  assert.equal(searchWeatherEntries(entries, "zzz").length, 0);
});

test("visibility bar: sqrt scale, capped, null stays null (no guessed bar)", () => {
  assert.equal(visibilityBarPct(null), null);
  assert.equal(visibilityBarPct(undefined), null);
  assert.equal(visibilityBarPct(0), 0);
  assert.equal(visibilityBarPct(10000), 100);
  assert.equal(visibilityBarPct(20000), 100);
  assert.ok(visibilityBarPct(300)! > 10 && visibilityBarPct(300)! < visibilityBarPct(3000)!);
});

test("delayed page: no misleading prefilled flight/date, examples labelled, 60:40 + sticky action", () => {
  const page = read("../client/src/Delayed.tsx");
  assert.doesNotMatch(page, /useState\("IndiGo"\)/);
  assert.doesNotMatch(page, /useState\("DEL"\)/);
  assert.doesNotMatch(page, /istToday/);
  assert.match(page, /placeholder="Example: IndiGo"/);
  assert.match(page, /placeholder="Example: 6E2134"/);
  assert.match(page, /nothing is pre-filled for you/);
  assert.match(page, /lg:grid-cols-\[3fr_2fr\]/);
  assert.match(page, /sticky-action/);
  assert.match(page, /flight-data/);
});

test("home: DEMO-labelled sample, trust strip, clear 3 steps", () => {
  const app = read("../client/src/App.tsx");
  assert.match(app, /Try a DEMO sample message/);
  assert.match(app, /DEMO example — not your flight/);
  assert.match(app, /trust-strip/);
  assert.match(app, /DGCA rules cited clause by clause/);
  assert.match(app, /No fake data/);
  assert.match(app, /PNR stored encrypted/);
  assert.match(app, /Hindi verdict \+ claim letter/);
  assert.match(app, /Paste the airline message/);
  assert.match(app, /Confirm, then see your rights/);
  assert.match(app, /Send the claim and track it/);
});

test("weather UI: search, selected detail panel, visibility bar, mono METAR; cockpit CSS 44px/safe-area", () => {
  const app = read("../client/src/App.tsx");
  assert.match(app, /aria-label="Search airports"/);
  assert.match(app, /aria-label="Selected airport detail"/);
  assert.match(app, /visibility-bar/);
  assert.match(app, /Visibility not reported — no bar is drawn/);
  const css = read("../client/src/theme.css");
  assert.match(css, /min-height:2\.75rem/);
  assert.match(css, /\.flight-data\{[^}]*ui-monospace/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
  assert.match(css, /\.bottom-nav-safe/);
  // contrast fix preserved
  assert.match(css, /color-scheme:light;--bg:#f4f6fa;--surface:#ffffff;--surface-2:#eef2f8;--text:#0b1220/);
});

test("polish: single Dashboard nav, wrapping nav, truncated chip, boarding label contrast", () => {
  const app = read("../client/src/App.tsx");
  assert.equal((app.match(/navBtn\("dashboard", "Dashboard"/g) ?? []).length, 1);
  assert.match(app, /navBtn\("account", "Account", "Account"\)/);
  assert.doesNotMatch(app, /overflow-x-auto/);
  assert.match(app, /flex-wrap items-center/);
  assert.match(app, /max-w-\[13rem\][^"]*"/);
  assert.match(app, /className="hidden truncate sm:inline" title=\{account\.data\?\.user\?\.email\}/);
  const css = read("../client/src/theme.css");
  assert.match(css, /\.boarding-pass::after\{[^}]*color:#f2c14e/);
  assert.match(css, /\.boarding-pass-dark::after\{[^}]*rgb\(255 255 255\/\.82\)/);
  assert.match(css, /html,body\{overflow-x:clip\}/);
});
