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
## Owner blockers (need accounts/payment/decision — not code)
Railway Hobby payment before trial end ~28 Dec 2026 (FR-004); Resend account+domain+3 env vars (FR-002); backup storage account (B2/S3)+env+off-site restore drill (FR-003); UptimeRobot/Sentry accounts (FR-011); Turnstile site+secret keys if enabling; FlightAware key if live status wanted; custom domain (FR-013); professional legal/DPDP review (FR-005/FR-019); branch+PR process decision (FR-012); npm audit/Dependabot check (FR-014).
## Open engineering (non-blocking)
App.tsx split (FR-008); legacy guest-case claim flow review (FR-017); 500/1000-concurrent load run (FR-018).
