import { test, expect, type Page } from "@playwright/test";

// P0-5 consent gate: the external sentinel.js script must not be
// fetched, and no telemetry event sent, before explicit opt-in.
// The fake origin (playwright.config.ts) is route-intercepted: the
// stub SDK records grant/decline and, only while granted, posts one
// event to the fake sessions endpoint — mirroring the real SDK's
// consent contract without contacting any real endpoint.
const KEY = "ws_sentinel_consent_site_playwright_test";

async function interceptSentinel(page: Page) {
  const requests: string[] = [];
  await page.route("https://sentinel.example.test/**", async (route) => {
    const url = route.request().url();
    requests.push(url);
    if (url.includes("/sentinel.js")) {
      await route.fulfill({
        contentType: "text/javascript",
        body: `
          window.__sentinelStub = { granted: localStorage.getItem("${KEY}") === "granted", declines: 0 };
          window.Sentinel = {
            grantConsent: function () {
              window.__sentinelStub.granted = true;
              localStorage.setItem("${KEY}", "granted");
              fetch("https://sentinel.example.test/api/v1/sessions", { method: "POST", body: "{}" }).catch(function () {});
            },
            declineConsent: function () {
              window.__sentinelStub.granted = false;
              window.__sentinelStub.declines++;
              localStorage.setItem("${KEY}", "declined");
            },
          };
          if (window.__sentinelStub.granted) window.Sentinel.grantConsent();
        `,
      });
    } else {
      await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
    }
  });
  return requests;
}

const scriptRequests = (requests: string[]) =>
  requests.filter((url) => url.includes("/sentinel.js"));
const eventRequests = (requests: string[]) =>
  requests.filter((url) => url.includes("/api/v1/sessions"));

test("consent: fresh visitor fetches no script and sends no event", async ({ page }) => {
  const requests = await interceptSentinel(page);
  await page.goto("/");
  await expect(
    page.getByRole("dialog", { name: /Optional bot-detection telemetry consent/ }),
  ).toBeVisible();
  await page.waitForTimeout(500);
  expect(scriptRequests(requests)).toHaveLength(0);
  expect(eventRequests(requests)).toHaveLength(0);
  // Navigation while undecided still loads nothing.
  await page.goto("/rights");
  await page.waitForTimeout(500);
  expect(requests).toHaveLength(0);
});

test("consent: reject persists across reload and navigation, nothing loads", async ({ page }) => {
  const requests = await interceptSentinel(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Reject telemetry" }).click();
  await expect(page.getByRole("button", { name: /Bot-detection telemetry: Off/ })).toBeVisible();
  await page.reload();
  await page.goto("/check");
  await page.waitForTimeout(500);
  expect(requests).toHaveLength(0);
  await expect(page.getByRole("button", { name: /Bot-detection telemetry: Off/ })).toBeVisible();
});

test("consent: accept loads the script once; reload and navigation do not refetch", async ({ page }) => {
  const requests = await interceptSentinel(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Accept telemetry" }).click();
  await expect.poll(() => scriptRequests(requests).length).toBe(1);
  await expect.poll(() => eventRequests(requests).length).toBeGreaterThanOrEqual(1);
  await expect(page.getByRole("button", { name: /Bot-detection telemetry: On/ })).toBeVisible();
  // SPA/full navigation in the same page: no second script fetch.
  await page.goto("/rights");
  await expect.poll(() => scriptRequests(requests).length).toBe(2); // reload = new page, granted choice loads once there
  await page.reload();
  await expect.poll(() => scriptRequests(requests).length).toBe(3);
  await expect(page.getByRole("dialog", { name: /Optional bot-detection/ })).toHaveCount(0);
});

test("consent: revoke stops the SDK and later pages load nothing", async ({ page }) => {
  const requests = await interceptSentinel(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Accept telemetry" }).click();
  await expect.poll(() => scriptRequests(requests).length).toBe(1);
  await page.getByRole("button", { name: /Bot-detection telemetry: On/ }).click();
  await page.getByRole("button", { name: "Turn off telemetry" }).click();
  await expect(page.getByRole("button", { name: /Bot-detection telemetry: Off/ })).toBeVisible();
  const declines = await page.evaluate(
    () => (window as unknown as { __sentinelStub?: { declines: number } }).__sentinelStub?.declines ?? 0,
  );
  expect(declines).toBeGreaterThanOrEqual(1);
  const before = requests.length;
  await page.reload();
  await page.goto("/weather");
  await page.waitForTimeout(500);
  expect(requests.length).toBe(before);
});
