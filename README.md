# FogRescue

India's fog-disruption passenger caseworker.

Paste an airline cancellation or delay SMS and FogRescue extracts the flight
details, checks the official DGCA passenger-rights rules (CAR Section 3,
Series M, Part IV) clause by clause, and tells you exactly what you are
entitled to — alternate flight or full refund, meals, hotel, and refund
deadlines. Fog is an extraordinary circumstance, so cash compensation is not payable
when fog is the proven cause; FogRescue states that honestly instead of
promising money that is not owed, never assumes fog when the airline has
not said so, and flags cases that need a human look. It is live at
<https://fogrescue-akshat.centralindia.cloudapp.azure.com>.

Features:

- Evidence extraction from cancellation/delay messages
- Clause-cited DGCA entitlement verdict with uncertainty shown, the
  airline's stated reason, a needs-a-human outcome where the table cannot
  decide, and a disclaimer on every result, letter, pack, and report
- Saved cases with claim-letter drafts, a 7-step progress tracker with
  next action + next deadline date, and refund-deadline tracking
  (all day math in IST, never server timezone)
- WhatsApp share / copyable rights report built from flight facts only —
  it structurally cannot contain your PNR, name, or contact details
- Deadline reminders (CAR Part II refund due dates, follow-up and
  AirSewa escalation nudges) on the Cases page
- Airline-reply gap check with follow-up drafts
- AirSewa-ready grievance pack
- DGCA rights guide and FAQ
- PNR encrypted at rest (AES-256-GCM, key from the environment),
  masked in every view
- AI abuse guards: per-device hourly cap (10/hr, deliberately not
  IP-based), per-feature hourly caps (30/hr), a 200/day kill switch, a
  one-time human-check challenge gate under burst load, and optional
  Cloudflare Turnstile (implemented, all-or-none fail-closed:
  `server/src/turnstile.ts`; set both
  `FOGRESCUE_TURNSTILE_SITE_KEY` + `FOGRESCUE_TURNSTILE_SECRET_KEY`
  or neither — partial config pauses AI actions)
- Case access keys stored only as SHA-256 hashes; 10 wrong attempts lock
  a case's key access for an hour; keys travel in request bodies, never URLs
- Finished cases auto-delete after 180 days (90 with `FOGRESCUE_RETENTION_DAYS=90`); daily purge + q6h encrypted off-site backup run in-server when configured (see DEPLOY.md Phase 1)
- Owner-only site health: case counts, AI usage vs caps, and
  privacy-safe event counts (kind + timestamp only)

FogRescue prepares drafts and packs; sending stays in the passenger's hands,
so you always know what went out in your name.

## Standalone stack

- React 19 + TypeScript + Vite client
- Node.js HTTP server with typed, Zod-validated actions
- SQLite database through Drizzle ORM and Node's built-in `node:sqlite`
- Public npm dependencies only; no hosted-runtime SDK or local file paths
- Text SVG hero asset, so the repository contains no required binary image

## Requirements

- Node.js 22.12 or newer
- npm 10 or newer

## Install and run

```bash
npm ci
npm run build
npm start
```

Then open <http://localhost:8787>.

For development, run the API/server and Vite client in two terminals:

```bash
npm run dev
npm run dev:client
```

The Vite client is at <http://127.0.0.1:5173> and proxies `/actions` to the
Node server on port 8787.

## Checks

```bash
npm run typecheck
npm test
npm run build
```

## Configuration

Copy `.env.example` values into your shell or deployment environment. The app
does not load a `.env` file itself.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | HTTP port |
| `HOST` | `0.0.0.0` | HTTP bind address |
| `FOGRESCUE_DB_PATH` | `data/fogrescue.db` | SQLite database path |
| `FOGRESCUE_PNR_KEY` | unset | Base64 32-byte AES-256-GCM key for PNRs (`openssl rand -base64 32`). Without a valid key, PNRs are not stored at all (fail closed) |
| `FOGRESCUE_ADMIN_TOKEN` | unset | Owner-mode token for site health / sweeper / owner-bound cases. Without it, owner mode is disabled |
| `FOGRESCUE_OWNER_ID` | `owner` | Stable owner identity bound to cases created/opened in owner mode |
| `INFERENCE_API_KEY` | unset | Optional OpenAI-compatible API key |
| `INFERENCE_MODEL` | unset | Optional inference model name |
| `INFERENCE_BASE_URL` | `https://api.openai.com/v1` | Optional compatible API base URL |

Without inference configuration, FogRescue uses conservative deterministic
fallbacks for message extraction and airline-reply analysis. Entitlements are
always decided by the deterministic DGCA rules table, never by a model.

The SQLite migrations in `drizzle/` are applied automatically on server
startup (including migration `0005` on existing databases). Back
up the database file before upgrading a deployment with saved cases.

The retention sweeper runs daily in-server (deletes resolved/closed cases
untouched for the retention period, expired human checks, and old AI-usage
rows); it can also be run manually:

```bash
npm run build   # once, and after every upgrade
npm run purge
```

## Access model and deployment

Real accounts exist (see Accounts below): register/login to save cases.
Guests may check rights without an account; legacy guest cases are locked
to their browser by an unguessable per-case access token (only its
SHA-256 hash is stored server-side; a lost guest key cannot be recovered
or re-issued, by design). The site operator can unlock **owner mode** with
`FOGRESCUE_ADMIN_TOKEN` (pasted on the Cases page, kept in
`sessionStorage`) for the site-health view, the sweeper action, and
cases bound to the `FOGRESCUE_OWNER_ID` identity; the admin token alone
does not open guest cases. See [DEPLOY.md](DEPLOY.md) for the full production
runbook: the live Railway deployment and its backup routine, the
Lightsail scale-up option, PNR-key handling, Turnstile setup (implemented,
all-or-none fail-closed),
purge scheduling, and the launch checklist. Use persistent storage for `FOGRESCUE_DB_PATH`, and put the
deployment behind HTTPS (and Turnstile) before sharing a public link.


## Accounts (13 Dec 2026)
Register/login at `/register` and `/login` (scrypt password hash, HttpOnly
SameSite=Lax session cookie, 30 days). Checking DGCA rights is public for
guests; saving a case requires login, and cases are owned by `user:<id>`
(other users cannot list/open them; per-case access token still works for
magic links). Forgot/reset at `/forgot` + `/reset`: reset tokens are
single-use, 1-hour, hashed at rest, and revoke all sessions. Production
reset email is sent via Resend when `FOGRESCUE_RESEND_API_KEY` +
`FOGRESCUE_MAIL_FROM` + `FOGRESCUE_PUBLIC_URL` are all set (all-or-none,
fail-closed; see DEPLOY.md). Until the owner sets them, no reset email is
sent and the token is never disclosed in production.
`/healthz` returns only `{ok:true}`. Security headers (CSP, frame deny,
nosniff, referrer/permissions policy) are set on all responses.

## Fog watch, flight status, notifications (13 Dec 2026)
`/weather` shows observed airport METAR (AviationWeather, free/no key)
with Open-Meteo forecast fallback for 20 Indian airports: visibility,
temperature, wind, the **FogRescue fog-risk indicator (not an official
IMD, DGCA or airport warning** — visibility bands documented in
`docs/WEATHER.md`), source, observed time and freshness
(fresh/recent/stale). Weather is context only — it never proves why a
flight was disrupted and never decides DGCA rights. Responses cache
10 minutes; the page auto-refreshes every 10 minutes while visible
(paused hidden/offline), offers manual refresh (server-throttled to
1/min/airport), shows last successful provider fetch (from ok reports' fetchedAt,
never batch generatedAt) + last attempt in IST, and
retains last successful data labelled stale when a refresh fails. IMD is
an opt-in fail-closed provider (`FOGRESCUE_IMD_API_KEY` +
`FOGRESCUE_IMD_STATION_IDS` after IMD onboarding/terms; partial config =
IMD off, METAR/Open-Meteo keep serving) — investigation in
`docs/WEATHER.md`. Flight status uses a provider abstraction
(`server/src/intelligence.ts`): set `FOGRESCUE_FLIGHT_PROVIDER=flightaware`
+ `FOGRESCUE_FLIGHT_API_KEY` (paid AeroAPI key, owner decision) to enable;
without both it fails closed with `configured:false` and no invented
status. Notifications are in-app only (dashboard panel, migration 0010):
case-saved + deadline reminders, deduped, per-user isolated; nothing is
emailed, messaged, or pushed.

## Observability, airport map, privacy self-service (13 Dec 2026)
`/healthz` returns only `{ok:true}`; `/readyz` adds a database readiness
probe (`{ok:true,ready:true}`). `/metrics` is owner-only (admin-token
header, fail-closed): counts (cases/users/notifications/events), AI usage
vs caps, scheduler/backup/mail/flight config **booleans** (never values),
uptime and rules version — no secrets or personal data; each admin access
is audit-logged as a counts-only event. The owner site-health panel shows
the same summary. Fog watch now lists all 20 airports sorted worst fog
risk first with a schematic SVG dot map (projected from lat/lon, no map
tiles/CDN), risk filters, source/freshness labels and honest unavailable
entries on partial provider failure — labelled weather-risk-only, never
delay/cancellation data, and weather never proves a disruption cause.
Signed-in users can export their data as JSON (`GET /account/export`,
PNRs masked even inside letters/evidence) and delete their account
(`POST /account/delete`, password + typed `DELETE`; cascades cases,
notifications, sessions and resets, clears the cookie). Deletion caveat,
stated in the UI and export: encrypted backups taken before deletion may
retain a copy until they rotate/expire. HTTP end-to-end tests live in
`tests/e2e.test.ts` (real server + fetch, stubbed weather provider; not a
browser/Playwright suite).
