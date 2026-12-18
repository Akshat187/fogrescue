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
  assert.match(page, /placeholder="Example only: IndiGo"/);
  assert.match(page, /placeholder="Example only: XX0000"/);
  assert.match(page, /Nothing is pre-filled/);
  assert.match(page, /lg:grid-cols-\[3fr_2fr\]/);
  assert.match(page, /sticky-action/);
  assert.match(page, /flight-data/);
});

test("home: DEMO-labelled sample, trust strip, clear 3 steps", () => {
  const app = read("../client/src/App.tsx");
  const panic = read("../client/src/PanicFlow.tsx");
  assert.match(panic, /Try a DEMO sample message/);
  assert.match(panic, /DEMO example — not your flight/);
  assert.match(app, /trust-strip/);
  assert.match(app, /DGCA rules cited clause by clause/);
  assert.match(app, /No fake data/);
  assert.match(app, /PNR stored encrypted/);
  assert.match(app, /Hindi verdict \+ claim letter/);
  assert.match(app, /Paste the airline message|Tell us the flight/);
  assert.match(app, /Confirm, then see your rights/);
  assert.match(app, /Send the claim and track it/);
});

test("weather UI: search, selected detail panel, visibility bar, mono METAR; cockpit CSS 48px/safe-area", () => {
  const app = read("../client/src/App.tsx");
  assert.match(app, /aria-label="Search airports"/);
  assert.match(app, /aria-label="Selected airport detail"/);
  assert.match(app, /visibility-bar/);
  assert.match(app, /Visibility not reported — no bar is drawn/);
  const css = read("../client/src/theme.css");
  assert.match(css, /min-height:3rem/);
  assert.match(css, /\.flight-data\{[^}]*ui-monospace/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
  assert.match(css, /\.bottom-nav-safe/);
  // contrast fix preserved
  assert.match(css, /color-scheme:light;--bg:#faf6f4;--surface:#ffffff;--surface-2:#f8f1ee;--text:#20110b/);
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

test("tower premium v2: chips, route visual, timeline, skeletons, empty states, focus, reduced motion", () => {
  const css = read("../client/src/theme.css");
  for (const marker of [".status-chip", ".chip-good", ".chip-dark-bad", ".route-visual", ".route-airway",
    ".timeline-item", ".timeline-node", ".skeleton", ".skeleton-dark", ".empty-state", ".empty-state-dark",
    ".metric-tile", ".stat-card", ".runway-strip", ".bottom-nav", ".brand-badge", ".eyebrow",
    ".weather-row", ".risk-chip", ".map-frame", ".steps-connector"]) {
    assert.ok(css.includes(marker), `missing ${marker}`);
  }
  // Motion only under no-preference; global reduced-motion kill-switch stays.
  assert.match(css, /@media \(prefers-reduced-motion:no-preference\)\{[^}]*\.status-chip-live/);
  assert.match(css, /@media \(prefers-reduced-motion:reduce\)\{\*\{animation:none!important;transition:none!important\}\}/);
  // 48px targets + strong focus ring.
  assert.match(css, /\.tap\{min-height:48px/);
  assert.match(css, /footer a,footer button\{min-height:48px/);
  assert.match(css, /:focus-visible\{outline:2px solid var\(--accent-strong\);outline-offset:2px;box-shadow:0 0 0 5px/);
  assert.match(css, /\.bottom-nav button\{color:#e6d2cb;min-height:52px\}/);
  // Light-token contrast fix still forced.
  assert.match(css, /color-scheme:light;--bg:#faf6f4;--surface:#ffffff;--surface-2:#f8f1ee;--text:#20110b/);
});

test("tower premium v2 surfaces: home/delayed/family/weather/dashboard use new components, no fake defaults", () => {
  const app = read("../client/src/App.tsx");
  const delayed = read("../client/src/Delayed.tsx");
  const dash = read("../client/src/Dashboard.tsx");
  assert.match(app, /brand-badge/);
  assert.match(app, /runway-strip/);
  assert.match(app, /steps-connector/);
  assert.match(app, /status-chip status-badge/);
  assert.match(app, /weather-row/);
  assert.match(app, /metric-tile/);
  assert.match(app, /aria-label="Loading all airports"/);
  assert.match(delayed, /route-visual/);
  assert.match(delayed, /status-chip chip-dark status-chip-live/);
  assert.match(delayed, /timeline-item/);
  assert.match(delayed, /empty-state-dark/);
  assert.match(delayed, /skeleton-dark/);
  // Family status chip is driven by the reported watch status, not invented.
  assert.match(delayed, /r\.watch\.status==="cancelled"\?"chip-dark-bad"/);
  assert.match(dash, /stat-card/);
  assert.match(dash, /aria-label="Loading your dashboard"/);
  assert.match(dash, /timeline-item/);
  assert.match(dash, /empty-state mt-4/);
  // Still no prefilled flight on delayed.
  assert.doesNotMatch(delayed, /useState\("IndiGo"\)/);
  assert.doesNotMatch(delayed, /useState\("DEL"\)/);
});

test("ui v3: espresso/terracotta/amber, exact headline, entitlement cards, badges, cases search/filter, 48px", () => {
  const app = read("../client/src/App.tsx");
  const css = read("../client/src/theme.css");
  // Exact homepage headline; paste hero + trust strip preserved.
  assert.match(app, /Your flight changed\.\s*<span className=\"editorial-rights\">Your rights didn/);
  assert.doesNotMatch(app, /Your journey doesn't stop at a delay/);
  assert.match(read("../client/src/PanicFlow.tsx"), /Paste your cancellation \/ delay SMS or email/);
  assert.match(app, /trust-strip/);
  // Palette: espresso + terracotta secondary + amber highlight; white on dark.
  assert.match(css, /--espresso-deep:#1d0b05/);
  assert.match(css, /--terra:#de6032/);
  assert.match(css, /--terra-ink:#6f2b12/);
  assert.match(css, /\.tower-header\{[^}]*color:#ffffff/);
  assert.match(css, /\.tower-card\{[^}]*color:#ffffff/);
  // Light-token contrast fix still forced.
  assert.match(css, /color-scheme:light;--bg:#faf6f4;--surface:#ffffff;--surface-2:#f8f1ee;--text:#20110b/);
  // Reusable badges with text labels, applied to verdict/weather/cases.
  assert.match(css, /\.status-badge\{/);
  assert.match(css, /\.freshness-badge\{/);
  assert.match(app, /function StatusBadge/);
  assert.match(app, /function FreshnessBadge/);
  assert.match(app, /Freshness: \$\{e\.freshness\}/);
  assert.match(app, /Freshness: \$\{w\.freshness\}/);
  assert.match(app, /Updated \$\{new Date\(c\.updatedAt\)/);
  // Entitlement cards: status badge + DGCA clause + source/freshness label.
  assert.match(css, /\.entitlement-card\{/);
  assert.match(css, /\.entitlement-card\[data-status="entitled"\]/);
  assert.match(app, /className="entitlement-card/);
  assert.match(app, /DGCA clause/); assert.match(app, /DGCA धारा/);
  assert.match(app, /Source: DGCA CAR · Rules verified \$\{verdict\.verifiedOn\}/);
  assert.match(app, /"Entitled" : item\.status === "not_entitled" \? "Not entitled"/);
  assert.match(app, /Uncertain — needs proof/);
  // Cases: search + All/status chips from statuses present, real cases only.
  assert.match(app, /aria-label="Search cases"/);
  assert.match(app, /aria-label="Filter cases by status"/);
  assert.match(app, /All cases \(\{cases\.length\}\)/);
  assert.match(app, /statusesPresent/);
  assert.match(app, /filteredCases/);
  assert.match(app, /No cases match your search/);
  assert.match(app, /Clear search and filters/);
  assert.match(css, /\.filter-chip\[aria-pressed="true"\]/);
  // 48px touch targets globally + safe-area preserved.
  assert.match(css, /button,\[role="button"\],select,summary,input:not\(\[type="checkbox"\],\[type="radio"\]\)\{min-height:3rem\}/);
  assert.match(css, /\.tap\{min-height:48px\}/);
  assert.match(css, /\.filter-chip\{[^}]*min-height:48px/);
  assert.match(css, /\.tower-header nav button\{min-height:48px\}/);
  assert.match(css, /env\(safe-area-inset-bottom\)/);
});

test("ui v4: cockpit, rule trace, evidence checklist no fake %, rail + mobile companion", () => {
  const app = read("../client/src/App.tsx");
  const delayed = read("../client/src/Delayed.tsx");
  const css = read("../client/src/theme.css");
  assert.match(app, /DGCA decision cockpit/);
  assert.match(app, /Rule trace — how this verdict was reached/);
  assert.match(app, /Legal facts recorded: \$\{verdict\.evidenceStrength\.level\}/);
  assert.match(app, /AirSewa evidence checklist: \$\{readiness\.checklist\.filter/);
  assert.doesNotMatch(app, /evidenceStrength\.score\}%\}/);
  assert.doesNotMatch(app, /AirSewa evidence readiness: \{readiness\.score\}%/);
  assert.match(app, /aria-label="Desktop rail"/);
  assert.match(app, /mobile-companion-active/);
  assert.match(app, /aria-label="Case cockpit"/);
  assert.match(app, /deadlineDays/);
  assert.match(delayed, /aria-label="Disruption cockpit"/);
  assert.match(delayed, /cockpit-instruments/);
  assert.match(delayed, /Retry check/);
  assert.match(css, /\.desktop-rail\{/);
  assert.match(css, /\.rule-trace-step\{/);
  assert.match(css, /\.cockpit-instruments\{/);
  assert.match(css, /color-scheme:light;--bg:#faf6f4/);
});

test("gemini round: tarmac pass, sms triage, pii xray, ladder, gate agent, evidence locker", () => {
  const app = read("../client/src/App.tsx");
  const dash = read("../client/src/Dashboard.tsx");
  const css = read("../client/src/theme.css");
  assert.match(app, /tarmac-pass/);
  const panic = read("../client/src/PanicFlow.tsx");
  assert.match(panic, /SMS triage/);
  assert.match(panic, /PII x-ray/);
  assert.match(panic, /removed before anything is kept/);
  assert.match(app, /Entitlement ladder/);
  assert.match(app, /Show gate agent/);
  assert.match(app, /No PNR on this card/);
  assert.match(dash, /Evidence locker/);
  assert.doesNotMatch(dash, /evidence\.score\}\/100/);
  assert.match(css, /\.gate-agent-card\{/);
  assert.match(css, /\.sms-triage\{/);
});

test("claude round: paste first, verdict receipt, said vs inferred, sticky deadline, fog list stale hatched", () => {
  const app = read("../client/src/App.tsx");
  const css = read("../client/src/theme.css");
  assert.match(read("../client/src/PanicFlow.tsx"), /Breathe\./);
  assert.match(app, /aria-label="Verdict receipt"/);
  assert.match(app, /owed to you/);
  assert.match(app, /needs proof \/ human/);
  assert.match(app, /Airline said vs inferred/);
  assert.match(app, /Inferred from your confirmed facts/);
  assert.match(app, /sticky-deadline-bar/);
  assert.match(app, /Fog list first/);
  assert.match(app, /stale-hatched/);
  assert.match(app, /trust-strip/);
  assert.match(css, /\.stale-hatched\{/);
  assert.match(css, /\.verdict-receipt\{/);
});

test("professional round: tilt showcase only, isometric map, trust timestamps, focus", () => {
  const app = read("../client/src/App.tsx");
  const css = read("../client/src/theme.css");
  assert.match(app, /mission-door/); // arched doors supersede tilt tool buttons
  assert.match(app, /function TiltCard/);
  assert.match(app, /matchMedia\("\(hover: hover\) and \(pointer: fine\)"\)/);
  assert.match(app, /prefers-reduced-motion: reduce/);
  assert.match(app, /pointerType !== "mouse"/);
  assert.equal((app.match(/mission-door \$\{d\.tone\}/g) ?? []).length, 1); assert.match(app, /Door 4/);
  assert.ok(((app.match(/<TiltCard/g) ?? []).length) >= 2);
  assert.doesNotMatch(app, /road rescue|passengers helped|rescued \d/i);
  assert.match(app, /DGCA rules checked <time dateTime="2026-12-13">13 Dec 2026<\/time>/);
  assert.match(app, /<time dateTime=\{w\.observedAt\}>/);
  assert.match(app, /<time dateTime=\{w\.fetchedAt\}>/);
  assert.match(app, /Realistic 3D fog map/); assert.match(app, /real3d-pin/); assert.match(app, /mapImg/);
  assert.match(app, /iso-grid/);
  assert.match(app, /map-iso-cap/);
  assert.match(css, /@media\(hover:hover\) and \(pointer:fine\) and \(prefers-reduced-motion:no-preference\)/);
  assert.match(css, /@media\(hover:none\),\(pointer:coarse\),\(prefers-reduced-motion:reduce\)/);
  assert.match(css, /\.tilt-layer-3\{transform:translateZ\(52px\)\}/);
  assert.match(css, /box-shadow:0 0 0 2px #ffffff,0 0 0 6px/);
});

test("review fixes: og/twitter large card, safe-area all sides, expectation, independent disclaimer", async () => {
  const html = read("../client/index.html");
  const app = read("../client/src/App.tsx");
  const css = read("../client/src/theme.css");
  // OG image + Twitter large card, absolute URLs (scrapers ignore relative/SVG)
  assert.match(html, /property="og:image" content="https:\/\/fogrescue-akshat\.centralindia\.cloudapp\.azure\.com\/og-image\.png"/);
  assert.match(html, /property="og:image:width" content="1200"/);
  assert.match(html, /property="og:image:height" content="630"/);
  assert.match(html, /property="og:image:alt"/);
  assert.match(html, /name="twitter:card" content="summary_large_image"/);
  assert.match(html, /name="twitter:image" content="https:\/\/fogrescue-akshat\.centralindia\.cloudapp\.azure\.com\/og-image\.png"/);
  assert.match(html, /rel="canonical"/);
  // Headline expectation: no "know exactly what the airline owes you" overpromise
  assert.doesNotMatch(html, /know exactly what the airline owes you/);
  assert.match(html, /check what DGCA rules may owe you/);
  assert.match(html, /proven fog usually means no cash compensation/i);
  assert.match(app, /Honest expectation first/);
  assert.match(app, /cash compensation is usually/);
  assert.match(app, /the airline and AirSewa decide/);
  // Independent disclaimer visible in footer + trust strip, not only /disclaimer
  assert.match(app, /independent-note/);
  assert.match(app, /not affiliated with, endorsed by, or connected to the DGCA/);
  assert.match(app, /Independent tool — not DGCA, AirSewa or any airline/);
  // Safe-area: all four insets (landscape notch left/right were missing)
  for (const side of ["top", "bottom", "left", "right"])
    assert.match(css, new RegExp(`env\\(safe-area-inset-${side}\\)`));
  assert.match(css, /\.bottom-nav-safe\{left:calc\(\.75rem \+ env\(safe-area-inset-left\)\)/);
  assert.match(html, /viewport-fit=cover/);
  // OG PNG itself: real PNG, 1200x630 (IHDR), reasonable size
  const { OG_IMAGE_PNG, OG_IMAGE_PATH } = await import("../server/src/ogImage.ts");
  assert.equal(OG_IMAGE_PATH, "/og-image.png");
  assert.deepEqual([...OG_IMAGE_PNG.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.equal(OG_IMAGE_PNG.readUInt32BE(16), 1200);
  assert.equal(OG_IMAGE_PNG.readUInt32BE(20), 630);
  assert.ok(OG_IMAGE_PNG.length > 10_000 && OG_IMAGE_PNG.length < 300_000);
});

test("map north cluster: pillar tops never converge onto a neighbour centre", async () => {
  const { fogPillarHeight, projectIndia } = await import("../client/src/weather.ts");
  // ATQ (31.7096,74.7973) severe vs SXR (33.9871,74.7742) low was the
  // live hover-steal: tops must stay beyond the 6-unit hit radius.
  const atq = projectIndia(31.7096, 74.7973), sxr = projectIndia(33.9871, 74.7742);
  const dy = Math.abs((atq.y - fogPillarHeight("severe")) - (sxr.y - fogPillarHeight("low")));
  assert.ok(dy > 6, `ATQ/SXR pillar tops ${dy.toFixed(1)} units apart`);
  assert.ok(fogPillarHeight("severe") <= 22);
});

test("consensus fixes: hidden admin, account clarity, weather, family recovery, examples, deadlines", async () => {
  const app = read("../client/src/App.tsx");
  const delayed = read("../client/src/Delayed.tsx");
  const dash = read("../client/src/Dashboard.tsx");
  const { formatVisibility, FRESHNESS_DEFINITION } = await import("../client/src/weather.ts");
  // Admin token only behind unlinked #owner / already-unlocked owner mode.
  assert.match(app, /location\.hash === "#owner"/);
  assert.match(app, /Site owner only/);
  assert.doesNotMatch(app, /passengers never need it/);
  assert.match(app, /Signed in as \$\{account\.data\.user\.email\}/);
  assert.match(app, /Guest in this browser — checking rights is free; log in to save new cases/);
  assert.match(app, /Guest · this browser/);
  // Weather source/freshness passenger wording, no internal onboarding copy.
  assert.match(app, /Source order: airport METAR observation first, then Open-Meteo forecast/);
  assert.doesNotMatch(app, /operator has completed IMD onboarding|imdNote/);
  assert.match(FRESHNESS_DEFINITION, /Fresh = observed within 60 minutes/);
  assert.equal(formatVisibility(805), "Reported visibility about 800 m (reported 805 m)");
  assert.equal(formatVisibility(null), "Visibility not reported");
  // Paste higher: compact hero and expectation after paste card.
  assert.ok(app.indexOf("Paste your cancellation") < app.indexOf("Honest expectation first"));
  assert.match(app, /pt-6 pb-10/);
  // Family minimal shell + recovery.
  assert.match(app, /view !== "family" \? <aside/);
  assert.match(app, /view !== "family" \? <footer/);
  assert.match(delayed, /Recover your family link/);
  assert.match(delayed, /Paste the complete family link/);
  assert.match(delayed, /No login and no PNR are needed/);
  // Fictional examples, login recovery/placeholder.
  assert.doesNotMatch(app + delayed, /6E-2134|6E2134/);
  assert.match(app, /XX-0000/);
  assert.match(app, /placeholder="Enter your password"/);
  assert.doesNotMatch(app, /placeholder="••••••••"/);
  assert.match(app, /Forgot password\?/);
  // Exact deadline dates, no bare SOON.
  assert.match(dash, /Coming up/);
  assert.match(dash, /no exact date yet/);
  assert.doesNotMatch(dash, /\{step\.urgency\}/);
  assert.match(app, /Checked against the cited CAR text on 13 Dec 2026/);
  assert.match(app, /Independent guidance, not legal advice/);
});

test("privacy: account cases never leak via stored token or cache across accounts", async () => {
  const app = read("../client/src/App.tsx");
  // Signed-in saves must not persist the bearer token in localStorage.
  assert.match(app, /if \(account\.data\?\.user\) forgetCaseToken\(r\.id\);/);
  // Identity change drops private caches + in-memory case/draft state.
  assert.match(app, /prevIdentity\.current !== identity/);
  assert.match(app, /removeQueries\(\{ queryKey: \[key\] \}\)/);
  assert.match(app, /localStorage\.removeItem\("fogrescue-check-draft"\)/);
  // Logout/delete clear the whole query cache.
  assert.match(app, /await authCall\("\/auth\/logout", \{\}\); queryClient\.clear\(\);/);
  assert.doesNotMatch(app, /anyone using this same browser can open your cases/);
});
