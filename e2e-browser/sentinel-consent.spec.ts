import { test, expect, type Page } from "@playwright/test";

// P0-5 consent gate: the external sentinel.js script must not be
// fetched, and no telemetry event sent, before explicit opt-in.
// The fake origin (playwright.config.ts) is route-intercepted. The
// fixture mirrors the served SDK v1.4.6 consent contract realistically:
// listeners attach only while granted, interactions queue pending
// mouse/scroll/click/keyboard/input/paste metadata, a periodic flush
// posts queued metadata (never field values), pagehide queues a final
// sendBeacon only while granted, decline clears pending events and
// stored visitor/tab/journey IDs and blocks later flushes/beacons but
// keeps the page-visit/session and journey IDs in memory (same-page
// re-grant reuses those two and mints new visitor/tab IDs), and
// re-grant reuses the already-loaded SDK instead of fetching it again.
// The flush interval is shortened for tests; no real endpoint is
// contacted.
const KEY = "ws_sentinel_consent_site_playwright_test";

type CapturedRequest = { url: string; body: string };

async function interceptSentinel(page: Page, opts: { scriptDelayMs?: number } = {}) {
  const requests: CapturedRequest[] = [];
  let scriptFetches = 0;
  await page.route("https://sentinel.example.test/**", async (route) => {
    const request = route.request();
    const url = request.url();
    requests.push({ url, body: request.postData() ?? "" });
    if (url.includes("/sentinel.js")) {
      if (opts.scriptDelayMs && ++scriptFetches === 1) await new Promise((r) => setTimeout(r, opts.scriptDelayMs));
      await route.fulfill({
        contentType: "text/javascript",
        body: `
          (function () {
            var key = "${KEY}";
            var stub = {
              granted: (function(){ try { return localStorage.getItem(key) === "granted"; } catch(e){ return false; } })(),
              grants: 0,
              declines: 0,
              listenersAttached: false,
              pending: [],
              visitorId: "visitor-fixture-1",
              journeyId: "journey-fixture",
              tabId: "tab-fixture-1",
              sessionId: "session-fixture",
              idCounter: 1,
              beacons: 0,
            };
            window.__sentinelStub = stub;
            function queue(type, metadata) {
              if (!stub.granted) return;
              stub.pending.push(Object.assign({ type: type, t: Date.now() }, metadata || {}));
            }
            function flush() {
              if (!stub.granted || stub.pending.length === 0) return;
              var events = stub.pending.splice(0, stub.pending.length);
              fetch("https://sentinel.example.test/api/v1/sessions", {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({
                  site_id: "site_playwright_test",
                  visitor_id: stub.visitorId,
                  journey_id: stub.journeyId,
                  tab_id: stub.tabId,
                  session_id: stub.sessionId,
                  page_path: location.pathname,
                  page_url: location.origin + location.pathname,
                  referrer_path: document.referrer ? new URL(document.referrer).pathname : "",
                  visibility_state: document.visibilityState,
                  browser_signals: { pointer_type: "mouse", device_pixel_ratio: window.devicePixelRatio || 1 },
                  events: events,
                }),
              }).catch(function () {});
            }
            function attachListeners() {
              if (stub.listenersAttached) return;
              stub.listenersAttached = true;
              window.addEventListener("mousemove", function (e) {
                queue("mouse", { x: e.clientX, y: e.clientY, is_trusted: Boolean(e.isTrusted) });
              }, { passive: true });
              window.addEventListener("scroll", function () {
                queue("scroll", { scroll_y: Math.round(window.scrollY) });
              }, { passive: true });
              window.addEventListener("click", function (e) {
                queue("click", {
                  x: e.clientX,
                  y: e.clientY,
                  target_category: e.target && e.target.closest && e.target.closest("button") ? "button" : "general",
                  is_trusted: Boolean(e.isTrusted),
                });
              }, { passive: true, capture: true });
              window.addEventListener("keydown", function (e) {
                queue("keyboard", { phase: "down", is_trusted: Boolean(e.isTrusted), is_paste: false });
              }, { passive: true, capture: true });
              window.addEventListener("keyup", function (e) {
                queue("keyboard", { phase: "up", is_trusted: Boolean(e.isTrusted), is_paste: false });
              }, { passive: true, capture: true });
              document.addEventListener("beforeinput", function (e) {
                queue("input", {
                  input_type: e.inputType || "",
                  is_paste: Boolean(e.inputType && e.inputType.toLowerCase().includes("paste")),
                  is_trusted: Boolean(e.isTrusted),
                  length_delta: typeof e.data === "string" ? e.data.length : 0,
                });
              }, { passive: true, capture: true });
              document.addEventListener("input", function (e) {
                queue("input", {
                  input_type: e.inputType || "synthetic_value_set",
                  is_paste: Boolean(e.inputType && e.inputType.toLowerCase().includes("paste")),
                  is_trusted: Boolean(e.isTrusted),
                  is_programmatic: !e.isTrusted,
                  length_delta: e.target && typeof e.target.value === "string" ? e.target.value.length : 0,
                });
              }, { passive: true, capture: true });
              window.addEventListener("paste", function (e) {
                queue("paste", { is_paste: true, is_trusted: Boolean(e.isTrusted) });
              }, { passive: true, capture: true });
              window.addEventListener("popstate", function () {
                queue("page_view", { page_path: location.pathname });
              });
              setInterval(flush, 250);
            }
            window.addEventListener("pagehide", function () {
              if (!stub.granted) return;
              var events = stub.pending.splice(0, stub.pending.length);
              stub.beacons++;
              var body = JSON.stringify({
                transport: "beacon", final: true,
                site_id: "site_playwright_test",
                visitor_id: stub.visitorId, journey_id: stub.journeyId,
                tab_id: stub.tabId, session_id: stub.sessionId,
                page_path: location.pathname, events: events,
              });
              if (navigator.sendBeacon) navigator.sendBeacon("https://sentinel.example.test/api/v1/sessions", new Blob([body], { type: "application/json" }));
            });
            window.Sentinel = {
              grantConsent: function () {
                stub.granted = true;
                stub.grants++;
                if (!stub.visitorId) { stub.idCounter++; stub.visitorId = "visitor-fixture-" + stub.idCounter; }
                if (!stub.tabId) stub.tabId = "tab-fixture-" + stub.idCounter;
                try { localStorage.setItem(key, "granted"); } catch(e) {}
                attachListeners();
                queue("page_view", { page_path: location.pathname });
                flush();
              },
              declineConsent: function () {
                // Actual SDK: stored visitor/tab/journey IDs removed,
                // visitor/tab memory cleared, pending cleared; the
                // page-visit/session and journey IDs stay in memory.
                stub.granted = false;
                stub.declines++;
                stub.pending = [];
                stub.visitorId = "";
                stub.tabId = "";
                try {
                  localStorage.setItem(key, "declined");
                  localStorage.removeItem("ws_visitor_id");
                  sessionStorage.removeItem("ws_tab_id");
                  sessionStorage.removeItem("ws_journey_id");
                } catch(e) {}
              },
              flush: flush,
            };
            if (stub.granted) window.Sentinel.grantConsent();
          })();
        `,
      });
    } else {
      await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    }
  });
  return requests;
}

const scriptRequests = (requests: CapturedRequest[]) =>
  requests.filter((request) => request.url.includes("/sentinel.js"));
const eventRequests = (requests: CapturedRequest[]) =>
  requests.filter((request) => request.url.includes("/api/v1/sessions"));
const eventBodies = (requests: CapturedRequest[]) =>
  eventRequests(requests).map((request) => request.body).join("\n");

async function interact(page: Page) {
  await page.mouse.move(80, 120);
  await page.mouse.move(140, 180);
  await page.evaluate(() => {
    window.scrollTo(0, 500);
    window.dispatchEvent(new Event("scroll"));
  });
  await page.getByRole("heading").first().click({ position: { x: 20, y: 10 }, force: true });
  const field = page.locator("textarea").first();
  await field.click({ force: true });
  await field.pressSequentially("DO_NOT_SEND_123");
  await field.evaluate((element) => {
    const target = element as HTMLTextAreaElement;
    target.value = "DO_NOT_SEND_123456";
    target.dispatchEvent(
      new InputEvent("input", {
        bubbles: true,
        inputType: "insertFromPaste",
        data: "456",
      }),
    );
    target.dispatchEvent(
      new ClipboardEvent("paste", { bubbles: true, cancelable: true }),
    );
  });
  await page.evaluate(() => window.scrollTo(0, 0));
}

async function interactLight(page: Page) {
  await page.mouse.move(80, 120);
  await page.mouse.move(140, 180);
  await page.evaluate(() => window.scrollTo(0, 500));
  await page.getByRole("heading").first().click({ position: { x: 20, y: 10 }, force: true });
}

async function stubState(page: Page) {
  return page.evaluate(() => {
    const stub = (
      window as unknown as {
        __sentinelStub?: {
          granted: boolean;
          grants: number;
          declines: number;
          pending: unknown[];
          visitorId: string; journeyId: string; tabId: string; sessionId: string; beacons: number;
        };
      }
    ).__sentinelStub;
    return stub
      ? {
          granted: stub.granted,
          grants: stub.grants,
          declines: stub.declines,
          pending: stub.pending.length,
          visitorId: stub.visitorId, journeyId: stub.journeyId,
          tabId: stub.tabId, sessionId: stub.sessionId, beacons: stub.beacons,
        }
      : null;
  });
}

test("consent: fresh visitor fetches no script and sends no event", async ({ page }) => {
  const requests = await interceptSentinel(page);
  await page.goto("/");
  await expect(
    page.getByRole("dialog", { name: /Optional bot-detection telemetry consent/ }),
  ).toBeVisible();
  await expect(page.getByText(/tab, session\/page-visit, previous-visit/)).toBeVisible();
  await expect(page.getByText(/beacon already queued, may still arrive/)).toBeVisible();
  await interact(page);
  await page.waitForTimeout(800);
  expect(requests).toHaveLength(0);
  // Navigation while undecided still loads nothing.
  await page.goto("/rights");
  await page.waitForTimeout(800);
  expect(requests).toHaveLength(0);
});

test("consent: reject persists across reload and navigation, nothing loads", async ({ page }) => {
  const requests = await interceptSentinel(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Reject telemetry" }).click();
  await expect(page.getByRole("button", { name: /Bot-detection telemetry: Off/ })).toBeVisible();
  await interact(page);
  await page.waitForTimeout(800);
  await page.reload();
  await page.goto("/check");
  await page.waitForTimeout(800);
  expect(requests).toHaveLength(0);
  await expect(page.getByRole("button", { name: /Bot-detection telemetry: Off/ })).toBeVisible();
});

test("consent: seeded old declined choice loads nothing and shows no banner", async ({ page }) => {
  const requests = await interceptSentinel(page);
  await page.addInitScript((key) => localStorage.setItem(key, "declined"), KEY);
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Bot-detection telemetry: Off/ })).toBeVisible();
  await expect(page.getByRole("dialog", { name: /Optional bot-detection/ })).toHaveCount(0);
  await interact(page);
  await page.waitForTimeout(800);
  expect(requests).toHaveLength(0);
});

test("consent: seeded old granted choice loads once and sends interaction telemetry", async ({ page }) => {
  const requests = await interceptSentinel(page);
  await page.addInitScript((key) => localStorage.setItem(key, "granted"), KEY);
  await page.goto("/");
  await expect(page.getByRole("button", { name: /Bot-detection telemetry: On/ })).toBeVisible();
  await expect(page.getByRole("dialog", { name: /Optional bot-detection/ })).toHaveCount(0);
  await expect.poll(() => scriptRequests(requests).length).toBe(1);
  expect(scriptRequests(requests)[0].url).toContain("/sentinel.js?v=1.4.6");
  await interact(page);
  await expect
    .poll(() => eventBodies(requests))
    .toContain('"type":"mouse"');
  const bodies = eventBodies(requests);
  for (const type of ["scroll", "click", "keyboard", "input", "paste"]) {
    expect(bodies).toContain(`"type":"${type}"`);
  }
  expect(bodies).not.toContain("DO_NOT_SEND");
});

test("consent: accept loads once, SPA navigation does not refetch, reload loads once", async ({ page }) => {
  const requests = await interceptSentinel(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Accept telemetry" }).click();
  await expect.poll(() => scriptRequests(requests).length).toBe(1);
  expect(scriptRequests(requests)[0].url).toContain("/sentinel.js?v=1.4.6");
  await expect.poll(() => eventRequests(requests).length).toBeGreaterThanOrEqual(1);
  await interact(page);
  await expect.poll(() => eventBodies(requests)).toContain('"type":"keyboard"');
  expect(eventBodies(requests)).not.toContain("DO_NOT_SEND");
  await expect(page.getByRole("button", { name: /Bot-detection telemetry: On/ })).toBeVisible();

  // Real SPA navigation in the same page: no second script fetch.
  await page.getByRole("button", { name: /Read the DGCA.*guide/ }).first().click({ force: true });
  await expect(page).toHaveURL(/\/rights$/);
  await page.mouse.move(120, 160);
  await page.waitForTimeout(800);
  expect(scriptRequests(requests)).toHaveLength(1);
  expect(eventBodies(requests)).toContain('"page_path":"/rights"');

  // A full reload is a new page: the granted choice loads the SDK once there.
  await page.reload();
  await expect.poll(() => scriptRequests(requests).length).toBe(2);
  await expect(page.getByRole("dialog", { name: /Optional bot-detection/ })).toHaveCount(0);
});

test("consent: revoke without reload stops flushes; same-page re-accept does not refetch", async ({ page }) => {
  const requests = await interceptSentinel(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Accept telemetry" }).click();
  await expect.poll(() => scriptRequests(requests).length).toBe(1);
  await interact(page);
  await expect.poll(() => eventBodies(requests)).toContain('"type":"paste"');
  expect((await stubState(page))?.grants).toBeGreaterThanOrEqual(1);

  await page.getByRole("button", { name: /Bot-detection telemetry: On/ }).click();
  await page.getByRole("button", { name: "Turn off telemetry" }).click();
  await expect(page.getByRole("button", { name: /Bot-detection telemetry: Off/ })).toBeVisible();
  const revoked = await stubState(page);
  expect(revoked?.granted).toBe(false);
  expect(revoked?.declines).toBeGreaterThanOrEqual(1);
  expect(revoked?.pending).toBe(0);
  // Actual decline: visitor/tab cleared, journey/session retained in memory.
  expect(revoked?.visitorId).toBe("");
  expect(revoked?.tabId).toBe("");
  expect(revoked?.journeyId).toBe("journey-fixture");
  expect(revoked?.sessionId).toBe("session-fixture");
  // Pagehide after revoke queues no beacon.
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await page.waitForTimeout(500);
  expect(eventBodies(requests)).not.toContain('"transport":"beacon"');
  await expect(page.locator('script[data-fogrescue-sentinel="true"]')).toHaveCount(0);

  // Repeat every interaction without reloading and wait through
  // several fixture flush intervals: no script or telemetry request.
  const beforeRevokeWait = requests.length;
  await interact(page);
  await page.waitForTimeout(1_000);
  expect(requests).toHaveLength(beforeRevokeWait);

  // Re-accept on the same page re-grants the loaded SDK; it must not
  // fetch sentinel.js a second time, and telemetry resumes.
  const eventsBeforeReaccept = eventRequests(requests).length;
  await page.getByRole("button", { name: /Bot-detection telemetry: Off/ }).click();
  await page.getByRole("button", { name: "Accept telemetry" }).click();
  await expect(page.getByRole("button", { name: /Bot-detection telemetry: On/ })).toBeVisible();
  await page.waitForTimeout(800);
  expect(scriptRequests(requests)).toHaveLength(1);
  const regranted = await stubState(page);
  expect(regranted?.grants).toBeGreaterThanOrEqual(2);
  // Same-page re-accept: journey/session reused, visitor/tab newly minted.
  expect(regranted?.journeyId).toBe("journey-fixture");
  expect(regranted?.sessionId).toBe("session-fixture");
  expect(regranted?.visitorId).toBe("visitor-fixture-2");
  expect(regranted?.tabId).toBe("tab-fixture-2");
  await interact(page);
  await expect
    .poll(() => eventRequests(requests).length)
    .toBeGreaterThan(eventsBeforeReaccept);
  expect(scriptRequests(requests)).toHaveLength(1);
  expect(eventBodies(requests)).not.toContain("DO_NOT_SEND");

  // Turn off again: later full pages load nothing.
  await page.getByRole("button", { name: /Bot-detection telemetry: On/ }).click();
  await page.getByRole("button", { name: "Turn off telemetry" }).click();
  const beforeLaterPages = requests.length;
  await page.reload();
  await page.goto("/weather");
  await page.waitForTimeout(800);
  expect(requests).toHaveLength(beforeLaterPages);
});

test("consent: pagehide beacon only while granted; reject sends none", async ({ page }) => {
  const requests = await interceptSentinel(page);
  await page.goto("/");
  // Reject first: no script ever loads, pagehide can queue nothing.
  await page.getByRole("button", { name: "Reject telemetry" }).click();
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await page.waitForTimeout(600);
  expect(requests).toHaveLength(0);
  // SPA navigation after reject still loads/sends nothing.
  await page.getByRole("button", { name: /Read the DGCA.*guide/ }).first().click({ force: true });
  await expect(page).toHaveURL(/\/rights$/);
  await interactLight(page);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await page.waitForTimeout(600);
  expect(requests).toHaveLength(0);
});

test("consent: granted pagehide queues one beacon with final payload", async ({ page }) => {
  const requests = await interceptSentinel(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Accept telemetry" }).click();
  await expect.poll(() => scriptRequests(requests).length).toBe(1);
  await interact(page);
  await expect.poll(() => eventBodies(requests)).toContain('"pointer_type":"mouse"');
  expect(eventBodies(requests)).toContain('"device_pixel_ratio"');
  const before = eventRequests(requests).length;
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await expect.poll(() => eventBodies(requests)).toContain('"transport":"beacon"');
  expect(eventRequests(requests).length).toBeGreaterThan(before);
  expect((await stubState(page))?.beacons).toBe(1);
  expect(eventBodies(requests)).not.toContain("DO_NOT_SEND");
});

test("consent: SPA navigation after revoke sends nothing", async ({ page }) => {
  const requests = await interceptSentinel(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Accept telemetry" }).click();
  await expect.poll(() => scriptRequests(requests).length).toBe(1);
  await page.getByRole("button", { name: /Bot-detection telemetry: On/ }).click();
  await page.getByRole("button", { name: "Turn off telemetry" }).click();
  await expect(page.getByRole("button", { name: /Bot-detection telemetry: Off/ })).toBeVisible();
  const before = requests.length;
  await page.getByRole("button", { name: /Read the DGCA.*guide/ }).first().click({ force: true });
  await expect(page).toHaveURL(/\/rights$/);
  await interactLight(page);
  await page.evaluate(() => {
    window.dispatchEvent(new PopStateEvent("popstate"));
    window.dispatchEvent(new Event("pagehide"));
  });
  await page.waitForTimeout(800);
  expect(requests).toHaveLength(before);
});

test("consent: reject during script load resets loader, later accept loads", async ({ page }) => {
  const requests = await interceptSentinel(page, { scriptDelayMs: 20000 });
  await page.goto("/");
  await page.getByRole("button", { name: "Accept telemetry" }).click();
  await expect.poll(() => scriptRequests(requests).length).toBe(1);
  // Script still in flight: turn off, then accept again on same page.
  await page.getByRole("button", { name: /Bot-detection telemetry: On/ }).click();
  await page.getByRole("button", { name: "Turn off telemetry" }).click();
  await expect(page.getByRole("button", { name: /Bot-detection telemetry: Off/ })).toBeVisible();
  await page.getByRole("button", { name: /Bot-detection telemetry: Off/ }).click();
  await page.getByRole("button", { name: "Accept telemetry" }).click();
  await expect(page.getByRole("button", { name: /Bot-detection telemetry: On/ })).toBeVisible();
  // Loader was reset: a second fetch happens and telemetry flows.
  await expect.poll(() => scriptRequests(requests).length, { timeout: 10_000 }).toBe(2);
  expect(scriptRequests(requests)[1].url).toContain("retry=1");
  await interact(page);
  await expect.poll(() => eventBodies(requests), { timeout: 10_000 }).toContain('"type":"mouse"');
  expect((await stubState(page))?.granted).toBe(true);
});

test("consent: storage unavailable honours accept/reject in memory only", async ({ page }) => {
  const requests = await interceptSentinel(page);
  await page.addInitScript(() => {
    const origGet = Storage.prototype.getItem;
    const origSet = Storage.prototype.setItem;
    Storage.prototype.getItem = function (k: string) {
      if (k.startsWith("ws_sentinel_consent_")) throw new Error("storage unavailable");
      return origGet.call(this, k);
    };
    Storage.prototype.setItem = function (k: string, v: string) {
      if (k.startsWith("ws_sentinel_consent_")) throw new Error("storage unavailable");
      return origSet.call(this, k, v);
    };
  });
  await page.goto("/");
  await expect(page.getByRole("dialog", { name: /Optional bot-detection/ })).toBeVisible();
  await page.getByRole("button", { name: "Accept telemetry" }).click();
  await expect(page.getByRole("button", { name: /Bot-detection telemetry: On/ })).toBeVisible();
  await expect.poll(() => scriptRequests(requests).length).toBe(1);
  await interact(page);
  await expect.poll(() => eventBodies(requests)).toContain('"type":"mouse"');
  // Reject in memory stops it; reload cannot remember either choice,
  // so the banner returns and nothing loads before a new choice.
  await page.getByRole("button", { name: /Bot-detection telemetry: On/ }).click();
  await page.getByRole("button", { name: "Turn off telemetry" }).click();
  const before = requests.length;
  await interact(page);
  await page.waitForTimeout(600);
  expect(requests).toHaveLength(before);
  await page.reload();
  await expect(page.getByRole("dialog", { name: /Optional bot-detection/ })).toBeVisible();
  await page.waitForTimeout(600);
  expect(requests).toHaveLength(before);
});
