# FogRescue Issue Register
Updated 13 Dec 2026. Historical detail: FOGRESCUE_ISSUE_REGISTER.md (FR-001…FR-021).
## Closed in master round (code-level)
- Playwright/browser tests + axe accessibility scans (e2e-browser/, desktop + 375px mobile) — FR-010 closed.
- Turnstile env fail-closed server verification (server/src/turnstile.ts) + client widget + CSP.
- Structured JSON logs with PII scrubbing (server/src/logger.ts) wired into HTTP/inference/startup.
- Migration rollback + idempotency + upgrade tests (tests/master.test.ts).
- Load/concurrency script extended (dashboard/community) + concurrency tests — FR-018 partially (500/1000-user run still an ops exercise).
- Accessibility: skip link, landmarks, label-content-name fix found by axe, focus-visible, reduced motion, static guards + axe in browser suite.
- Docs: all 11 master docs + UI_DESIGN_SYSTEM + WINTER_DISRUPTION_ASSISTANT in docs/ — FR-015 closed.
- Dashboard + deterministic copilot + notification preferences (migration 0012).
- Document intelligence secure (validate/categorise/duplicate-hash/timeline/score/delete; no public URLs).
- Community analytics anonymised (aggregate-only, k>=5 suppression, unverified labelled).
## Closed in Weather Round 1 (13 Dec 2026)
- Fog watch refresh: manual + 10-min auto-refresh pausing hidden/offline, last attempt (IST), stale retention on failed refresh (server cache + UI banner) — tests/weather.test.ts.
- Weather last-success timestamp fixed (review 13 Dec 2026): was derived from batch generatedAt (assembly time, advances on cached/failed refresh); now lastSuccessfulFetchAt/oldestSuccessfulFetchAt from ok reports' fetchedAt only, unavailable excluded, total outage null; production failure tests (timeout/outage/stale/throttle/DB-down probes) in tests/failure-modes.test.ts. Turnstile docs reconciled (implemented all-or-none fail-closed, not a swap point; stale AI cap numbers corrected).
- Fog-risk bands relabelled "FogRescue fog-risk indicator (not an official IMD, DGCA or airport warning)" in UI/API; methodology docs/WEATHER.md.
- IST (Asia/Kolkata) date fix: weather/flight-date defaults, case event dates, community month, nodal staleness, client displays; midnight-boundary tests.
- IMD investigation (docs/WEATHER.md): api.imd.gov.in needs key + nodal-officer terms, no public licence, current_wx has no visibility. Fail-closed IMD provider abstraction behind env; METAR/Open-Meteo unchanged, no fake/scraped IMD data.
- Schematic India outline + legend + keyboard-accessible map dots; weather browser spec (label/legend/refresh/filter/keyboard/axe).
- Browser CI job defined in local .github/workflows/ci.yml only — push blocked 403 (workflows permission), owner action below.
## Owner blockers (need accounts/payment/decision — not code)
Railway Hobby payment before trial end ~28 Dec 2026 (FR-004); Resend account+domain+3 env vars (FR-002); backup storage account (B2/S3)+env+off-site restore drill (FR-003); UptimeRobot/Sentry accounts (FR-011); Turnstile site+secret keys if enabling; FlightAware key if live status wanted; custom domain (FR-013); professional legal/DPDP review (FR-005/FR-019); branch+PR process decision (FR-012); npm audit/Dependabot check (FR-014); IMD onboarding (key + station mapping + terms + live field-mapping verification) if official IMD data wanted; GitHub workflows permission / paste browser-CI job into ci.yml on GitHub (local-only, snapshot push 403).
## Open engineering (non-blocking)
App.tsx split (FR-008); legacy guest-case claim flow review (FR-017); 500/1000-concurrent load run (FR-018).
