# FogRescue — production deployment runbook

Status: **live on Railway** at
<https://fogrescue-production.up.railway.app>, auto-deployed from this
repository's `main` branch (React/Vite client + Node action server +
SQLite on a persistent volume at `/data/fogrescue.db`, single instance).
This runbook covers (1) keeping that live deployment's data safe,
(2) its configuration, and (3) the checked scale-up option (one small
VPS) if traffic outgrows Railway.

## Backups on Railway (current host — do this)

The Railway volume is the ONLY copy of every passenger's case. Treat it
that way:

1. **Nightly off-Railway copy — built in (round 4).** `npm run backup`
   writes a consistent snapshot (`VACUUM INTO`), verifies it
   (`integrity_check` + counts), AES-256-GCM encrypts it when
   `FOGRESCUE_BACKUP_KEY` is set, and uploads it to any S3-compatible
   store (AWS S3 / Cloudflare R2 / Backblaze B2) when all four
   `FOGRESCUE_BACKUP_S3_*` variables are set (see `.env.example`).
   It fails closed: partial S3 config, or uploading without an
   encryption key, is a hard error — passenger data never uploads in
   plaintext. Local copies prune after `FOGRESCUE_BACKUP_KEEP_DAYS`
   (default 30). The operator must supply their own storage account
   and key; schedule it daily (Railway cron service running
   `npm run backup`, or any external cron with volume access). A
   backup that lives only on the same volume protects against nothing.
   Restore-test any snapshot without touching the live DB:
   `npm run backup -- --verify <file>` (decrypts + integrity-checks), or
   a full restore with `npm run backup -- --restore <file> <dest.db>`
   (decrypts, verifies, writes mode 0600, refuses to overwrite).
2. **Encryption-key backup, stored separately.** `FOGRESCUE_PNR_KEY` and
   `FOGRESCUE_ADMIN_TOKEN` live in Railway environment variables; export
   copies once into the owner's password manager, never next to the DB
   backups. Losing the PNR key makes stored PNRs unreadable.
3. **Monthly restore drill.** `npm run backup -- --verify <file>` is
   the automated half (decrypt + integrity + counts; exercised in the
   test suite on a real snapshot). Monthly, also restore onto a scratch
   instance/volume, open three cases, confirm PNRs decrypt and verdicts
   render. An untested backup is a hope, not a backup. Log the date of
   the last successful drill here: **13 Dec 2026, local scratch drill
   (Phase 1):** seeded a scratch DB (1 case, 1 timeline event, all
   migrations), ran `npm run backup` with a throwaway
   `FOGRESCUE_BACKUP_KEY` → encrypted `.db.enc` snapshot, then
   `npm run backup -- --verify <file>` → "Restore test OK (encrypted,
   1 case(s), 1 timeline event(s), integrity ok)"; scratch files deleted.
   This proves the encrypt→decrypt→verify path locally only. Still NOT
   done: off-site upload/restore from B2/S3 and a full scratch-instance
   restore of production data — both wait on the owner's storage
   account + env vars (FR-003).
4. **Single instance only.** Never scale the Railway service past one
   replica against the same SQLite file; two writers corrupt it.
5. **Build:** `railpack.json` + `.dockerignore` in the repo root pin the
   build to npm (`npm ci`, `npm run build`, `npm start`) and exclude the
   stale `bun.lock` from the build context, so Railpack never picks Bun.
   The `RAILPACK_*_CMD` environment overrides set during first deploy
   are now redundant and can be removed.
6. **If the volume is lost:** redeploy from GitHub, restore the newest
   off-Railway database, verify the PNR key matches (step 2), and only
   then reopen traffic.

## Target architecture — scale-up option (10,000 total users, beginner-operated)

| Piece | Choice | Why |
|---|---|---|
| Compute | AWS Lightsail, Mumbai (ap-south-1), 2 GB RAM / 1 vCPU | ~₹850–1,700/mo, fixed price, one box to understand |
| Runtime | Node.js 22.12+ under systemd (`npm ci && npm run build && npm start`) | No container layer to learn; the build is plain `tsc` + Vite |
| Data | SQLite on the instance disk, WAL mode, `busy_timeout=5000` (set by the server) | Fine at this scale; **never** put the DB on serverless/ephemeral storage |
| Backups | Nightly snapshot of the DB file to S3 (or Litestream → S3/R2) | Point-in-time recovery; test a restore monthly |
| HTTPS / edge | Caddy (automatic TLS) behind Cloudflare free tier | Free WAF/DDoS shield, cache for static assets |
| Domain | Owner's domain, ~₹800/yr | Cloudflare DNS |
| Errors | Sentry (free tier), PII scrubbing ON | Crash alerts without leaking PNR/names |
| Uptime | UptimeRobot free, 5-min checks on `/healthz` | Owner gets emailed on downtime |
| Email | Resend (built in for password reset, env-gated — see Accounts); SES/Resend later for reminders | Deadline reminder emails — see "Reminder readiness" |

Estimated running cost: **₹1,500–3,000/month + AI inference usage** if an
inference provider is configured. Without one, the deterministic
fallbacks run and inference costs are zero.

## Configuration (environment only — never commit secrets)

The app does not load a `.env` file; set these in the systemd unit /
deployment environment. See `.env.example` for the full list.

| Variable | Required for | Notes |
|---|---|---|
| `FOGRESCUE_PNR_KEY` | Storing PNRs | Base64, exactly 32 bytes: `openssl rand -base64 32`. **Fail closed:** without a valid key the server refuses to store a PNR (cases still save without one) and logs a startup warning. |
| `FOGRESCUE_ADMIN_TOKEN` | Owner mode / site health | Long random token: `openssl rand -hex 32`. Without it owner mode is disabled for everyone. |
| `FOGRESCUE_OWNER_ID` | Owner-bound cases | Stable identity string; set once, do not change (see below). |
| `FOGRESCUE_DB_PATH` | — | Default `data/fogrescue.db`; point it at persistent disk. |
| `PORT` / `HOST` | — | Default `8787` / `0.0.0.0`; bind `127.0.0.1` behind Caddy. |
| `INFERENCE_API_KEY` / `INFERENCE_MODEL` / `INFERENCE_BASE_URL` | AI extraction | Optional; deterministic fallbacks otherwise. |

### PNR key handling — read before launch

- PNRs are stored AES-256-GCM encrypted (`cases.pnr_enc`, format
  `v1.<iv>.<ciphertext+tag>`); the key lives **only** in the
  environment, never in the database, so a leaked DB file alone cannot
  decrypt PNRs.
- Back the key up separately from DB backups. **Losing it makes stored
  PNRs unreadable** (the case page then shows a clear operator error;
  the rest of the case is intact).
- There is no re-encryption tool yet: rotating the key orphans PNRs
  encrypted under the old key. Keep the old key configured until those
  cases are deleted/purged, or accept losing the PNR field.
- Only `cases.pnr_enc` holds the full PNR (13 Dec 2026 verification):
  evidence text, the stored claim letter, notes and events are scrubbed
  of the PNR at rest (`scrubPnr`, any case); the owner's letter is
  rehydrated on read so it stays sendable, and privacy export scrubs
  title/reason/events/notifications too. Still treat the DB file and
  its backups as sensitive (names, contacts, evidence).
- Legacy rows are upgraded in place on owner open: plaintext access
  tokens become SHA-256 hashes and legacy plaintext PNR fields in
  evidence/letter are scrubbed; `pnr_enc` remains the only full-PNR store.

### Access model — accounts + guest checker

Standalone FogRescue has real user accounts (register/login, scrypt
password hashes, HttpOnly session cookies; saving a case requires login
and cases are owned by the user). Guests may check rights without an
account; legacy guest cases:
each case carries an unguessable access token kept in their browser,
and every case action requires it. The single exception is the site
operator: presenting `FOGRESCUE_ADMIN_TOKEN` (pasted on the Cases
page, kept in `sessionStorage`, sent as the `x-fogrescue-admin-token`
header, compared timing-safely) unlocks **owner mode** — site health,
the retention sweeper action, and cases bound to the owner identity
(`cases.owner_id = "owner:<FOGRESCUE_OWNER_ID>"`, set when a case is
created or first opened in owner mode). The admin token alone does
**not** open guest cases; only owner-bound cases or cases whose access
token is presented.

**Accounts:** session verification lives in `server/src/index.ts` /
`server/src/auth.ts`, populating the action context
(`createActionContext` in `server/src/runtime.ts`). Passwords are
scrypt-hashed; reset tokens are single-use and hashed at rest.
Reset-email delivery is built in (`server/src/mailer.ts`, Resend REST
API via fetch, no SDK) but env-gated all-or-none: set
`FOGRESCUE_RESEND_API_KEY` + `FOGRESCUE_MAIL_FROM` +
`FOGRESCUE_PUBLIC_URL` (https in production) and `/auth/forgot` emails a
`<public-url>/reset?token=…` link (1-hour, single-use). Partial/invalid
config sends nothing and logs a warning naming the missing vars; the
token is never disclosed in production and the response is the same
generic message either way. Owner steps to switch it on: create a
Resend account, verify the sending domain (add the SPF/DKIM DNS records
Resend shows), create an API key, set the three env vars on Railway,
then request a reset for a real account and confirm delivery (FR-002).
Until then forgot-password remains unusable in production.

## What is already built in the app (do not rebuild)

- **Deadlines & reminders**: `server/src/deadlines.ts` (unit-tested)
  computes CAR Part II refund due dates (card 7 days, cash immediate,
  agent/portal 14 working days), the 7-day follow-up nudge, the 30-day
  AirSewa escalation nudge, and retention warnings; `getReminders`
  serves them and the Cases page renders them.
- **Abuse protection**: per-device hourly AI cap (10/hr, opaque
  browser device id — deliberately not IP-based, Indian mobile users
  share CGNAT IPs), per-feature hourly caps (30/hr), a 200/day
  kill switch, 3,000-char paste caps, and a one-time human-check
  challenge gate that engages under burst load (≥15 AI calls/feature/
  hour; `createChallenge` / `consumeChallenge`). Caps are env-tunable
  downward only. Note an arithmetic question only slows naive bots —
  enable Turnstile (below) before sharing a public link.
- **Cloudflare Turnstile (implemented)**: server verification in
  `server/src/turnstile.ts`, wired into `guardAiCall`
  (`server/src/actions.ts`) ahead of the arithmetic challenge, with the
  client widget + CSP for challenges.cloudflare.com. All-or-none:
  set BOTH `FOGRESCUE_TURNSTILE_SITE_KEY` and
  `FOGRESCUE_TURNSTILE_SECRET_KEY` (owner creates the widget in the
  Cloudflare dashboard for the production hostname) or NEITHER.
  Partial config fails closed — AI actions pause with an honest
  message; siteverify failure/timeout also fails closed. With neither
  key set, the arithmetic burst challenge is the human check.
- **Auto-delete**: resolved/closed cases untouched for 180 days are
  permanently deleted with their timelines, plus expired challenges
  and AI-usage rows older than 90 days. Run the sweeper daily:
  `npm run purge` (after `npm run build`) from cron or a systemd
  timer. The same `purgeOldCases` action is callable in owner mode.
  Example cron entry (03:30 daily, adjust paths/user):
  `30 3 * * * cd /srv/fogrescue && FOGRESCUE_DB_PATH=/srv/fogrescue/data/fogrescue.db /usr/bin/npm run purge >> /var/log/fogrescue-purge.log 2>&1`
- **Monitoring readiness**: `GET /healthz` for uptime checks;
  owner-only `getStats` returns case counts by status, AI usage vs
  caps, privacy-safe event counts (`app_events` stores kind +
  timestamp only — never PNR, names, text, or case ids), and active
  challenges. It is rendered as the site-health panel in owner mode,
  or callable directly:
  `curl -s -H "x-fogrescue-admin-token: $FOGRESCUE_ADMIN_TOKEN" -H 'content-type: application/json' -d '{"action":"getStats","args":{}}' https://<domain>/actions`
  Alert on AI calls > 80% of the daily cap.
- **Reminder readiness**: no reminder email is sent today (password-reset
  email via Resend is separate — see Accounts above). A reminder worker =
  a small scheduled job that recomputes `getReminders`-equivalent
  deadlines per case and sends via SES/Resend to users who opted in;
  no new deadline logic is needed, but it does need real accounts (or
  per-case opt-in contact capture) first — see the auth slot above.
- **Migrations**: `drizzle/*.sql` apply automatically on server start
  (and on `npm run purge`), including round-3 migration `0005`
  (access_token_hash, ai_calls.client_id, access_attempts) on existing
  databases; legacy plaintext access tokens upgrade to hashes on first
  successful open. Back up the DB file before upgrading.

## Monitoring (round 4)

- `GET /healthz` → `{ok:true}` only (minimal by design — no counts, no
  scheduler detail, no personal data); HTTP 503 `{ok:false,db:"error"}`
  if the database stops answering. Security headers (CSP, frame deny,
  nosniff, referrer/permissions policy) are set on all responses and
  covered by tests. Point UptimeRobot or Better Stack (free tiers) at
  it every 1–5 minutes and alert the owner by email/Telegram.
- Owner site-health panel (Cases page, admin token) shows case counts,
  AI usage vs caps, and privacy-safe event counts — check it after any
  fog-morning traffic spike; AI caps are the spend kill-switch.
- Still to wire by the operator (needs their accounts): Sentry with PII
  scrubbing for crash alerts, and a hard spend cap on the inference
  provider dashboard if `INFERENCE_API_KEY` is ever configured.
- Trial-expiry watch: the Railway trial that hosts production ends
  ~28 Dec 2026 (16 days / $4.08 left at sign-in on 12 Dec). Upgrade to
  Hobby ($5/mo) or migrate at least 5 days before expiry; backups above
  must be running before that date either way.

## Launch checklist

1. Create the Lightsail instance (Ubuntu LTS, Mumbai), smallest 2 GB plan.
2. Install Node.js 22.12+; clone the repo; `npm ci && npm run build`.
3. Create the systemd unit running `npm start` as a non-root user with
   `HOST=127.0.0.1`, `FOGRESCUE_DB_PATH` on persistent disk, and the
   secrets above in an `EnvironmentFile` with `600` permissions.
4. Generate `FOGRESCUE_PNR_KEY` and `FOGRESCUE_ADMIN_TOKEN`; store
   copies in a password manager (separately from DB backups).
5. Put Caddy in front for HTTPS; add the domain in Cloudflare, proxy on.
6. Schedule `npm run purge` daily (cron/systemd timer above).
7. Turn on Turnstile (implemented; set both keys, item above) before
   any public link is shared, and test one AI action end to end.
8. Configure Sentry (PII scrubbing on) + UptimeRobot on `/healthz`;
   test one alert each.
9. Nightly DB snapshot to S3; do one full restore drill on a scratch
   instance before launch. Verify a restored case still decrypts its
   PNR with the backed-up key.
10. Soft launch to 50–200 users; watch site health + extraction
    corrections for a week; fix the top issues; then open publicly.
11. Keep the rules version + "last verified" date current: re-verify
    the DGCA CAR text each fog season (Dec–Jan) and after any DGCA
    circular.

## Rollback

Keep the previous build directory (or git tag) on the instance; a bad
deploy rolls back by pointing systemd at it and restarting. The DB
snapshot from the night before is the data rollback point — note that
rolling the code back across migration `0005` is safe (older code
ignores the new columns/tables), but rolling the DB back loses cases
created since. Never run two server processes against the same SQLite
file.

## Phase 1 operations (13 Dec 2026)

- **In-server backup schedule (q6h, fail-closed):** set `FOGRESCUE_BACKUP_KEY`
  plus all four `FOGRESCUE_BACKUP_S3_*` vars and the server backs up every
  6 hours automatically (first run ~1 min after boot), plus a daily retention
  purge. Backblaze B2 (free 10 GB): endpoint
  `https://s3.<region>.backblazeb2.com`, region e.g. `us-west-004`, bucket +
  application key from the B2 console. Partial config schedules nothing and
  says so in startup logs (`/healthz` stays minimal `{ok:true}` and
  exposes no scheduler detail). `FOGRESCUE_BACKUP_SCHEDULE=off` disables;
  `FOGRESCUE_BACKUP_INTERVAL_HOURS` overrides 6 (clamped 1–24).
  **Restore test (do monthly):** download newest `.enc` from B2, then
  `FOGRESCUE_BACKUP_KEY=... npm run backup -- --verify <file>` — decrypts,
  integrity-checks, prints case/event counts, never touches the live DB.
  Full drill: restore onto a scratch volume, open 3 cases, check PNRs decrypt.
- **Retention:** `FOGRESCUE_RETENTION_DAYS=90` for the stricter 90-day purge
  of resolved/closed cases (default 180, clamped 30–365).
- **AI caps:** 30/hr/feature, 200/day kill-switch, 10/hr/device (requests
  without a device id share one bucket), 3,000-char paste cap, human-check
  gate at 15/hr. `FOGRESCUE_AI_*_CAP` env vars can only lower these.
  Still set a hard spend cap on the inference provider dashboard.
- **Issue reports:** footer "Report a wrong rule or bounced email" stores
  PII-masked reports; owner sees the last 7 days in site health
  (`getStats.recentIssueReports`). Review weekly.
- **Nodal contacts quarterly check:** each directory entry carries
  `lastVerified`; next due = +90 days (12 Dec 2026 → 12 Mar 2027). Re-check
  every airline's official grievance page, update `lastVerified` in
  `server/src/nodal.ts`, note bounced-email reports. `getStats` flags
  `staleContactAirlines` automatically. Put a calendar reminder for
  12 Mar 2027, 10 Jun 2027, 8 Sep 2027, 7 Dec 2027.
- **Load test:** `npm run build && npm run loadtest -- 50 4` (50 concurrent
  users, scratch DB, deterministic fallback — no AI spend).

- **CI (Phase 1, FR-006):** `.github/workflows/ci.yml` runs on every push
  and pull request: Node 22, `npm ci`, `npm run typecheck`, `npm test`,
  `npm run build` (owner added the workflow to GitHub in 5d7a956; pushes
  trigger it). A **browser job** (Playwright Chromium + axe, including the
  weather spec) is defined in the local `ci.yml` but is **local-only**:
  snapshot pushes touching `.github/workflows/` are blocked with 403
  because the GitHub App lacks the workflows permission. Owner action:
  paste the browser job into the workflow on GitHub (or grant the App
  workflows permission), then confirm the Actions run is green — do not
  claim browser CI green before that.
- **Schema drift guard (Phase 1, FR-007):** `users`/`sessions`/
  `password_resets` are now declared in `server/src/schema.ts` matching
  `drizzle/0008_users_sessions.sql` exactly (including
  `idx_sessions_user`); `tests/phase1-foundation.test.ts` compares the
  Drizzle definitions against a freshly migrated database.

## Winter Disruption Assistant (`/delayed`)

Delayed-flight page: official airline manage-booking links only (seat
availability always `unknown`, no prices shown — no inventory provider),
PNR-free family ETA message the passenger sends themselves (WhatsApp /
share / copy), origin weather as context only, deterministic DGCA verdict.
No new env vars; live flight status still needs the optional FlightAware
key and fails closed without it.

## Fog watch weather (`/weather`, Weather Round 1)

No env vars are required: METAR (AviationWeather) + Open-Meteo fallback
serve by default, cached 10 minutes server-side; the page auto-refreshes
every 10 minutes while visible (pauses hidden/offline), manual refresh is
throttled to 1/min/airport, and failed refreshes retain last successful
data labelled stale. Batch `generatedAt` is assembly time only;
`lastSuccessfulFetchAt`/`oldestSuccessfulFetchAt` come from ok reports'
`fetchedAt` (unavailable entries never count; total outage = null). Bands are the **FogRescue fog-risk indicator (not an
official IMD, DGCA or airport warning)** — methodology in
`docs/WEATHER.md`. Optional IMD: after IMD onboarding/terms agreement set
both `FOGRESCUE_IMD_API_KEY` and `FOGRESCUE_IMD_STATION_IDS` (JSON
IATA -> station id); partial/invalid config fails closed with IMD off.
Do not set IMD vars with a key/mapping obtained outside IMD's terms, and
verify the response field mapping live before trusting IMD values.
