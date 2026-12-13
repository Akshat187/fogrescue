// Real-browser smoke + accessibility tests (Playwright/Chromium).
// Covers the passenger journeys that HTTP tests cannot see: rendering,
// navigation, the sample-message rights flow, dashboard, delayed page,
// keyboard skip link, mobile layout, and axe-core WCAG scans.
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

test("home renders hero, paste box and honest fog rule", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Your journey doesn't stop at a delay/ })).toBeVisible();
  await expect(page.getByLabel(/Paste your cancellation \/ delay SMS or email/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Check my rights/ }).first()).toBeVisible();
});

test("sample message flows to the confirmation/rights screen", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Try a sample message/ }).click();
  await page.locator("main").getByRole("button", { name: "Check my rights", exact: true }).click();
  // Extraction (deterministic fallback) lands on the check screen with
  // facts to confirm before any verdict is trusted.
  await expect(page).toHaveURL(/\/check/);
  await expect(page.locator("main")).toContainText(/IndiGo|6E/i, { timeout: 15_000 });
});

test("delayed page: honest no-fake-status copy and form", async ({ page }) => {
  await page.goto("/delayed");
  await expect(page.getByRole("heading", { name: /My flight is delayed/ })).toBeVisible();
  await expect(page.locator("main")).toContainText(/No fake seats, no fake prices/);
  await expect(page.getByLabel("Flight number")).toBeVisible();
});

test("dashboard renders copilot, preferences prompt and unverified community panel", async ({ page }) => {
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Your dashboard" })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Copilot/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Notification preferences" })).toBeVisible();
  await expect(page.locator("main")).toContainText(/unverified/i);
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
