import { test, expect, type Page } from "@playwright/test";

// P0-5 consent gate: the external sentinel.js script must not be
// fetched, and no telemetry event sent, before explicit opt-in.
// The fake origin (playwright.config.ts) is route-intercepted. The
// fixture mirrors the served SDK v1.4.5 consent contract realistically:
// listeners attach only while granted, interactions queue pending
// mouse/scroll/click/keyboard/input/paste metadata, a periodic flush
// posts queued metadata (never field values), decline clears pending
// events/IDs and blocks later flushes, and re-grant on the same page
// reuses the already-loaded SDK instead of fetching it again. The
// flush interval is shortened for tests; no real endpoint is contacted.
const KEY = "ws_sentinel_consent_site_playwright_test";

type CapturedRequest = { url: string; body: string };

async function interceptSentinel(page: Page) {
  const requests: CapturedRequest[] = [];
  await page.route("https://sentinel.example.test/**", async (route) => {
    const request = route.request();
    const url = request.url();
    requests.push({ url, body: request.postData() ?? "" });
    if (url.includes("/sentinel.js")) {
      await route.fulfill({
        contentType: "text/javascript",
        body: `
          (function () {
            var key = "${KEY}";
            var stub = {
              granted: localStorage.getItem(key) === "granted",
              grants: 0,
              declines: 0,
              listenersAttached: false,
              pending: [],
              visitorId: "visitor-fixture",
              journeyId: "journey-fixture",
              tabId: "tab-fixture",
              sessionId: "session-fixture",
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
            window.Sentinel = {
              grantConsent: function () {
                stub.granted = true;
                stub.grants++;
                localStorage.setItem(key, "granted");
                attachListeners();
                queue("page_view", { page_path: location.pathname });
                flush();
              },
              declineConsent: function () {
                stub.granted = false;
                stub.declines++;
                stub.pending = [];
                stub.visitorId = "";
                stub.journeyId = "";
                stub.tabId = "";
                stub.sessionId = "";
                localStorage.setItem(key, "declined");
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

async function stubState(page: Page) {
  return page.evaluate(() => {
    const stub = (
      window as unknown as {
        __sentinelStub?: {
          granted: boolean;
          grants: number;
          declines: number;
          pending: unknown[];
        };
      }
    ).__sentinelStub;
    return stub
      ? {
          granted: stub.granted,
          grants: stub.grants,
          declines: stub.declines,
          pending: stub.pending.length,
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
  await expect(page.getByText(/request already in flight may still arrive/)).toBeVisible();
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
  expect(scriptRequests(requests)[0].url).toContain("/sentinel.js?v=1.4.5");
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
  expect(scriptRequests(requests)[0].url).toContain("/sentinel.js?v=1.4.5");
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
  expect((await stubState(page))?.grants).toBeGreaterThanOrEqual(2);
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
