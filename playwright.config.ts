// Playwright browser tests (13 Dec 2026). Boots the BUILT server on a
// scratch database — run `npm run build` first, then `npm run test:browser`.
// First time only: `npx playwright install chromium` (downloads Chromium).
// In CI/sandboxes where the browser download is blocked, the HTTP E2E
// suite (tests/e2e.test.ts, part of `npm test`) still covers the flows;
// see docs/TESTING.md. Set PLAYWRIGHT_BROWSERS_PATH to keep the browser
// under TMPDIR on shared machines.
import { defineConfig, devices } from "@playwright/test";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { SENTINEL_FIXTURE_INTEGRITY } from "./e2e-browser/sentinel-fixture";

const PORT = 18788;
const dbPath = join(process.env.TMPDIR ?? tmpdir(), `fogrescue-playwright-${process.pid}.db`);

export default defineConfig({
  testDir: "./e2e-browser",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  // GitHub reporter in CI surfaces the failing test as a check annotation.
  reporter: process.env.CI ? [["github"], ["list"]] : [["list"]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"] } },
    {
      name: "mobile-375",
      use: { ...devices["Pixel 7"], viewport: { width: 375, height: 812 } },
    },
  ],
  webServer: {
    command: "node server/dist/index.js",
    url: `http://127.0.0.1:${PORT}/healthz`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      ...process.env,
      PORT: String(PORT),
      HOST: "127.0.0.1",
      FOGRESCUE_DB_PATH: dbPath,
      FOGRESCUE_BACKUP_SCHEDULE: "off",
      FOGRESCUE_PURGE_SCHEDULE: "off",
      // Mail "configured" with test-only values so register/forgot UI is
      // enabled by default; fail-closed specs mock getPublicConfig.
      // No real email is sent by these tests.
      FOGRESCUE_RESEND_API_KEY: "playwright-test-only",
      FOGRESCUE_MAIL_FROM: "FogRescue <reset@example.in>",
      FOGRESCUE_PUBLIC_URL: `http://127.0.0.1:${PORT}`,
      // Deterministic fallback extraction in tests: no AI spend, no keys.
      INFERENCE_API_KEY: "",
      INFERENCE_MODEL: "",
      // P0-5 consent gate: a fake SentinelTrace origin the consent spec
      // route-intercepts, so script/event requests are countable and no
      // real telemetry endpoint is ever contacted by tests.
      SENTINELTRACE_ORIGIN: "https://sentinel.example.test",
      SENTINELTRACE_SITE_ID: "site_playwright_test",
      // Test-only SRI hash of the exact route-intercepted fixture bytes.
      // Server ignores this for the exact production origin.
      SENTINELTRACE_TEST_SCRIPT_INTEGRITY: SENTINEL_FIXTURE_INTEGRITY,
    },
  },
});
