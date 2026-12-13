# FogRescue development notes

FogRescue is a standalone React/Vite client plus a Node.js action server.
It must remain buildable from a fresh clone with public npm dependencies only.

- Client: `client/src/`, built by Vite into `client/dist/`.
- Server actions: `server/src/actions.ts`.
- Local action runtime: `server/src/runtime.ts`.
- HTTP/static server: `server/src/index.ts`.
- Database schema and migrations: `server/src/schema.ts` and `drizzle/`.
- Deterministic DGCA rules: `server/src/rules.ts`. A model may extract facts
  or classify a reply, but it must never decide entitlements.
- Password-reset email: `server/src/mailer.ts` (Resend via fetch, no SDK).
  All-or-none env (`FOGRESCUE_RESEND_API_KEY` + `FOGRESCUE_MAIL_FROM` +
  `FOGRESCUE_PUBLIC_URL`); partial config sends nothing and the reset
  token is never disclosed in production.
- Deadline/retention computation: `server/src/deadlines.ts` (pure, tested).
- Retention sweeper CLI: `server/src/purge.ts` (`npm run purge` after build).
- Real accounts: register/login with scrypt-hashed passwords and
  HttpOnly session cookies; saving a case requires login and cases are
  owned by the user. Guests may check rights and use per-case access
  tokens for legacy cases; owner mode is the `FOGRESCUE_ADMIN_TOKEN`
  header only. The PNR key comes
  from `FOGRESCUE_PNR_KEY` and must never be stored in the database;
  without a valid key, PNR storage fails closed. See `DEPLOY.md`.
- Fog/weather is an extraordinary circumstance: never claim cash compensation
  is owed for a fog cancellation.
- Do not add local filesystem dependency paths or required binary assets.
- Before handing off changes, run `npm run typecheck`, `npm test`, and
  `npm run build`.
- Hindi result/letter is deterministic (`hindiVerdict`/`claimLetterHindi` in rules.ts), never LLM-translated. Screenshot OCR is client-side Tesseract.js (eng+hin, lazy import in `client/src/ocr.ts`); the image never leaves the device, only engine/language data load from jsDelivr (CSP-scoped in index.ts). Downgrade facts (`downgraded`, `ticketCostInr`, migration 0009) feed CAR para 3.5.1.

- Weather/flight: `server/src/intelligence.ts` provider abstraction. METAR observed + Open-Meteo forecast fallback, free/no key, 10-min cache, freshness labels; weather NEVER proves disruption cause. Flight status fail-closed without `FOGRESCUE_FLIGHT_PROVIDER=flightaware`+`FOGRESCUE_FLIGHT_API_KEY`; never fabricate status. Notifications in-app only (migration 0010, dedupe_key idempotent, owner-isolated).

- Observability/privacy: `/healthz` = `{ok:true}` only, `/readyz` = DB probe,
  `/metrics` = admin-header-only counts/config-booleans (server/src/observability.ts,
  audit-logged counts-only, never secrets/PII). Weather batch
  (`airportWeatherBatch`, intelligence.ts `getAllAirportWeather`) is
  weather-risk-only, sorted severe-first, partial failures honest, schematic
  SVG dot map (no tiles/CDN); providers injectable via server opts for tests,
  never stubbed in production. Export/delete account in server/src/privacy.ts
  (signed-in only, PNR masked+scrubbed in export, password+typed DELETE,
  cascade, backup-retention caveat). HTTP E2E in tests/e2e.test.ts.
