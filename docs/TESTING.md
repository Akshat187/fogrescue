# FogRescue Testing
- `npm run typecheck` — client + server TypeScript.
- `npm test` — node:test suites in tests/ (rules/legal scenarios, auth, privacy, intelligence, weather refresh/cache/timeout/stale/filter/IMD/IST-midnight in tests/weather.test.ts, disruption, code-level verification, HTTP E2E in tests/e2e.test.ts, master round in tests/master.test.ts: Turnstile, log scrubbing, documents, dashboard/prefs, community suppression, migration rollback/idempotency, concurrency, accessibility statics).
- `npm run build` — Vite client + server tsc.
- Browser: `npx playwright install chromium` once, then `npm run test:browser` (playwright.config.ts boots the built server on a scratch DB; e2e-browser/ covers home/sample flow/delayed/dashboard/weather (indicator label, legend, refresh, filter, keyboard map dot, axe), skip link, no-overflow, axe WCAG scans; desktop + 375px mobile projects). If the Chromium download is blocked in your environment, config+specs still ship and HTTP E2E remains the gate — document the block, do not fake a pass.
- Load/concurrency: `npm run build && npm run loadtest -- 100 4` (concurrent checkRights/healthz/community/dashboard + capped AI extract; fails on >1% errors or p95 checkRights >2s locally).
Set TMPDIR to a writable workspace dir on shared machines; PLAYWRIGHT_BROWSERS_PATH likewise.
