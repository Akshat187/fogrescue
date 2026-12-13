# FogRescue Issue Register — Phase 0 (13 Dec 2026)
| ID | Sev | Category | File/Location | Evidence | Impact | Fix | Test | Status |
|---|---|---|---|---|---|---|---|---|
| FR-001 | P1 | Frontend/UX | client/src/theme.css, App.tsx | Live check 13 Dec: near-white text on light bg; contrast fix pushed (eae55bd), live re-verification pending (parent/browser) | Users cannot read verdict | Force light tokens, re-verify live screenshot | contrast.test.ts + browser check | In Progress (fix pushed, live unverified) |
| FR-002 | P1 | Auth | server/src/mailer.ts, auth.ts, index.ts /auth/forgot | Phase 1 local: Resend mailer built, all-or-none env (FOGRESCUE_RESEND_API_KEY+FOGRESCUE_MAIL_FROM+FOGRESCUE_PUBLIC_URL), partial=no send+warn, token never disclosed in prod; no Resend account/domain/env yet | Forgot-password unusable until owner configures mail | Owner: Resend account, verify domain SPF/DKIM, set 3 env vars, live reset test | phase1-foundation.test.ts (injected fetch) + live E2E pending | In Progress (code done local/unpushed; owner-blocked) |
| FR-003 | P1 | Backup/DR | server/src/backup.ts, scheduler.ts | Phase 1 local drill 13 Dec 2026: scratch DB (1 case/1 event) encrypted backup + `--verify` OK, integrity ok (see DEPLOY.md); no storage account/env, scheduler fail-closed idle, off-site restore untested | Data loss if volume fails | Owner: B2/S3 account + env, off-site restore drill | Local drill done; off-site restore test pending | In Progress (local drill done; owner-blocked) |
| FR-004 | P1 | Deployment | Railway trial | Trial ends ~28 Dec 2026, no payment | Site down peak fog | Hobby $5 decision (owner) | Live after upgrade | Open |
| FR-005 | P1 | Legal | server/src/rules.ts | Rules secondary-source verified; official DGCA CAR + Dec 2025 fog memo reconciliation pending | Wrong entitlement risk | Legal audit, 50 scenarios, versioning | Rules tests | Open |
| FR-006 | P2 | CI/CD | .github/workflows/ci.yml | Phase 1 local: workflow added (Node 22, npm ci, typecheck/test/build on push+PR); not yet pushed, no GitHub run yet; still no lint | Regressions reach main | Push and confirm first CI run green; lint later | CI green (pending push) | In Progress (workflow added local/unpushed) |
| FR-007 | P2 | Database | server/src/schema.ts vs drizzle/0008 | Phase 1 local: users/sessions/password_resets added to schema.ts matching 0008 exactly incl. idx_sessions_user | Drift, type unsafety | Done locally; push with Phase 1 | phase1-foundation.test.ts vs freshly migrated DB | Fixed (local, unpushed) |
| FR-008 | P2 | Frontend | client/src/App.tsx 2373 lines | Monolith component | Maintainability | Split pages/components | Existing tests | Open |
| FR-009 | P2 | Features | — | No Hindi, screenshot OCR, flight/weather APIs, notifications, map | Adoption/trust gaps | Phase 3-5, provider approval | Feature tests | Open |
| FR-010 | P2 | Testing | tests/ | No E2E/browser/mobile viewport tests; artifact /_viewer 503 unverified | UI bugs escape (FR-001) | Playwright smoke + 375px check | E2E suite | Open |
| FR-011 | P2 | Ops | /healthz, scheduler | No UptimeRobot/Sentry alerts configured | Silent outage | Free monitors (owner accounts) | Alert test | Open |
| FR-012 | P2 | Process | snapshot-push to main | Master prompt requires branch+PR; current workflow pushes main directly | Review bypass | Owner decision, PR workflow | — | Open |
| FR-013 | P2 | Trust | domain | railway.app subdomain, no custom domain | Passenger trust | Domain ~₹900/yr | DNS/HTTPS check | Open |
| FR-014 | P3 | Deps | package.json | npm audit endpoint error, unverified vulns | Unknown risk | Re-run audit/Dependabot | Audit clean | Open |
| FR-015 | P3 | Docs | README/DEPLOY | Docs updated f654a16, audit docs new, 9 master docs missing | Onboarding | Create remaining docs phase-wise | Review | Open |
| FR-016 | P3 | UX | App.tsx | Login button label/back fallback fixed, pushed with contrast fix (eae55bd), live unverified | Confusion | Live re-check with FR-001 | Browser check | In Progress (fix pushed, live unverified) |
| FR-017 | P3 | Data | cases table | Legacy guest cases + account cases coexist | Ownership complexity | Migration/claim flow review | Ownership tests | Open |
| FR-018 | P3 | Perf | SQLite single replica | WAL tuned, 50-user load pass, 1000 concurrent untested | Fog spike risk | Load test 500/1000 | Load report | Open |
| FR-019 | P3 | Privacy | DPDP | Privacy/terms exist, professional legal review pending | Compliance claim risk | Legal review | — | Open |
Counts: P0 0, P1 5, P2 8, P3 6. Total 19.
