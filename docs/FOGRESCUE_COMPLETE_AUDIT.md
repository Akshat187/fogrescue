# FogRescue Complete Audit — Phase 0 (13 Dec 2026)
Audit only, no code changed. Staging ~/workspace/fogrescue-github (not a git repo; snapshot-push sync to Akshat187/fogrescue main, last known live commit f654a16; branches/PRs not accessible from staging — verify on GitHub before Phase 1).

## Stack
React 19 + TypeScript + Vite + Tailwind 4 client (App.tsx 2,373 lines, single component); Node server (node:sqlite + Drizzle schema, custom HTTP index.ts, /actions RPC + /auth/*); SQLite WAL on Railway volume, Dockerfile node:22-slim. Deps: react, react-query, drizzle-orm, zod, lucide. No lint config, no CI (.github/workflows absent), no router library (hash routes).

## Baseline (run 13 Dec 2026)
Typecheck: PASS. Tests: 101/101 pass, 13 suites (~20s). Build: not rerun in audit (last verified f654a16). npm audit: endpoint error, unverified. Load: 50 concurrent, 355 req/s, 0 errors (prior run).

## Features verified in code
SMS paste + AI extract (PII masked, caps, human-check, deterministic fallback), confirmation, DGCA rules engine (rules.ts 656 lines, clause-cited, fog claimed-unverified, Skeptic Mode, rule trace), save case (hashed access key, magic link, account ownership), claim letter dispute-weather, deadlines/.ics, progress tracker, reply gap-check, AirSewa pack + readiness, WhatsApp share (no PNR), nodal directory, report-issue, register/login/forgot/reset/account (scrypt, HttpOnly cookie), PNR AES-256-GCM fail-closed, encrypted backup CLI + q6h scheduler fail-closed, 90/180d purge, /healthz minimal, security headers, back arrows, mobile bottom nav.
Missing: flight tracking API, weather/METAR, document upload/OCR, Hindi, email sending (reset + reminders), notifications, airport map, community, admin dashboard beyond owner stats, custom domain, staging, CI.

## Findings summary
See FOGRESCUE_ISSUE_REGISTER.md: 0 P0, 5 P1, 8 P2, 6 P3 (19 total).
Key: contrast bug (white-on-white, fix present in staging theme.css + contrast.test.ts, live re-verify pending), reset email not wired, backups not switched on (no storage account), Railway trial expiry ~28 Dec, no CI, App.tsx monolith, users/sessions tables in migration 0008 but absent from Drizzle schema.ts (drift risk), healthz/scheduler ops, legal source verification vs official DGCA docs + Dec 2025 fog memo, no E2E/browser tests, mobile viewport unverified.

## Verdict
NOT YET PRODUCTION READY (operations + verification gaps; code core strong).

## Roadmap
Phase1: contrast live-verify, CI workflow, schema drift fix, reset email provider, backup account+restore drill, Railway Hobby. Phase2: DGCA legal audit 50 scenarios. Phase3: Hindi + screenshot OCR. Phase4: flight/weather provider evaluation (paid, approval). Phase5: notifications, map, admin. Each: branch+PR+CI, no direct main (note: current snapshot-push workflow pushes main — change process needs owner decision).


## Phase 2 legal audit (13 Dec 2026)
Sources: DGCA CAR Sec3 Series M Part IV Rev4 25Jan2023 eff15Feb2023; Part II Rev3 24Feb2026 eff26Mar2026 (card7d/cash immediate/agent14wd); MoCA OM F.1245/629/2024-DG(Pt) 19Dec2025 fog facilitation (meals2h+ domestic, alternate, hotel overnight, refund/reroute choice). Conflict: memo mandatory care vs CAR 3.4.4 extraordinary softening -> shown uncertain. No fog cash if proven (1.5/3.3.4). Rules v1.4 verified 13Dec2026. 52 new scenario tests, total 158/158. Professional legal review still required; not legal advice.
