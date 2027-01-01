import { test, expect, type Page } from "@playwright/test";
import { SENTINEL_FIXTURE_BODY, SENTINEL_TEST_KEY } from "./sentinel-fixture";

// P0-5 consent gate: the external sentinel.js script must not be
// fetched, and no telemetry event sent, before explicit opt-in.
// The fake origin (playwright.config.ts) is route-intercepted. The
// fixture mirrors the served SDK v1.4.6 consent contract realistically:
// listeners attach only while granted, interactions queue pending
// mouse/scroll/click/keyboard/input/paste metadata, a periodic flush
// posts queued metadata (never field values), pagehide queues a final
// sendBeacon only while granted, decline clears pending events and
// stored visitor/tab/journey/previous/pending IDs and blocks later
// flushes/beacons but keeps page-visit/session, journey,
// previous-visit and pending-previous-visit IDs in memory (same-page
// re-grant reuses/sends those and mints new visitor/tab IDs), and
// password/data-private fields are excluded from keyboard/input/paste
// metadata, and
// re-grant reuses the already-loaded SDK instead of fetching it again.
// The flush interval is shortened for tests; no real endpoint is
// contacted.
const KEY = SENTINEL_TEST_KEY;

type CapturedRequest = { url: string; body: string };

async function interceptSentinel(page: Page, opts: { scriptDelayMs?: number; alterScriptBytes?: boolean } = {}) {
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
        headers: { "access-control-allow-origin": "*" },
        body: opts.alterScriptBytes ? `${SENTINEL_FIXTURE_BODY}\n/* intentional SRI mismatch */` : SENTINEL_FIXTURE_BODY,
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
  const field = page.locator('input:not([data-private="true"])').first();
  await field.click({ force: true });
  await field.pressSequentially("DO_NOT_SEND_123");
  await field.evaluate((element) => {
    const target = element as HTMLInputElement;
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
          visitorId: string; journeyId: string; tabId: string; sessionId: string; previousVisitId: string; pendingPreviousVisitId: string; beacons: number;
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
          tabId: stub.tabId, sessionId: stub.sessionId, previousVisitId: stub.previousVisitId, pendingPreviousVisitId: stub.pendingPreviousVisitId, beacons: stub.beacons,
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
  await expect(page.getByText(/tab, session\/page-visit, previous-visit, pending-previous-visit/)).toBeVisible();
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
  expect(bodies).toContain('"previous_visit_id":"previous-visit-fixture"');
  expect(bodies).toContain('"pending_previous_visit_id":"pending-previous-visit-fixture"');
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
  expect(revoked?.previousVisitId).toBe("previous-visit-fixture");
  expect(revoked?.pendingPreviousVisitId).toBe("pending-previous-visit-fixture");
  expect(await page.evaluate(() => [sessionStorage.getItem("ws_prev_visit_id"), sessionStorage.getItem("ws_pending_prev_visit_id")])).toEqual([null, null]);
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
  // Same-page re-accept: journey/session/previous/pending reused and
  // sent again, visitor/tab newly minted.
  expect(regranted?.journeyId).toBe("journey-fixture");
  expect(regranted?.sessionId).toBe("session-fixture");
  expect(regranted?.previousVisitId).toBe("previous-visit-fixture");
  expect(regranted?.pendingPreviousVisitId).toBe("pending-previous-visit-fixture");
  await expect.poll(() => eventBodies(requests).split("pending-previous-visit-fixture").length).toBeGreaterThan(2);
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

test("consent: private PNR/evidence field sends no value or field metadata", async ({ page }) => {
  const requests = await interceptSentinel(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Accept telemetry" }).click();
  await expect.poll(() => scriptRequests(requests).length).toBe(1);
  await expect.poll(() => eventRequests(requests).length).toBeGreaterThanOrEqual(1);
  const field = page.locator("#sms-input");
  await expect(field).toHaveAttribute("data-private", "true");
  const before = eventBodies(requests);
  const counts = (body: string) => ["keyboard", "input", "paste"].map((type) => body.split(`"type":"${type}"`).length - 1);
  const beforeCounts = counts(before);
  await field.click({ force: true });
  await field.pressSequentially("PNRSECRET123");
  await field.evaluate((element) => {
    const target = element as HTMLTextAreaElement;
    target.value = "PNRSECRET123456";
    target.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste", data: "456" }));
    target.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(800);
  const after = eventBodies(requests);
  expect(after).not.toContain("PNRSECRET");
  expect(counts(after)).toEqual(beforeCounts);
});


test("consent: SRI mismatch blocks altered SDK execution and telemetry", async ({ page }) => {
  const requests = await interceptSentinel(page, { alterScriptBytes: true });
  await page.goto("/");
  await page.getByRole("button", { name: "Accept telemetry" }).click();
  await expect.poll(() => scriptRequests(requests).length).toBe(1);
  await page.waitForTimeout(500);
  // The response was fetched, but its altered bytes do not match the
  // configured SRI digest, so the browser must not execute the SDK.
  expect(await stubState(page)).toBeNull();
  await interact(page);
  await page.waitForTimeout(900);
  expect(eventRequests(requests)).toHaveLength(0);
  expect(await stubState(page)).toBeNull();
});


test("consent: real PNR, name, email and password fields send no value or field metadata", async ({ page }) => {
  const requests = await interceptSentinel(page);
  await page.goto("/");
  await page.getByRole("button", { name: "Accept telemetry" }).click();
  await expect.poll(() => scriptRequests(requests).length).toBe(1);

  // Open the real rights form and reveal the real case-identity fields.
  await page.goto("/check");
  await page.getByRole("button", { name: "Flight cancelled" }).click();
  await page.getByRole("combobox", { name: "Airline" }).fill("IndiGo");
  await page.getByLabel("Flight number").fill("6E123");
  await page.getByLabel("From airport or city").fill("Delhi");
  await page.getByLabel("To airport or city").fill("Hyderabad");
  await page.getByLabel("Flight date (DD/MM/YYYY)").fill("01/01/2027");
  await page.getByRole("button", { name: "Show my rights" }).click();
  await expect(page.getByLabel("PNR")).toBeVisible({ timeout: 15000 });

  const fields = [
    { locator: page.getByLabel("Full name as on ticket"), value: "PRIVATE_NAME_AKSHAT" },
    { locator: page.getByLabel("Your email or phone"), value: "private.email@example.test" },
    { locator: page.getByLabel("PNR"), value: "PRIVATEPNR123" },
  ];
  for (const item of fields) await expect(item.locator).toHaveAttribute("data-private", "true");
  await expect.poll(() => eventRequests(requests).length).toBeGreaterThan(0);
  const counts = (body: string) => ["keyboard", "input", "paste"].map((type) => body.split(`"type":"${type}"`).length - 1);
  const beforeCounts = counts(eventBodies(requests));

  for (const item of fields) {
    await item.locator.click({ force: true });
    await item.locator.pressSequentially(item.value);
    await item.locator.evaluate((element, value) => {
      const target = element as HTMLInputElement;
      target.value = value + "_PROGRAMMATIC";
      target.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste", data: value }));
      target.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true }));
    }, item.value);
  }
  await page.waitForTimeout(900);
  const after = eventBodies(requests);
  for (const item of fields) {
    expect(after).not.toContain(item.value);
    expect(after).not.toContain(item.value + "_PROGRAMMATIC");
  }
  expect(counts(after)).toEqual(beforeCounts);

  // Password is tested on its actual login page after navigation so the
  // prior PNR/name/email locators remain attached during their assertions.
  await page.goto("/login");
  const password = page.getByLabel("Password");
  await expect(password).toBeVisible();
  await expect(password).toHaveAttribute("data-private", "true");
  const passwordBefore = counts(eventBodies(requests));
  await password.click({ force: true });
  await password.pressSequentially("PRIVATE_PASSWORD_123");
  await password.evaluate((element) => {
    const target = element as HTMLInputElement;
    target.value = "PRIVATE_PASSWORD_123_PROGRAMMATIC";
    target.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste", data: "PRIVATE_PASSWORD_123" }));
    target.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true }));
  });
  await page.waitForTimeout(900);
  const passwordAfter = eventBodies(requests);
  expect(passwordAfter).not.toContain("PRIVATE_PASSWORD_123");
  expect(passwordAfter).not.toContain("PRIVATE_PASSWORD_123_PROGRAMMATIC");
  expect(counts(passwordAfter)).toEqual(passwordBefore);
});
