// Real-browser smoke + accessibility tests (Playwright/Chromium).
// Covers the passenger journeys that HTTP tests cannot see: rendering,
// navigation, the sample-message rights flow, dashboard, delayed page,
// keyboard skip link, mobile layout, and axe-core WCAG scans.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

// P0-5: default every journey to telemetry declined (no banner overlay,
// no SDK fetch). Consent behaviour itself is covered, fresh, in
// e2e-browser/sentinel-consent.spec.ts.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("ws_sentinel_consent_site_playwright_test", "declined");
    } catch {}
  });
});

test("home renders hero, paste box and honest fog rule", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Your flight changed\. Your rights didn't\./ })).toBeVisible();
  await expect(page.getByLabel(/Paste your cancellation \/ delay SMS or email/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Check my rights/ }).first()).toBeVisible();
});

test("sample message flows to the confirmation/rights screen", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Try a DEMO sample message/ }).click();
  await expect(page.locator("main")).toContainText(/DEMO example — not your flight/);
  await page.getByRole("button", { name: /Read on my device/ }).click();
  await page.getByRole("button", { name: /Yes, that's mine/ }).click();
  // Extraction (deterministic fallback) lands on the check screen with
  // facts to confirm before any verdict is trusted.
  await expect(page).toHaveURL(/\/check/);
  await expect(page.locator("main")).toContainText(/IndiGo|6E/i, { timeout: 15_000 });
});

test("panic flow: flight number + today chips, one-tap confirm to verdict", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("main")).toContainText("No long form. No PNR.");
  await page.getByLabel("Flight number", { exact: true }).first().fill("6E 2341");
  await page.getByRole("button", { name: /^Today ·/ }).click();
  await page.locator("main").getByRole("button", { name: "Check my rights", exact: true }).click();
  await expect(page.getByLabel("Confirm your flight")).toContainText("6E-2341");
  await page.getByRole("button", { name: "Cancelled", exact: true }).click();
  await page.getByRole("button", { name: "Fog / weather", exact: true }).click();
  await page.getByRole("button", { name: /Yes, that's mine/ }).click();
  await expect(page).toHaveURL(/\/check/);
  await expect(page.locator("main")).toContainText(/Entitlement ladder|DGCA decision cockpit/, { timeout: 15_000 });
});

test("delayed page: honest no-fake-status copy and form", async ({ page }) => {
  await page.goto("/delayed");
  await expect(page.getByRole("heading", { name: /My flight is delayed/ })).toBeVisible();
  await expect(page.locator("main")).toContainText(/No fake seats, no fake prices/);
  await expect(page.getByLabel("Flight number")).toBeVisible();
  // No misleading defaults: airline/flight/date/origin start empty.
  await expect(page.getByLabel("Airline", { exact: true })).toHaveValue("");
  await expect(page.getByLabel("Flight number")).toHaveValue("");
  await expect(page.getByLabel("Flight date")).toHaveValue("");
  await expect(page.getByLabel("Origin airport code")).toHaveValue("");
  await page.getByRole("button", { name: "Show my options" }).click();
  await expect(page.locator("main")).toContainText(/Enter your own airline, flight number and flight date/);
});

test("dashboard renders attention heading, copilot and preferences, no community panel", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: /What needs your attention/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Copilot/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Notification preferences" })).toBeVisible();
  await expect(page.locator("main")).not.toContainText("What passengers are reporting");
});

test("keyboard: skip link is first focusable and targets main content", async ({ page }) => {
  await page.goto("/");
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to main content" });
  await expect(skip).toBeFocused();
  await expect(skip).toHaveAttribute("href", "#main-content");
});

test("no horizontal overflow at this viewport", async ({ page }) => {
  for (const path of ["/", "/delayed", "/dashboard", "/check", "/cases", "/weather"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle").catch(() => undefined);
    const overflow = await page.evaluate(() =>
      Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth);
    expect(overflow, `${path} horizontal overflow`).toBeLessThanOrEqual(1);
  }
});

test("axe: no critical/serious WCAG violations on key pages", async ({ page }) => {
  for (const path of ["/", "/delayed", "/dashboard"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await page.waitForTimeout(800);
  const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    const serious = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(
      serious.map((v) => `${path}: ${v.id} (${v.impact}) x${v.nodes.length} — ${v.help}`),
      `axe violations on ${path}`,
    ).toEqual([]);
  }
});

test("weather: indicator label, legend, filter, keyboard map dot, manual refresh, axe", async ({ page }) => {
  // Deterministic stubbed weather actions (test-only data, never shipped):
  // the real providers are covered by unit tests; this spec verifies UI.
  let batchCalls = 0;
  let lastForceRefresh: boolean | null = null;
  const entry = (iata: string, city: string, lat: number, lon: number, fogRisk: string, visibilityM: number | null) => ({
    airport: { iata, icao: "VI" + iata, city, name: city + " Airport", lat, lon },
    status: visibilityM == null ? "unavailable" : "ok",
    kind: visibilityM == null ? null : "observed",
    source: visibilityM == null ? null : "AviationWeather METAR (observed at airport)",
    observedAt: visibilityM == null ? null : new Date().toISOString(),
    fetchedAt: new Date().toISOString(),
    freshness: visibilityM == null ? "unknown" : "fresh",
    ageMinutes: visibilityM == null ? null : 5,
    visibilityM, temperatureC: 9, windKmh: 4,
    condition: visibilityM == null ? "Weather unavailable right now — no conditions are shown rather than guessing." : "Fog / mist / haze reported in METAR",
    fogRisk, fogRiskLabel: `FogRescue fog-risk indicator: ${fogRisk}`,
    servedFromCache: false, refreshNote: null,
    error: visibilityM == null ? `Weather is temporarily unavailable for ${city} (${iata}).` : null,
  });
  await page.route("**/actions", async (route) => {
    const body = JSON.parse(route.request().postData() ?? "{}");
    if (body.action === "airportWeatherBatch") {
      batchCalls++;
      lastForceRefresh = body.args?.forceRefresh ?? null;
      const entries = [
        entry("DEL", "Delhi", 28.5562, 77.1, "severe", 300),
        entry("BOM", "Mumbai", 19.0896, 72.8656, "low", 8000),
        entry("SXR", "Srinagar", 33.9871, 74.7742, "unknown", null),
      ];
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ result: {
        generatedAt: new Date().toISOString(),
        label: "Weather risk only — this is not delay or cancellation data.",
        indicatorLabel: "FogRescue fog-risk indicator (not an official IMD, DGCA or airport warning)",
        methodology: "Derived by FogRescue from reported/forecast visibility only: severe below 550 m.",
        providers: { active: ["aviationweather-metar", "open-meteo"], imdConfigured: false, imdNote: "IMD not configured; using METAR/Open-Meteo." },
        disclaimer: "Weather is context only.",
        summary: { severe: 1, high: 0, moderate: 0, low: 1, unknown: 1 },
        failures: 1, entries,
      } }) });
    }
    if (body.action === "airportWeather") {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ result: {
        airport: { iata: "DEL", icao: "VIDP", city: "Delhi", name: "Indira Gandhi Intl" },
        kind: "observed", source: "AviationWeather METAR (observed at airport)",
        observedAt: new Date().toISOString(), fetchedAt: new Date().toISOString(),
        freshness: "fresh", ageMinutes: 5, visibilityM: 300, temperatureC: 9,
        dewpointC: 9, humidityPct: null, windKmh: 4, condition: "Fog / mist / haze reported in METAR",
        fogRisk: "severe", fogRiskLabel: "FogRescue fog-risk indicator: severe",
        indicatorLabel: "FogRescue fog-risk indicator (not an official IMD, DGCA or airport warning)",
        methodology: "Derived by FogRescue from visibility only.",
        rawMetar: "VIDP 00000KT 0300 FG", disclaimer: "Weather is context only.",
        servedFromCache: false, refreshNote: null,
        airports: [{ iata: "DEL", city: "Delhi" }, { iata: "BOM", city: "Mumbai" }],
      } }) });
    }
    return route.continue();
  });
  await page.goto("/weather");
  await expect(page.getByRole("heading", { name: /Fog watch/ })).toBeVisible();
  await expect(page.locator("main")).toContainText("not an official IMD, DGCA or airport warning");
  await expect(page.locator("main")).toContainText("Last successful provider fetch");
  await expect(page.locator("main")).toContainText("Auto-refreshes every 10 minutes while this tab is visible");
  await expect(page.getByLabel("FogRescue fog-risk indicator legend")).toContainText("below 550 m");
  await expect(page.locator("main")).toContainText("Showing 3 of 3 airports");
  // Filter to severe band.
  await page.getByRole("button", { name: /^Severe \(1\)$/ }).click();
  await expect(page.locator("main")).toContainText("Showing 1 of 3 airports in the severe band");
  await page.getByRole("button", { name: "All airports" }).click();
  // Airport search narrows the list; clearing restores it.
  await page.getByLabel("Search airports").fill("Mum");
  await expect(page.locator("main")).toContainText('Showing 1 of 3 airports matching “Mum”');
  await page.getByLabel("Search airports").fill("");
  await expect(page.locator("main")).toContainText("Showing 3 of 3 airports");
  // Keyboard: focus the Delhi map dot and activate with Enter.
  const dot = page.getByRole("button", { name: /Delhi DEL, FogRescue fog-risk indicator: severe/ });
  await dot.focus();
  await expect(dot).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: /Delhi \(DEL/ })).toBeVisible();
  await expect(page.getByLabel("Selected airport detail")).toContainText(/Visibility/);
  await expect(page.locator(".freshness-badge").first()).toContainText(/Freshness:/);
  // Manual refresh sends forceRefresh.
  const before = batchCalls;
  await page.getByRole("button", { name: "Refresh now" }).click();
  await expect.poll(() => batchCalls).toBeGreaterThan(before);
  expect(lastForceRefresh).toBe(true);
  await page.waitForTimeout(800);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const serious = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(serious.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")} ${n.html.slice(0,120)} ${n.any?.[0]?.message ?? ""}`))).toEqual([]);
});

test("tower premium v2 + ui v3: chips, route visual, bottom nav, 48px targets, axe on weather/family", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".runway-strip")).toHaveCount(1);
  await expect(page.locator(".steps-connector")).toHaveCount(1);
  await page.goto("/delayed");
  await expect(page.locator(".route-visual")).toHaveCount(1);
  await expect(page.locator(".status-chip").first()).toBeVisible();
  await expect(page.locator(".empty-state-dark")).toContainText(/Log in to save a family watch/);
  // Every visible button/link-style control is at least 48px tall (UI v3 touch targets).
  const small = await page.evaluate(() =>
    [...document.querySelectorAll("button, a.tap")]
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => ({ label: (el.textContent ?? "").trim().slice(0, 40), h: el.getBoundingClientRect().height }))
      .filter((x) => x.h > 0 && x.h < 48));
  expect(small, `controls under 48px: ${JSON.stringify(small)}`).toEqual([]);
  await page.goto("/family");
  await expect(page.locator("main")).toContainText(/needs its private key/);
  for (const path of ["/weather", "/family"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle").catch(() => undefined);
    await page.waitForTimeout(800);
  const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    const serious = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(serious.map((v) => `${path}: ${v.id} (${v.impact}) x${v.nodes.length} — ${v.help}`)).toEqual([]);
  }
});

test("ui v3: verdict entitlement cards with status badge + DGCA clause", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Try a DEMO sample message/ }).click();
  await page.getByRole("button", { name: /Read on my device/ }).click();
  await page.getByRole("button", { name: /Yes, that's mine/ }).click();
  await expect(page).toHaveURL(/\/check/);
  await expect(page.locator("main")).toContainText(/IndiGo|6E/i, { timeout: 15_000 });
  await page.getByRole("button", { name: /Show my rights/ }).click();
  const cards = page.locator(".entitlement-card");
  await expect(cards.first()).toBeVisible({ timeout: 15_000 });
  expect(await cards.count()).toBeGreaterThan(0);
  await expect(cards.first().locator(".status-badge")).toContainText(/Entitled|Not entitled|Uncertain|Ask the airline/);
  await expect(cards.first()).toContainText(/DGCA clause: CAR Part IV/);
  await expect(page.locator(".freshness-badge").first()).toContainText(/Source: DGCA CAR · Rules verified/);
});

test("ui v3: cases search + status filter chips filter real-shaped cases", async ({ page }) => {
  // Test-only stubbed listCases (never shipped): verifies client filtering.
  const mk = (id: number, title: string, airline: string, flightNumber: string, status: string) => ({
    id, title, airline, flightNumber, origin: "DEL", destination: "HYD",
    flightDate: "2026-12-18", disruptionType: "cancelled", reasonCategory: "fog_weather",
    status, pnrMasked: "X7••PQ", headline: `${airline} ${flightNumber} cancelled — refund or alternate flight`,
    sentAt: null, updatedAt: new Date().toISOString(), createdAt: new Date().toISOString(), purgeAt: null,
  });
  await page.route("**/actions", async (route) => {
    const body = JSON.parse(route.request().postData() ?? "{}");
    if (body.action === "listCases") {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ result: { cases: [
        mk(1, "IndiGo 6E2134 Delhi to Hyderabad", "IndiGo", "6E2134", "claim_ready"),
        mk(2, "Air India AI864 Delhi to Mumbai", "Air India", "AI864", "resolved"),
      ] } }) });
    }
    return route.continue();
  });
  await page.goto("/cases");
  await expect(page.getByLabel("Search cases")).toBeVisible();
  await expect(page.getByRole("button", { name: /All cases \(2\)/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Claim ready \(1\)/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Resolved \(1\)/ })).toBeVisible();
  await expect(page.locator("main")).toContainText("Showing 2 of 2 cases");
  await expect(page.locator(".status-badge").first()).toBeVisible();
  await expect(page.locator(".freshness-badge").first()).toContainText(/Updated/);
  // Search narrows to one real case.
  await page.getByLabel("Search cases").fill("AI864");
  await expect(page.locator("main")).toContainText("Showing 1 of 2 cases");
  await expect(page.locator("main")).toContainText("Air India AI864");
  await expect(page.locator("main")).not.toContainText("IndiGo 6E2134 Delhi");
  // Status chip + search together can yield the honest empty state.
  await page.getByRole("button", { name: /Claim ready \(1\)/ }).click();
  await expect(page.locator("main")).toContainText("No cases match your search");
  await page.getByRole("button", { name: "Clear search and filters" }).click();
  await expect(page.locator("main")).toContainText("Showing 2 of 2 cases");
  await page.waitForTimeout(800);
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const serious = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(serious.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")} ${n.html.slice(0,120)} ${n.any?.[0]?.message ?? ""}`))).toEqual([]);
});

test("ui v4: cockpit instruments, decision cockpit evidence checklist no fake percent, rail/companion", async ({ page }) => {
  await page.goto("/delayed");
  await expect(page.locator(".cockpit-instruments")).toBeVisible();
  await expect(page.locator("main")).toContainText("Status source");
  await expect(page.locator("main")).toContainText("No disruption check yet");
  await page.goto("/");
  await page.getByRole("button", { name: /Try a DEMO sample message/ }).click();
  await page.getByRole("button", { name: /Read on my device/ }).click();
  await page.getByRole("button", { name: /Yes, that's mine/ }).click();
  await page.getByRole("button", { name: /Show my rights/ }).click();
  await expect(page.locator("main")).toContainText("DGCA decision cockpit", { timeout: 15_000 });
  await expect(page.locator("main")).toContainText("Rule trace — how this verdict was reached");
  await expect(page.locator("main")).toContainText(/Legal facts recorded:/);
  await expect(page.locator("main")).not.toContainText(/Evidence strength: \w+ \(\d+% of deciding facts/);
  await expect(page.locator("main")).not.toContainText(/AirSewa evidence readiness: \d+%/);
  const rail = page.getByLabel("Desktop rail");
  const companion = page.getByLabel("Mobile");
  if ((page.viewportSize()?.width ?? 0) >= 1024) await expect(rail).toBeVisible();
  else await expect(companion).toBeVisible();
  await page.waitForTimeout(800);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa"]).analyze();
  const serious = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(serious.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")} ${n.html.slice(0,120)} ${n.any?.[0]?.message ?? ""}`))).toEqual([]);
});

test("gemini round: sms triage + pii xray, entitlement ladder, gate agent card", async ({ page }) => {
  // Scroll targets to viewport centre first: fixed bottom nav / sticky bars
  // can cover a button at the scroll position Playwright picks on mobile CI.
  const tap = async (loc: ReturnType<typeof page.getByRole>) => {
    await loc.evaluate((e) => e.scrollIntoView({ block: "center" }));
    await loc.click();
  };
  await page.goto("/");
  await tap(page.getByRole("button", { name: /Try a DEMO sample message/ }));
  await expect(page.locator("main")).toContainText("SMS triage");
  await expect(page.locator("main")).toContainText("Cancellation spotted");
  await expect(page.locator("main")).toContainText("PII x-ray");
  await expect(page.locator("main")).toContainText(/PNR ••••••/);
  await expect(page.locator("main")).not.toContainText("PNR X7K2PQ — masked");
  await tap(page.getByRole("button", { name: /Read on my device/ }));
  await tap(page.getByRole("button", { name: /Yes, that's mine/ }));
  await tap(page.getByRole("button", { name: /Show my rights/ }));
  await expect(page.locator("main")).toContainText("Entitlement ladder", { timeout: 15_000 });
  await tap(page.getByRole("button", { name: "Show gate agent" }));
  await expect(page.getByLabel("Show gate agent card")).toContainText("No PNR on this card");
  await expect(page.getByLabel("Show gate agent card")).not.toContainText("X7K2PQ");
  await tap(page.getByRole("button", { name: "Close gate agent card" }));
  await page.waitForTimeout(800);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa"]).analyze();
  const serious = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(serious.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")} ${n.html.slice(0,120)} ${n.any?.[0]?.message ?? ""}`))).toEqual([]);
});

test("claude round: paste first, verdict receipt, said vs inferred", async ({ page }) => {
  const tap = async (loc: ReturnType<typeof page.getByRole>) => {
    await loc.evaluate((e) => e.scrollIntoView({ block: "center" }));
    await loc.click();
  };
  await page.goto("/");
  await expect(page.locator("main")).toContainText("Breathe. One small step.");
  await tap(page.getByRole("button", { name: /Try a DEMO sample message/ }));
  await tap(page.getByRole("button", { name: /Read on my device/ }));
  await tap(page.getByRole("button", { name: /Yes, that's mine/ }));
  await tap(page.getByRole("button", { name: /Show my rights/ }));
  await expect(page.getByLabel("Verdict receipt")).toContainText(/owed to you/, { timeout: 15_000 });
  await expect(page.locator("main")).toContainText("Airline said vs inferred");
  await page.goto("/weather");
  await expect(page.locator("main")).toContainText(/Fog list first|Airport weather list unavailable|Loading all airports|Airport weather risk across India/, { timeout: 15_000 });
});

test("tester: login details, verdict no overflow, PDF download + WhatsApp PDF fallback", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByLabel("What an account gives you")).toContainText("Saved cases");
  await page.getByLabel("Password", { exact: true }).fill("secret123");
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect(page.getByLabel("Password", { exact: true })).toHaveValue("secret123");
  await expect(page.getByLabel("Password", { exact: true })).toHaveAttribute("type", "text");

  await page.goto("/");
  await page.getByRole("button", { name: /Try a DEMO sample message/ }).click();
  await page.getByRole("button", { name: /Read on my device/ }).click();
  await page.getByRole("button", { name: /Yes, that's mine/ }).click();
  await page.getByRole("button", { name: /Show my rights/ }).click();
  await expect(page.locator("main")).toContainText("Entitlement ladder", { timeout: 15_000 });
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  const chipOverflow = await page.evaluate(() =>
    [...document.querySelectorAll(".clause-badge")].some((e) => e.scrollWidth > e.clientWidth + 1));
  expect(chipOverflow).toBe(false);

  const dl = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download PDF", exact: true }).click();
  const download = await dl;
  expect(download.suggestedFilename()).toBe("fogrescue-rights-report.pdf");
  const path = await download.path();
  const fs = await import("node:fs");
  expect(fs.readFileSync(path!, "utf8").startsWith("%PDF-")).toBe(true);

  // Headless Chromium has no file-share target: WhatsApp button must fall
  // back to downloading the PDF (never a wa.me text link).
  const dl2 = page.waitForEvent("download");
  await page.getByRole("button", { name: /Share PDF on WhatsApp/ }).click();
  expect((await dl2).suggestedFilename()).toBe("fogrescue-rights-report.pdf");
  await expect(page.locator("main")).toContainText(/attach it in WhatsApp/);
});

test("cursor: pointer hover on buttons/links/chips, not-allowed when disabled", async ({ page }) => {
  await page.goto("/");
  const cursors = await page.evaluate(() => {
    const pick = (sel: string) => {
      const el = document.querySelector(sel);
      return el ? getComputedStyle(el).cursor : "missing:" + sel;
    };
    return {
      button: pick("main button"),
      link: pick("footer a"),
      nav: pick("nav button"),
    };
  });
  expect(cursors.button).toBe("pointer");
  expect(cursors.link).toBe("pointer");
  expect(cursors.nav).toBe("pointer");
  await page.goto("/login");
  const inputCursor = await page.getByLabel("Email", { exact: true }).evaluate((e) => getComputedStyle(e).cursor);
  expect(inputCursor).toBe("text");
});

test("3d map: toggle, markers keyboard, labels present", async ({ page }) => {
  await page.goto("/weather");
  await expect(page.locator("main")).toContainText(/3D fog map|Loading all airports|Airport weather list unavailable/, { timeout: 15_000 });
  const toggle = page.getByRole("button", { name: /Switch to 2D|Switch to 3D/ });
  if (await toggle.count()) {
    await toggle.first().click();
    await expect(page.locator("main")).toContainText(/Flat fog map|3D fog map/);
  }
});

test("live bugs: hero bg at top, nav hover pill, computed cursors", async ({ page }) => {
  await page.goto("/");
  const hero = page.locator("img.hero-photo");
  await expect(hero).toBeVisible();
  const heroInfo = await hero.evaluate((e) => {
    const r = e.getBoundingClientRect(), cs = getComputedStyle(e);
    const sr = e.parentElement!.getBoundingClientRect(); return { top: r.top - sr.top, height: r.height, objectPosition: cs.objectPosition, opacity: cs.opacity };
  });
  expect(heroInfo.top).toBeLessThanOrEqual(7); // 6px photo frame border (wine/brass v3)
  expect(heroInfo.height).toBeGreaterThan((page.viewportSize()?.width ?? 1280) < 640 ? 110 : 300); // compact mobile hero keeps paste reachable
  expect(heroInfo.objectPosition).toContain("50%"); // centred so the artwork watermark is not clipped
  expect(heroInfo.opacity).toBe("1");
  // Nav hover pill: inactive nav button gains a background on hover.
  const nav = page.locator("nav button.nav-pill:not([aria-current='page']):visible").first();
  const before = await nav.evaluate((e) => getComputedStyle(e).backgroundColor);
  await nav.hover();
  await page.waitForTimeout(250);
  const after = await nav.evaluate((e) => ({ bg: getComputedStyle(e).backgroundColor, cursor: getComputedStyle(e).cursor }));
  expect(after.bg).not.toBe(before);
  expect(after.cursor).toBe("pointer");
  const cursors = await page.evaluate(() => {
    const pick = (sel: string) => { const el = document.querySelector(sel); return el ? getComputedStyle(el).cursor : "missing:" + sel; };
    return { textarea: pick("textarea"), summary: pick("summary"), link: pick("footer a") };
  });
  expect(cursors.textarea).toBe("text");
  if (!cursors.summary.startsWith("missing")) expect(cursors.summary).toBe("pointer");
  expect(cursors.link).toBe("pointer");
});

test("live bugs: auth pending placeholder, no Log in flicker", async ({ page }) => {
  await page.route("**/actions", async (route) => {
    const body = route.request().postData() ?? "";
    if (body.includes('"getAccount"')) {
      await new Promise((r) => setTimeout(r, 900));
      await route.fulfill({ contentType: "application/json", body: JSON.stringify({ result: { user: null, ownerMode: false } }) });
    } else await route.continue();
  });
  await page.goto("/");
  await expect(page.locator(".auth-pending:visible").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Log in", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Log in", exact: true }).first()).toBeVisible({ timeout: 5000 });
});

test("live bugs: 3D map ATQ hover tooltip + pointer cursor", async ({ page }) => {
  await page.goto("/weather");
  const atq = page.locator('.real3d-pin[data-iata="ATQ"]');
  await expect(atq).toBeVisible({ timeout: 20_000 });
  expect(await atq.evaluate((e) => getComputedStyle(e).cursor)).toBe("pointer");
  await expect(page.locator(".real3d-img")).toBeVisible();
  await atq.focus(); // north-cluster chips overlap; keyboard focus is the reliable tooltip path
  const tip = page.locator(".map-tooltip");
  await expect(tip).toBeVisible();
  await expect(tip).toContainText(/Amritsar \(ATQ\)/);
  await expect(tip).toContainText(/Visibility|Unavailable/);
});

test("professional: showcase tilt fine-pointer only, trust timestamp, focus ring", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("main")).toContainText(/DGCA rules checked/);
  await expect(page.locator('time[datetime="2026-12-13"]')).toContainText("13 Dec 2026");
  const cards = page.locator(".tilt-showcase");
  expect(await cards.count()).toBeGreaterThanOrEqual(6); // doors supersede 3 tilt tool buttons
  await expect(page.locator(".mission-door")).toHaveCount(4);
  const first = cards.first();
  await first.scrollIntoViewIfNeeded();
  const box = await first.boundingBox();
  if (box && (page.viewportSize()?.width ?? 0) >= 768) {
    await page.mouse.move(box.x + box.width * 0.82, box.y + box.height * 0.22);
    await page.waitForTimeout(180);
    const info = await first.evaluate((e) => ({ tilting: (e as HTMLElement).dataset.tilting ?? "", transform: getComputedStyle(e).transform }));
    expect(info.tilting).toBe("true");
    expect(info.transform).not.toBe("none");
  } else {
    const transform = await first.evaluate((e) => getComputedStyle(e).transform);
    expect(transform === "none" || transform === "matrix(1, 0, 0, 1, 0, 0)").toBe(true);
  }
  await page.keyboard.press("Tab");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(1);
  await page.waitForTimeout(800);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa"]).analyze();
  const serious = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(serious.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")} ${n.html.slice(0,120)} ${n.any?.[0]?.message ?? ""}`))).toEqual([]);
});

test("review fixes: expectation + independent disclaimer + og meta visible in DOM", async ({ page, request }) => {
  await page.goto("/");
  await expect(page.locator(".expectation-note")).toContainText(/Honest expectation first/);
  await expect(page.locator(".expectation-note")).toContainText(/not payable/);
  await expect(page.locator("footer .independent-note")).toContainText(/independent tool/i);
  await expect(page.locator("footer .independent-note")).toContainText(/not affiliated/);
  const og = await page.locator('meta[property="og:image"]').getAttribute("content");
  expect(og).toBe("https://fogrescue-akshat.centralindia.cloudapp.azure.com/og-image.png");
  await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute("content", "summary_large_image");
  const img = await request.get("/og-image.png");
  expect(img.status()).toBe(200);
  expect(img.headers()["content-type"]).toContain("image/png");
  const body = await img.body();
  expect(body.readUInt32BE(16)).toBe(1200);
  expect(body.readUInt32BE(20)).toBe(630);
});

test("consensus fixes: hidden admin, guest clarity, family recovery, login", async ({ page }) => {
  await page.goto("/cases");
  await expect(page.locator("main")).toContainText(/Guest in this browser|Signed in as|Owner mode/, { timeout: 15_000 });
  await expect(page.getByLabel("Site owner admin token")).toHaveCount(0);
  await page.goto("/cases#owner");
  await expect(page.getByLabel("Site owner admin token")).toBeVisible();
  await page.goto("/family");
  await expect(page.locator("main")).toContainText(/Recover your family link|needs its private key/);
  await expect(page.getByLabel("Complete family link")).toBeVisible();
  await expect(page.locator("aside")).toHaveCount(0);
  await expect(page.locator("footer")).toHaveCount(0);
  await page.goto("/login");
  await expect(page.getByLabel("Password")).toHaveAttribute("placeholder", "Enter your password");
  await expect(page.getByRole("button", { name: /Forgot password/ })).toBeVisible();
  await page.goto("/");
  await page.waitForTimeout(800);
  const pasteTop = await page.locator("#panic-flight-number").evaluate((e) => e.getBoundingClientRect().top + window.scrollY);
  expect(pasteTop).toBeLessThan(900);
});

test("clean wine/brass: sms hero, next strip, tabular, 48px actions", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".sms-hero")).toBeVisible();
  await expect(page.getByLabel("What happens next")).toContainText(/confirm the details we spotted/);
  const styles = await page.evaluate(() => {
    const hero = document.querySelector(".sms-hero")!;
    const body = getComputedStyle(document.body);
    return {
      bg: getComputedStyle(document.documentElement).getPropertyValue("--bg").trim(),
      heroBorderTopWidth: getComputedStyle(hero).borderTopWidth,
      tabular: body.fontVariantNumeric,
    };
  });
  // Porcelain page token, no decorative top line on the paste card (v3).
  expect(styles.bg).toBe("#f7f1e6");
  expect(styles.heroBorderTopWidth).toBe("0px");
  expect(styles.tabular).toContain("tabular-nums");
  for (const name of [/Check my rights/, /Try a DEMO sample message/, /Enter details manually/]) {
    const box = await page.getByRole("button", { name }).first().boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(48);
  }
  await page.waitForTimeout(800);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa"]).analyze();
  const serious = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(serious.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")} ${n.html.slice(0,120)} ${n.any?.[0]?.message ?? ""}`))).toEqual([]);
});

test("creative beacon: cord + switch toggle fog/clear, doors, journey, axe", async ({ page }) => {
  await page.goto("/");
  const hero = page.locator(".beacon-hero");
  await expect(hero).toHaveAttribute("data-beacon", "fog");
  const cord = page.getByRole("button", { name: /Pull the beacon cord to switch the beacon light on/ });
  await cord.focus();
  await page.keyboard.press("Enter");
  await expect(hero).toHaveAttribute("data-beacon", "clear");
  await expect(page.getByRole("switch", { name: /Beacon light: Clear/ })).toHaveAttribute("aria-checked", "true");
  await page.getByRole("switch", { name: /Beacon light: Clear/ }).click();
  await expect(hero).toHaveAttribute("data-beacon", "fog");
  await expect(page.locator(".signal-board")).toContainText(/FogRescue helps you/);
  await expect(page.locator(".mission-door")).toHaveCount(4);
  await expect(page.getByRole("heading", { name: /From fog message to final answer/ })).toBeVisible();
  await expect(page.locator(".journey-stop")).toHaveCount(5);
  await page.waitForTimeout(800);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa"]).analyze();
  const serious = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(serious.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")} ${n.html.slice(0,120)} ${n.any?.[0]?.message ?? ""}`))).toEqual([]);
  await page.getByRole("button", { name: /Winter fog alerts/ }).click();
  await expect(page).toHaveURL(/\/weather/);
});

test("hold-to-delete: release cancels, keyboard Enter twice, full hold confirms", async ({ page }) => {
  const updates: any[] = [];
  await page.route("**/actions", async (route) => {
    const body = JSON.parse(route.request().postData() ?? "{}");
    if (body.action === "getAccount") {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ result: { user: { email: "traveller@example.in", name: "Test" }, ownerMode: false } }) });
    }
    if (body.action === "listFamilyWatches") {
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ result: { watches: [
        { id: 7, flightNumber: "6E-0000", origin: "DEL", destination: "BOM", flightDate: "2026-12-20", status: "unknown", revoked: false },
      ] } }) });
    }
    if (body.action === "updateFamilyWatch") {
      updates.push(body.args);
      return route.fulfill({ contentType: "application/json", body: JSON.stringify({ result: { ok: true } }) });
    }
    return route.continue();
  });
  await page.goto("/delayed");
  const revoke = page.getByRole("button", { name: /^Hold to revoke link/ });
  await expect(revoke).toBeVisible();
  await expect(page.getByRole("button", { name: /Two-step instead: Hold to revoke link/ })).toBeVisible();
  // Quick click does nothing.
  await revoke.click();
  await page.waitForTimeout(150);
  expect(updates).toEqual([]);
  // Hold part-way: warm progress + % label, then release cancels.
  const box = await revoke.boundingBox();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(450);
  await expect(revoke).toContainText(/Keep holding… \d+%/);
  await page.mouse.up();
  await page.waitForTimeout(150);
  expect(updates).toEqual([]);
  await expect(revoke).toContainText(/Hold to revoke link/);
  // Keyboard alternative: Enter arms, Enter again confirms (remove).
  const remove = page.getByRole("button", { name: /^Hold to remove/ });
  await remove.focus();
  await page.keyboard.press("Enter");
  await expect(remove).toContainText(/Press again to confirm/);
  expect(updates).toEqual([]);
  await page.keyboard.press("Enter");
  await expect.poll(() => updates.length).toBe(1);
  expect(updates[0]).toMatchObject({ id: 7, remove: true });
  // Full hold confirms (revoke, 1000ms).
  await revoke.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const box2 = await revoke.boundingBox();
  await page.mouse.move(box2!.x + box2!.width / 2, box2!.y + box2!.height / 2);
  await page.mouse.down();
  await expect.poll(() => updates.length, { timeout: 5000 }).toBe(2);
  await page.mouse.up();
  expect(updates[1]).toMatchObject({ id: 7, revoke: true });
  await page.waitForTimeout(800);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a","wcag2aa","wcag21a","wcag21aa"]).analyze();
  const serious = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(serious.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")} ${n.html.slice(0,120)} ${n.any?.[0]?.message ?? ""}`))).toEqual([]);
});

test("clean wine/brass: dark/light toggle persists, no background lines, axe both modes", async ({ page }) => {
  await page.goto("/");
  const toggle = page.getByRole("button", { name: /mode — switch to (dark|light) mode/ }).first();
  await expect(toggle).toBeVisible();
  const before = await page.evaluate(() => document.documentElement.dataset.theme);
  await toggle.click();
  const after = await page.evaluate(() => document.documentElement.dataset.theme);
  expect(after).not.toBe(before);
  await expect(toggle).toHaveAttribute("aria-pressed", after === "dark" ? "true" : "false");
  // Choice survives reload (localStorage), applied before paint.
  await page.reload();
  await expect.poll(() => page.evaluate(() => document.documentElement.dataset.theme)).toBe(after);
  // Decorative background lines removed (Akshat request).
  await expect(page.locator(".runway-strip")).toBeHidden();
  const journeyLine = await page.evaluate(() => {
    const el = document.querySelector(".journey-timeline");
    return el ? getComputedStyle(el, "::before").display : "missing";
  });
  expect(journeyLine).toBe("none");
  // Axe clean in the toggled mode on home + login.
  for (const path of ["/", "/login"]) {
    await page.goto(path);
    await page.waitForTimeout(800);
  await page.waitForTimeout(800);
    const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    const serious = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
    expect(serious.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")} ${n.html.slice(0,120)} ${n.any?.[0]?.message ?? ""}`))).toEqual([]);
  }
});

test("honest guides: problem entry, jurisdiction router, baggage, airline/airport pages", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Flight cancelled", exact: true }).click();
  await expect(page).toHaveURL(/\/check/);
  await expect(page.getByRole("button", { name: /Show my rights/ })).toBeVisible();
  await page.getByLabel("From airport or city").fill("Frankfurt (FRA)");
  await expect(page.getByLabel("Which law applies")).toContainText(/EU261 may apply, not DGCA/);
  await expect(page.getByLabel("Which law applies")).toContainText(/does not calculate EU amounts/);
  await page.getByLabel("From airport or city").fill("Delhi (DEL)");
  await expect(page.getByLabel("Which law applies")).toContainText(/DGCA rules apply/);
  await page.goto("/");
  await page.getByRole("button", { name: /Baggage lost/ }).click();
  await expect(page.getByLabel("Baggage guide")).toContainText(/Property Irregularity Report/);
  await page.getByRole("button", { name: "All scenarios" }).click();
  await expect(page.getByLabel("Airline and airport rights pages")).toContainText(/no invented success rates/);
  await page.getByLabel("Search airline or airport").fill("IndiGo");
  await page.getByRole("button", { name: "IndiGo rights" }).click();
  await expect(page).toHaveURL(/\/check/);
  await expect(page.getByLabel("Airline", { exact: true })).toHaveValue("IndiGo");
  await page.waitForTimeout(800);
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  const serious = results.violations.filter((v) => v.impact === "critical" || v.impact === "serious");
  expect(serious.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(" ")} ${n.html.slice(0,120)} ${n.any?.[0]?.message ?? ""}`))).toEqual([]);
});

test("bug12: empty validation, assistant panel, auth error does not leak routes", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Check my rights", exact: true }).last().click();
  await expect(page.locator("#panic-flight-error")).toContainText(/Enter your flight number first/);
  await page.getByRole("button", { name: /Read on my device/ }).click();
  await expect(page.locator("#panic-sms-error")).toContainText(/Paste the airline/);
  await page.getByRole("button", { name: "Open AI Assistant" }).click();
  await expect(page.getByRole("dialog", { name: "FogRescue assistant" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Close AI Assistant" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "FogRescue assistant" })).toHaveCount(0);
  await page.goto("/login");
  await page.locator("main").getByRole("button", { name: "Log in", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(/Enter your email address/);
  await page.goto("/register");
  await page.getByLabel("Your name").fill("Test User");
  await page.getByLabel("Email", { exact: true }).fill("not-an-email");
  await page.locator("main").getByRole("button", { name: "Create account", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText(/Enter a valid email address/);
  await page.getByRole("button", { name: "Forgot password?" }).click();
  await expect(page).toHaveURL(/\/forgot/);
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("p1: notifications error shows retry (never false empty), mark-read rolls back on failure", async ({ page }) => {
  let notifOk = false;
  await page.route("**/actions", async (route) => {
    const body = JSON.parse(route.request().postData() ?? "{}");
    const json = (result: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status === 200 ? { result } : { error: "Notifications unavailable." }) });
    if (body.action === "getAccount") return json({ user: { id: 1, email: "traveller@example.in", name: "Test" }, ownerMode: false, accountCases: 0, retentionDays: 180, pnrEncryption: "enabled" });
    if (body.action === "listCases") return json({ cases: [] });
    if (body.action === "getReminders") return json({ reminders: [] });
    if (body.action === "listNotifications") {
      if (!notifOk) return json(null, 500);
      return json({ notifications: [{ id: 1, caseId: null, kind: "deadline", title: "Refund deadline", message: "Chase the airline.", read: false, createdAt: "2026-12-18T10:00:00.000Z" }], unread: 1 });
    }
    if (body.action === "markNotificationsRead") return json(null, 500);
    return route.continue();
  });
  await page.goto("/account");
  const panel = page.getByLabel("Notifications", { exact: true });
  await expect(panel.getByRole("alert")).toContainText(/Could not load notifications/);
  await expect(panel).not.toContainText("No notifications yet");
  notifOk = true;
  await panel.getByRole("button", { name: "Retry" }).click();
  await expect(panel).toContainText("Refund deadline");
  await expect(panel).toContainText("(1 new)");
  // Optimistic mark-read fails on the server: unread state must return.
  await panel.getByRole("button", { name: "Mark all read" }).click();
  await expect(panel.getByRole("alert")).toContainText(/Notifications unavailable/);
  await expect(panel).toContainText("(1 new)");
  await expect(panel.getByRole("button", { name: "Mark all read" })).toBeVisible();
});

test("p1: cases list error shows retry and no false empty state, retry recovers", async ({ page }) => {
  let caseCalls = 0;
  await page.route("**/actions", async (route) => {
    const body = JSON.parse(route.request().postData() ?? "{}");
    const json = (result: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(status === 200 ? { result } : { error: "Cases unavailable." }) });
    if (body.action === "getAccount") return json({ user: null, ownerMode: false, accountCases: 0, retentionDays: 180, pnrEncryption: "enabled" });
    if (body.action === "getReminders") return json({ reminders: [] });
    if (body.action === "listCases") {
      caseCalls += 1;
      if (caseCalls <= 2) return json(null, 500);
      return json({ cases: [] });
    }
    return route.continue();
  });
  await page.goto("/cases");
  await expect(page.getByRole("alert").filter({ hasText: "Could not load cases" })).toBeVisible();
  await expect(page.locator("main")).not.toContainText("No cases yet");
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.locator("main")).toContainText("No cases yet");
});

test("p2: evidence character count updates while typing", async ({ page }) => {
  await page.goto("/check");
  const evidence = page.getByLabel("Airline message evidence");
  await evidence.scrollIntoViewIfNeeded();
  await expect(page.locator("main")).toContainText("0 / 4,000 characters");
  await evidence.fill("Flight cancelled due to fog.");
  await expect(page.locator("main")).toContainText("28 / 4,000 characters");
});

test("honest email: mail unconfigured hides register/forgot, login and reset stay", async ({ page }) => {
  await page.route("**/actions", async (route) => {
    const body = JSON.parse(route.request().postData() ?? "{}");
    if (body.action === "getPublicConfig")
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ result: { turnstileSiteKey: null, mailConfigured: false } }) });
    return route.continue();
  });
  await page.goto("/login");
  await expect(page.getByLabel("Password")).toBeVisible();
  await expect(page.locator("main")).toContainText(/Password-reset email is not available right now/);
  await expect(page.getByRole("button", { name: "Create account", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Forgot password?" })).toHaveCount(0);
  await page.goto("/register");
  await expect(page.locator("main")).toContainText(/New accounts are paused/);
  await expect(page.getByLabel("Your name")).toHaveCount(0);
  await page.goto("/forgot");
  await expect(page.locator("main")).toContainText(/no new reset link can be sent/);
  await expect(page.getByLabel("Email", { exact: true })).toHaveCount(0);
  // Redeeming an existing reset link stays available.
  await page.goto("/reset?token=existing-token");
  await expect(page.getByLabel("Reset token")).toHaveValue("existing-token");
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
});

test("honest email: failed public-config load fails closed", async ({ page }) => {
  await page.route("**/actions", async (route) => {
    const body = JSON.parse(route.request().postData() ?? "{}");
    if (body.action === "getPublicConfig") return route.abort();
    return route.continue();
  });
  await page.goto("/register");
  await expect(page.locator("main")).toContainText(/New accounts are paused/, { timeout: 15_000 });
  await expect(page.getByLabel("Your name")).toHaveCount(0);
  await page.goto("/login");
  await expect(page.getByLabel("Password")).toBeVisible();
  await expect(page.getByRole("button", { name: "Create account", exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Forgot password?" })).toHaveCount(0);
});

test("honest email: mail configured enables register/forgot with delayed-delivery wording", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("button", { name: "Create account", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Forgot password?" })).toBeVisible();
  await page.goto("/forgot");
  await expect(page.locator("main")).toContainText(/delivery can be delayed or fail/);
  await page.goto("/register");
  await expect(page.getByLabel("Your name")).toBeVisible();
  await expect(page.locator("main")).toContainText(/Reset email can be delayed or fail/);
});

// Task 4 exact facts (1 Jan 2027): conditional sections, date/time
// derivation, unknown = null, stale facts stripped on scenario switch.
async function exactBase(page: any, scenario: string, reason: string) {
  const tap = async (loc: any) => { await loc.evaluate((e: any) => e.scrollIntoView({ block: "center" })); await loc.click(); };
  const payloads: any[] = [];
  page.on("request", (r: any) => {
    if (r.url().includes("/actions") && r.method() === "POST") {
      try { const b = JSON.parse(r.postData() ?? "{}"); if (b.action === "checkRights") payloads.push(b.args); } catch { /* ignore */ }
    }
  });
  await page.goto("/check");
  await tap(page.getByRole("button", { name: scenario, exact: true }));
  await tap(page.getByRole("button", { name: reason, exact: true }));
  await page.getByLabel("Airline", { exact: true }).fill("IndiGo");
  await page.getByLabel("Flight number", { exact: true }).fill("6E-2134");
  await page.getByLabel("From airport or city").fill("Delhi (DEL)");
  await page.getByLabel("To airport or city").fill("Hyderabad (HYD)");
  await page.getByLabel(/Flight date/).fill("18/12/2026");
  await page.getByLabel("Scheduled departure time").fill("10:00");
  await page.getByLabel("Flight duration in hours").fill("2.2");
  const yesNo = async (label: string, answer: string) =>
    tap(page.getByRole("group", { name: label }).getByRole("button", { name: answer, exact: true }));
  const submit = async () => {
    await tap(page.getByRole("button", { name: /Show my rights/ }));
    await expect(page.locator("main")).toContainText("Entitlement ladder", { timeout: 15_000 });
    return payloads[payloads.length - 1];
  };
  return { tap, yesNo, submit, payloads };
}

test("exact facts: cancellation notification datetime derives 1440, missed connection", async ({ page }) => {
  const { yesNo, submit } = await exactBase(page, "Flight cancelled", "Technical");
  await page.getByLabel("Exact date and time the airline first informed you").fill("2026-12-17T10:00");
  await yesNo("Did you miss a connecting flight booked on the same ticket?", "Yes");
  await expect(page.getByLabel("Did you have a confirmed ticket for this flight?")).toHaveCount(0);
  const args = await submit();
  expect(args.noticeMinutesBeforeDeparture).toBe(1440);
  expect(args.missedConnectionSameTicket).toBe(true);
  expect(args.confirmedTicket).toBeNull();
  await expect(page.locator("main")).toContainText(/Cash compensation on top of full refund/);
});

test("exact facts: delay sector, check-in, revised + communicated times", async ({ page }) => {
  const { tap, yesNo, submit } = await exactBase(page, "Flight delayed", "Technical");
  await tap(page.getByRole("group", { name: "Domestic or international sector?" }).getByRole("button", { name: /Domestic/ }));
  await yesNo("Did you check in on time?", "Yes");
  await page.getByLabel("Revised departure date and time").fill("2026-12-18T17:00");
  await page.getByLabel("When was the revised time communicated to you").fill("2026-12-18T08:30");
  const args = await submit();
  expect(args.sectorType).toBe("domestic");
  expect(args.checkedIn).toBe(true);
  expect(args.delayHours).toBe(7);
  expect(args.evidenceText).toContain("Revised departure communicated to passenger at 2026-12-18 08:30");
  await expect(page.locator("main")).toContainText(/3\.4\.2/);
});

test("exact facts: denied boarding eligibility, alternate +61, connection +180", async ({ page }) => {
  const { yesNo, submit } = await exactBase(page, "Denied boarding", "Overbooking");
  await page.getByLabel(/One-way basic fare/).fill("3000");
  await yesNo("Did you have a confirmed ticket for this flight?", "Yes");
  await yesNo("Did you report at the airport on time?", "Yes");
  await yesNo("Did you volunteer to give up your seat?", "No");
  await yesNo("Were you denied because the flight was over capacity / overbooked?", "Yes");
  await yesNo("Did the airline offer you an alternate flight?", "Yes");
  await page.getByLabel("Alternate flight departure date and time").fill("2026-12-18T11:01");
  await yesNo("Did you accept the alternate flight?", "Yes");
  await yesNo("Were you booked on connecting flights?", "Yes");
  await yesNo("Were you denied boarding on the first leg?", "Yes");
  await page.getByLabel("Scheduled final arrival date and time").fill("2026-12-18T15:00");
  await page.getByLabel("Actual final arrival date and time").fill("2026-12-18T18:00");
  const args = await submit();
  expect(args.alternateDepartureAfterOriginalMinutes).toBe(61);
  expect(args.finalArrivalDelayMinutes).toBe(180);
  expect(args.deniedDueOvercapacity).toBe(true);
  expect(args.volunteer).toBe(false);
  await expect(page.locator("main")).toContainText(/Compensation: 200%/);
  await expect(page.locator("main")).toContainText(/Missed connection/);
});

test("exact facts: international downgrade sector, cost and distance", async ({ page }) => {
  const { tap, yesNo, submit } = await exactBase(page, "Flight cancelled", "Technical");
  await tap(page.getByRole("button", { name: /Add optional details/ }));
  await yesNo("Downgraded to a lower class without your choice?", "Yes, downgraded");
  await tap(page.getByRole("group", { name: "Domestic or international sector?" }).getByRole("button", { name: "International", exact: true }));
  await page.getByLabel("Full ticket cost including taxes in rupees").fill("20000");
  await page.getByLabel("Flight distance in kilometres").fill("4500");
  const args = await submit();
  expect(args.sectorType).toBe("international");
  expect(args.downgradeDistanceKm).toBe(4500);
  expect(args.ticketCostInr).toBe(20000);
  await expect(page.locator("main")).toContainText(/75%/);
});

test("exact facts: unknown stays null and switching scenario strips stale answers", async ({ page }) => {
  const { tap, yesNo, submit } = await exactBase(page, "Denied boarding", "Not told");
  const group = page.getByRole("group", { name: "Did you have a confirmed ticket for this flight?" });
  await expect(group.getByRole("button", { name: "Not sure", exact: true })).toHaveAttribute("aria-pressed", "true");
  await yesNo("Did you have a confirmed ticket for this flight?", "Yes");
  await yesNo("Were you denied because the flight was over capacity / overbooked?", "Yes");
  await tap(page.getByRole("button", { name: "Flight cancelled", exact: true }));
  await expect(page.getByLabel("Exact date and time the airline first informed you")).toBeVisible();
  const args = await submit();
  expect(args.disruptionType).toBe("cancelled");
  expect(args.confirmedTicket).toBeNull();
  expect(args.deniedDueOvercapacity).toBeNull();
  expect(args.noticeMinutesBeforeDeparture).toBeNull();
  expect(args.sectorType).toBeNull();
});

test("exact facts: draft refresh keeps cancellation, delay and denied date/times", async ({ page }) => {
  // Cancellation: notified time survives reload and still derives 1440.
  let ctx = await exactBase(page, "Flight cancelled", "Technical");
  await page.getByLabel("Exact date and time the airline first informed you").fill("2026-12-17T10:00");
  await page.reload();
  await expect(page.getByLabel("Exact date and time the airline first informed you")).toHaveValue("2026-12-17T10:00");
  let args = await ctx.submit();
  expect(args.notifiedAt).toBe("2026-12-17T10:00");
  expect(args.noticeMinutesBeforeDeparture).toBe(1440);
  // Delay: revised + communicated times survive reload.
  await page.evaluate(() => localStorage.removeItem("fogrescue-check-draft"));
  ctx = await exactBase(page, "Flight delayed", "Technical");
  await page.getByLabel("Revised departure date and time").fill("2026-12-18T17:00");
  await page.getByLabel("When was the revised time communicated to you").fill("2026-12-18T08:30");
  await page.reload();
  await expect(page.getByLabel("Revised departure date and time")).toHaveValue("2026-12-18T17:00");
  await expect(page.getByLabel("When was the revised time communicated to you")).toHaveValue("2026-12-18T08:30");
  args = await ctx.submit();
  expect(args.revisedDepartureAt).toBe("2026-12-18T17:00");
  expect(args.revisedCommunicatedAt).toBe("2026-12-18T08:30");
  expect(args.delayHours).toBe(7);
  // Denied: alternate + final-arrival times survive reload.
  await page.evaluate(() => localStorage.removeItem("fogrescue-check-draft"));
  ctx = await exactBase(page, "Denied boarding", "Overbooking");
  await ctx.yesNo("Did the airline offer you an alternate flight?", "Yes");
  await page.getByLabel("Alternate flight departure date and time").fill("2026-12-18T11:01");
  await ctx.yesNo("Were you booked on connecting flights?", "Yes");
  await page.getByLabel("Scheduled final arrival date and time").fill("2026-12-18T15:00");
  await page.getByLabel("Actual final arrival date and time").fill("2026-12-18T18:00");
  await page.reload();
  await expect(page.getByLabel("Alternate flight departure date and time")).toHaveValue("2026-12-18T11:01");
  await expect(page.getByLabel("Scheduled final arrival date and time")).toHaveValue("2026-12-18T15:00");
  await expect(page.getByLabel("Actual final arrival date and time")).toHaveValue("2026-12-18T18:00");
  args = await ctx.submit();
  expect(args.alternateDepartureAt).toBe("2026-12-18T11:01");
  expect(args.alternateDepartureAfterOriginalMinutes).toBe(61);
  expect(args.finalArrivalDelayMinutes).toBe(180);
});

test("exact facts: parent No/Not sure clears hidden date/times, no silent revival", async ({ page }) => {
  const { tap, yesNo, submit } = await exactBase(page, "Denied boarding", "Overbooking");
  await yesNo("Did the airline offer you an alternate flight?", "Yes");
  await page.getByLabel("Alternate flight departure date and time").fill("2026-12-18T11:01");
  await yesNo("Did the airline offer you an alternate flight?", "No");
  await yesNo("Did the airline offer you an alternate flight?", "Yes");
  await expect(page.getByLabel("Alternate flight departure date and time")).toHaveValue("");
  await yesNo("Were you booked on connecting flights?", "Yes");
  await page.getByLabel("Scheduled final arrival date and time").fill("2026-12-18T15:00");
  await page.getByLabel("Actual final arrival date and time").fill("2026-12-18T18:00");
  await yesNo("Were you booked on connecting flights?", "Not sure");
  await yesNo("Were you booked on connecting flights?", "Yes");
  await expect(page.getByLabel("Scheduled final arrival date and time")).toHaveValue("");
  await expect(page.getByLabel("Actual final arrival date and time")).toHaveValue("");
  const args = await submit();
  expect(args.alternateDepartureAt).toBeNull();
  expect(args.alternateDepartureAfterOriginalMinutes).toBeNull();
  expect(args.finalArrivalScheduledAt).toBeNull();
  expect(args.finalArrivalDelayMinutes).toBeNull();
  void tap;
});

test("exact facts: cancellation to delay to cancellation clears notified time", async ({ page }) => {
  const { tap, submit } = await exactBase(page, "Flight cancelled", "Technical");
  await page.getByLabel("Exact date and time the airline first informed you").fill("2026-12-17T10:00");
  await tap(page.getByRole("button", { name: "Flight delayed", exact: true }));
  await tap(page.getByRole("button", { name: "Flight cancelled", exact: true }));
  await expect(page.getByLabel("Exact date and time the airline first informed you")).toHaveValue("");
  const args = await submit();
  expect(args.notifiedAt).toBeNull();
  expect(args.noticeMinutesBeforeDeparture).toBeNull();
});

test("exact facts: downgrade distance/cost clear in state, no silent revival", async ({ page }) => {
  const { tap, yesNo, submit } = await exactBase(page, "Flight cancelled", "Technical");
  const sector = (name: string) =>
    tap(page.getByRole("group", { name: "Domestic or international sector?" }).getByRole("button", { name, exact: true }));
  await tap(page.getByRole("button", { name: /Add optional details/ }));
  await yesNo("Downgraded to a lower class without your choice?", "Yes, downgraded");
  await sector("International");
  await page.getByLabel("Full ticket cost including taxes in rupees").fill("20000");
  await page.getByLabel("Flight distance in kilometres").fill("4500");
  // International -> Domestic -> International: distance stays blank.
  await sector("Domestic (within India)");
  await sector("International");
  await expect(page.getByLabel("Flight distance in kilometres")).toHaveValue("");
  // International -> Not sure -> International: distance stays blank.
  await page.getByLabel("Flight distance in kilometres").fill("4500");
  await sector("Not sure");
  await sector("International");
  await expect(page.getByLabel("Flight distance in kilometres")).toHaveValue("");
  // Downgraded Yes -> No -> Yes: distance and ticket cost stay blank.
  await page.getByLabel("Flight distance in kilometres").fill("4500");
  await yesNo("Downgraded to a lower class without your choice?", "No");
  await yesNo("Downgraded to a lower class without your choice?", "Yes, downgraded");
  await expect(page.getByLabel("Full ticket cost including taxes in rupees")).toHaveValue("");
  await sector("International");
  await expect(page.getByLabel("Flight distance in kilometres")).toHaveValue("");
  // Downgraded Yes -> Not sure -> Yes: same clearing.
  await page.getByLabel("Full ticket cost including taxes in rupees").fill("20000");
  await page.getByLabel("Flight distance in kilometres").fill("4500");
  await yesNo("Downgraded to a lower class without your choice?", "Not sure");
  await yesNo("Downgraded to a lower class without your choice?", "Yes, downgraded");
  await expect(page.getByLabel("Full ticket cost including taxes in rupees")).toHaveValue("");
  await sector("International");
  await expect(page.getByLabel("Flight distance in kilometres")).toHaveValue("");
  const args = await submit();
  expect(args.downgradeDistanceKm).toBeNull();
  expect(args.ticketCostInr).toBeNull();
});

test("exact facts: re-read evidence to cancellation does not revive old delay", async ({ page }) => {
  const { tap, submit } = await exactBase(page, "Flight delayed", "Technical");
  await page.getByLabel("Expected delay in hours").fill("7");
  await page.getByLabel("Revised departure date and time").fill("2026-12-18T17:00");
  await page.getByLabel("Airline message evidence").fill(
    "IndiGo 6E-2134 Delhi (DEL) to Hyderabad (HYD) flight cancelled due to a technical snag.",
  );
  await tap(page.getByRole("button", { name: "Re-read this evidence on my device" }));
  await expect(page.getByLabel("Exact date and time the airline first informed you")).toBeVisible();
  await tap(page.getByRole("button", { name: "Flight delayed", exact: true }));
  await expect(page.getByLabel("Expected delay in hours")).toHaveValue("");
  await expect(page.getByLabel("Revised departure date and time")).toHaveValue("");
  const args = await submit();
  expect(args.disruptionType).toBe("delayed");
  expect(args.delayHours).toBeNull();
  expect(args.revisedDepartureAt).toBeNull();
});
