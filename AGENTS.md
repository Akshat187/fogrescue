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
  token is never disclosed in production. Honest email/auth (Task 2,
  1 Jan 2027): `getPublicConfig` exposes `mailConfigured` boolean only;
  production + mail unconfigured/partial = register API 503 + forgot
  enumeration-safe unavailable message with NO token row, UI hides
  register/forgot (config load failure also fail-closed); login, public
  checks, and redeeming an existing valid reset token always work;
  configured wording says delivery will be attempted and can be delayed
  or fail, never that an email was sent; dev reset token preserved in
  non-production.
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

- Observability/privacy: `/healthz` = `{ok:true}` plus `build` when `FOGRESCUE_BUILD_SHA` is a valid hex SHA (deploy must derive it via `git rev-parse HEAD` from the same checkout built/started, never typed/copied), `/readyz` = DB probe,
  `/metrics` = admin-header-only counts/config-booleans (server/src/observability.ts,
  audit-logged counts-only, never secrets/PII). Weather batch
  (`airportWeatherBatch`, intelligence.ts `getAllAirportWeather`) is
  weather-risk-only, sorted severe-first, partial failures honest, schematic
  SVG dot map (no tiles/CDN); providers injectable via server opts for tests,
  never stubbed in production. Export/delete account in server/src/privacy.ts
  (signed-in only, PNR masked+scrubbed in export, password+typed DELETE,
  cascade, backup-retention caveat). HTTP E2E in tests/e2e.test.ts.

- Code-level verification (13 Dec 2026): backup config validated BEFORE any
  plaintext snapshot; plaintext removed in finally on every encrypted path
  (dir 0700, files 0600, random temp names). PNR: only pnr_enc holds the full
  PNR — evidence/stored letter/notes/events scrubbed via scrubPnr (any-case),
  legacy rows scrubbed on owner open, owner letter rehydrated on read, export
  scrubs title/reason/events/notifications too. Auth rate limits atomic
  (server/src/ratelimit.ts, migration 0011, hashed buckets, INSERT..SELECT
  WHERE count<limit): login 10/15min per email+IP + 60/IP, register 10/hr/IP,
  forgot 5/hr/email + 20/hr/IP (generic 200, no token when limited), reset
  10/15min/IP. AI guard atomic via ctx.sqlite sync block (counts+challenge+
  insert, no await); challenge single-use via conditional update. Fog/ATC/
  security compensation = uncertain until cause verified for THIS flight
  (never entitled, never decided not_entitled on a claim). Scheduler stop()
  clears first-run timeouts too; SIGTERM/SIGINT graceful shutdown in index.ts.
  CI workflow exists locally (.github/workflows/ci.yml) but GitHub App lacks
  workflows permission (403 on push) — owner must grant or add manually;
  local CI-equivalent (typecheck+test+build) is the evidence until then.

- Winter Disruption Assistant (13 Dec 2026): `/delayed` page
  (client/src/Delayed.tsx) + `winterDisruption` action +
  server/src/disruption.ts. Rebooking = official manage-booking links
  only, seatAvailability always "unknown", priceInr always null (no
  inventory provider — never claim seats/prices). Family ETA message
  has NO PNR field, free text scrubbed, user presses send themselves
  (WhatsApp/share/copy). DGCA verdict via decide(); weather context
  only. Premium dark-navy tower UI (.tower-*) with explicit white text;
  light dashboard tokens stay forced (contrast fix). Dashboard shows
  urgent travel first. CI workflow now on GitHub (owner added
  5d7a956, run green) — pushes trigger CI.

- Master round (13 Dec 2026): Playwright+axe browser tests (e2e-browser/,
  playwright.config.ts; Chromium download worked, 14/14 desktop+375px;
  test-results/ gitignored), Turnstile all-or-none fail-closed
  (server/src/turnstile.ts, widget in Dashboard.tsx, CSP frame/script
  challenges.cloudflare.com; partial config refuses AI actions),
  structured PII-scrubbed JSON logs (server/src/logger.ts; http_request
  lines = method/path-template/action/status/ms only), migration
  rollback/idempotency tests, load script extended
  (community/dashboard), dashboard+deterministic copilot+notification
  prefs (migration 0012 user_preferences; prefs gate notification
  materialisation/display + copilot), document intelligence
  (server/src/documents.ts + case_documents metadata-only: magic-byte
  validation, 1.5MB cap, sha256 unique duplicate guard, categorise,
  evidence score/timeline, delete; bytes discarded, NO public URL;
  body cap raised to 2.2MB only for this), community analytics
  (aggregate-only, k>=5 suppression, verified:false unverified label,
  minimised projection), docs/ full set (AUDIT, ISSUE_REGISTER,
  ARCHITECTURE, ROADMAP, SECURITY, DEPLOYMENT, TESTING, API, PRIVACY,
  OPERATIONS_RUNBOOK, CHANGELOG, UI_DESIGN_SYSTEM,
  WINTER_DISRUPTION_ASSISTANT). Axe found+fixed nav
  label-content-name-mismatch (aria-label removed from navBtn).

- Weather Round 1 (13 Dec 2026): Fog watch manual + 10-min auto-refresh
  (pauses hidden/offline, refetchOnWindowFocus/Reconnect), last successful
  update + last attempt IST, failed refresh retains last successful data
  labelled stale (server cache: provider-scoped keys, in-flight dedupe,
  forceRefresh throttled 1/min/airport, 6s provider timeout). Bands =
  "FogRescue fog-risk indicator (not an official IMD/DGCA/airport
  warning)" in UI+API (indicatorLabel/methodology/fogRiskLabel,
  docs/WEATHER.md). IST dates everywhere (client/src/ist.ts mirrors
  deadlines istDateKey; weather/flight defaults, case eventDate,
  community month, nodal staleness) + midnight tests. IMD investigated:
  api.imd.gov.in key-gated (401), nodal-officer terms, no public licence,
  current_wx has NO visibility -> fail-closed ImdProvider behind
  FOGRESCUE_IMD_API_KEY+FOGRESCUE_IMD_STATION_IDS (partial=off), chain
  METAR->IMD->Open-Meteo, parser throws on unrecognisable fields, verify
  mapping live on onboarding. Map: schematic India outline (not official
  boundary) + legend + keyboard dots (client/src/weather.ts). Tests:
  tests/weather.test.ts + Playwright weather spec. Browser CI job in
  local .github/workflows/ci.yml ONLY (workflows push 403 — exclude from
  snapshot, owner pastes/grants).

- Review fix (13 Dec 2026): weather last-success NEVER from batch
  generatedAt (assembly time; advances on cached/retained-stale). Batch
  carries lastSuccessfulFetchAt/oldestSuccessfulFetchAt from ok entries'
  fetchedAt only (unavailable fetchedAt=now excluded, total outage null);
  client helpers in client/src/weather.ts, UI labels generatedAt "Batch
  assembled". Failure tests tests/failure-modes.test.ts (timeout/outage/
  stale/throttle/DB-down healthz+readyz 503 minimal). Turnstile docs:
  implemented all-or-none fail-closed (not a swap point); AI caps
  10/device/hr, 30/feature/hr, 200/day, challenge 15, paste 3000.

- Cockpit UI round (13 Dec 2026): navy/amber identity, `.flight-data`
  monospace for flight numbers/times/visibility/METAR, 44px touch targets,
  sticky mobile primary action (`.sticky-action`), safe-area bottom nav
  (`.bottom-nav-safe`). Home: prominent paste hero, trust strip (DGCA cited,
  no fake data, PNR encrypted, Hindi), clear 3-step how-it-works, sample
  labelled "DEMO example — not your flight". Delayed: 60:40 layout
  (options main / rights side, sticky on desktop), NO prefilled
  airline/flight/date/origin (empty + "Example:" placeholders + guard
  message). Weather: airport search (`searchWeatherEntries`), selected-
  airport detail panel, visibility bar (`visibilityBarPct`, sqrt scale,
  null = no bar drawn). Tests: tests/ui.test.ts + Playwright updates.

- Family watcher (13 Dec 2026): migration 0013 family_watches (NO PNR
  column), create/list/update/getFamilyWatch actions, /family#t= link
  (token in fragment, hashed at rest, 7-day expiry, revocable), what-to-do
  card in disruption.ts whatToDoNow (wait/rebook/hotel/refund), silent
  unless status changes into disruption (in-app notification only).
  Status = traveller/airline-reported unless provider configured; DEL
  default origin, weather context only. Export/delete cover watches.

- Tower Premium v2 UI (13 Dec 2026): design-system layer in theme.css
  (eyebrow labels, panel depth, status chips with text labels, route
  visual, timeline nodes, skeletons, empty states, metric/stat tiles,
  runway strip, navy-glass bottom nav, weather rows/risk chips) applied
  home/delayed/family/weather/dashboard/mobile. UI only; light tokens
  + DGCA logic untouched; motion gated by reduced-motion; 44px targets
  + double-ring focus. Tests: tests/ui.test.ts premium-v2 cases +
  Playwright tower-premium spec (axe weather/family, 44px audit).

- PR #3 verified family tracking (13 Dec 2026): getFamilyWatch calls the
  flight provider via getFlightStatusCached (5-min TTL + in-flight dedupe
  in intelligence.ts; stale labelled on failure, honest not-confirmed with
  no cache/no provider/route mismatch). Provider-confirmed status shown
  separately from traveller-reported; effective status = provider only
  when confirmed. What-to-do = familyGuidance() in disruption.ts driven
  by decide() with missingFacts + certainty (never delay-hours alone,
  fog compensation stays uncertain). DEL route strict both directions
  (validateDelhiRoute, create+update+client; no silent DEL default).
  Migration 0014 provider_status/provider_fetched_at: owner notified
  in-app once per new provider-confirmed disruption transition, silent
  normal/unknown, repeated polling deduped. Tests tests/family-pr3.test.ts.

- UI v3 (13 Dec 2026): midnight navy + cyan secondary + amber primary
  (light-token contrast fix preserved, explicit white text on dark),
  homepage headline "Your flight changed. Your rights didn't.",
  verdict entitlement cards (status badge + DGCA clause + source/
  rules-verified freshness badge), reusable StatusBadge/FreshnessBadge
  (text labels, never colour alone) on verdict/weather/cases, cases
  client-side search + status filter chips (All + statuses present,
  real cases only, no-matches empty state), 48px touch targets
  globally with safe-area preserved. UI only (App.tsx/theme.css);
  DGCA logic and server untouched. Tests: tests/ui.test.ts v3 case +
  Playwright headline/48px/entitlement/cases-filter specs.

- UI v4 (13 Dec 2026): disruption cockpit instruments on /delayed
  (flight/route/status-source/next-action, real entered/provider values
  only, premium empty/loading/error+retry states), DGCA decision
  cockpit verdict (dark head, vertical rule trace, evidence panel +
  AirSewa checklist as real counts — NO evidence/readiness % shown),
  case cockpit tiles (status/next-deadline countdown from reminders/
  next action) + timeline panel, desktop left rail (lg+, header
  hidden) + mobile companion bottom nav with active state. UI only;
  DGCA/server untouched. Tests tests/ui.test.ts v4 + Playwright v4.
- Gemini round (13 Dec 2026, Neon — Nano model does not exist in
  either Gemini account picker; never claim Nano was used): tarmac
  boarding-pass stub, local SMS triage + PII x-ray (masked, decides
  nothing), entitlement ladder (strongest first), Show gate agent
  card (no PNR), evidence locker (present/missing counts, no /100).
- Claude round (13 Dec 2026): paste-first hero label, verdict
  receipt (owed/not owed/needs proof counts from real items),
  airline-said vs inferred panel, sticky deadline bottom bar on
  case page, fog list first on mobile with stale rows hatched,
  trust strip retained.
- Screenshot-bug + PDF round (14 Dec 2026): clause/status chips wrap
  (no nowrap overflow), rule-trace detail in minmax(0,1fr) column (was
  one-word lines in node column), layout grids minmax(0,...). Login page
  shows account benefits + show/hide password + hints. Downloads are
  branded PDFs (client/src/pdf.ts, no deps): AirSewa pack, claim letter,
  rights report — never .txt. WhatsApp shares the PDF file via Web Share
  API with download fallback (no wa.me text link for the report; family
  link/ETA text shares unchanged). Hindi letter stays copy-only (PDF
  font is Latin-only, never silently strip Devanagari).
- Cursor/3D-map/hero round (14 Dec 2026): pointer cursor restored on all
  clickables (Tailwind v4 default was dead), hover/active states, text
  cursor in inputs. Fog map is 3D (tilt, extruded outline, fog pillars by
  band, offset labels BOM/PNQ/BLR no overlap, 2D toggle, reduced-motion
  flat, accessible list fallback unchanged). Homepage hero is a subtle
  premium fog-runway scene (edge lights into fog, grain, no plane
  silhouette/cartoon).
- Live-bug round (14 Dec 2026): hero bg object-position 72% 16% + top
  glow so runway scene visible at hero top; auth pending placeholder
  (authPending, no Log in/Guest flicker, account staleTime 30s); north
  map labels spread (ATQ/JAI left, SXR/IXC/DEL right, worst-case severe
  pillar geometry unit-tested), hovered/selected marker rendered last,
  15r transparent hit circle, labels pointer-events none, custom map
  tooltip on hover/focus (city/band/visibility/source, honest
  unavailable); nav hover pill on header/rail/bottom nav; computed
  cursor verified in Playwright (nav/button/link/summary pointer,
  textarea text, map dot pointer, ATQ tooltip hover).
- Professional UI round (14 Dec 2026): Aceternity-style 3D tilt showcase cards only (home tools/DGCA/steps; pointer-fine + hover + reduced-motion gated in JS+CSS, flat touch/keyboard), isometric vibrant fog-map polish (grid/extrusion/diamond caps, list fallback), trust timestamps (rules-checked 13 Dec 2026, semantic weather `<time>`), white-inner focus ring. No hallucinated road-rescue/passenger stats.
- Review fixes (14 Dec 2026): og:image/twitter summary_large_image with
  absolute URLs + canonical; 1200x630 PNG embedded base64 in
  server/src/ogImage.ts served at /og-image.png (snapshot UTF-8-only,
  scrapers ignore SVG). OG copy softened ("may owe you", proven-fog
  expectation in meta + hero expectation-note + baked into image).
  Independent disclaimer in footer (independent-note) + trust strip,
  not only /disclaimer. Safe-area all four insets (left/right landscape
  notch: bottom-nav, sticky deadline, footer).
- PR #11 reliability (14 Dec 2026): stale cached provider data is
  display-only (labelled stale) — never notifies, never updates
  provider_status; only fresh confirmed transitions notify (deduped,
  silent normal/recovery). Provider route strict: BOTH endpoints must
  be present and match saved route, else Not confirmed. Departed/
  scheduled is on_time only when provider delayMinutes <30 supports it.
  Tests tests/family-pr11.test.ts (cache primed via second watch +
  mocked clock; test/action module instances differ under tsx).
- Consensus fixes (15 Dec 2026): owner admin token hidden from passengers
  (only unlinked /cases#owner or already-unlocked owner mode); Cases/header
  state signed-in email vs guest-this-browser clearly, saving requires
  account, legacy guest key unrecoverable. Weather passenger source order
  METAR observed -> Open-Meteo forecast, freshness defined (fresh <=60m,
  recent <=180m, stale >180m/retained), reported visibility rounded with
  reported value retained, no internal IMD onboarding copy in UI. Hero
  compact, paste before expectation note. Family page minimal shell (no
  rail/header/bottom-nav/footer) + paste-full-link recovery, expiry/revoke
  explained, no login/PNR. Fictional XX-0000 examples, login password
  placeholder + visible forgot-password. Dashboard/cases exact deadline
  dates (no bare SOON), rights checked date, footer independent/not-legal-
  advice first. Tests tests/ui.test.ts consensus + Playwright consensus.
- Review round 2 (15 Dec 2026): future denied boarding = preview only (no entitled items/letter demands), incompatible denied-boarding cause uncertain, downgrade mutually exclusive with denied boarding, refund timeline is ask not a letter demand, claim letter dedupes. Raw METAR visibility metres win over statute-mile conversion (3500 not 3492, CAVOK/9999=10000). Evidence labels separated: legal facts recorded vs documents locker vs AirSewa readiness; skeptic renamed airline-claim-vs-DGCA. Check form requires explicit scenario choice; DD/MM/YYYY interpreted date shown. Delayed family watches keyed by account email. Report form closes on navigation (key=view), share PDF retry, dashboard = attention heading, community panel removed from dashboard render.

- Warm Alabaster UI (15 Dec 2026): page #F6F5F1, Warm Obsidian #1C1B18 rail/hero, amber accent — no blue background (Akshat request, Gemini Neon palette). /check scenario starts unselected; per-route document titles; save-form name/email prefill from account.

- Review round 3 (15 Dec 2026): deterministic consistencyIssues() in rules.ts flags contradictory facts (future non-cancellation, denied-boarding cause/downgrade clash, same origin/destination, impossible hours, invalid date); verdict.consistency needs_information, claim letters become preview/confirmation-only with no entitled demands. Matrix test tests/review3.test.ts. Letter masked by default in case view (reveal/copy-with-real-details explicit). DD/MM/YYYY text date entry with spelled-out echo. Weather feed status + shown/total + neutral unavailable markers, warm map colours. Progressive check (triage first, optional details, draft autosave without PNR), rights scenario filters + sticky contents, destructive account controls only in Account, auth skeleton, contextual wrong-rule reporting, trust boundary copy.

- Warm ivory + terracotta UI (15 Dec 2026, multi-AI design round): page
  #FAF6EE ivory, surface #FFFDF8, espresso rail/hero, terracotta #C2410C
  primary (white text), amber highlight only. ZERO blue enforced: every
  hex/rgb colour in client/src + index.html is warm-dominant (blue channel
  never dominates; tests/warm-theme.test.ts audits all files) — old
  navy/cyan tokens renamed espresso/terra, PDF header espresso/terracotta.
  Status badges = icon + text (never colour alone), freshness = clock icon,
  clause citations = scale icon + tabular mono badge, SMS hero ivory card
  with terracotta top edge + "Next: confirm → verdict → letter" strip,
  next-action tile/card/instrument terracotta-highlighted, tabular numerals
  on body/flight-data/time/metrics, 48px targets everywhere (no 44px left).

- Vibrant warm-lamp UI (15 Dec 2026, vibrant.design inspiration, Akshat
  request): lamp-glow espresso hero (.lamp-hero radial amber halos + grain
  overlay, reduced-motion off), bento tool grid (dark lamp-lit lead tile),
  glowing route markers (route-plane/node-dot/airway runway-light glow),
  sepia parchment fog map (.map-frame #f7ead2, glowing map markers),
  sepia marker highlight on hero promise (.highlight-sepia), paper grain on
  .panel, serif display (Newsreader) + mono eyebrow/data pairing, dark CTA
  (.cta-dark espresso + amber edge on btnPrimary). Zero blue still enforced
  by tests/warm-theme.test.ts (vibrant case added).

- Creative beacon UI (15 Dec 2026, pull-cord portfolio inspiration, adapted
  to passenger rights only — no portfolio copy): beacon cord in hero is a
  labelled keyboard/touch button toggling fog<->clear (fog layer + amber
  cone), with a conventional role=switch "Beacon light: Fog/Clear" beside
  it — novelty never the only control, critical text always readable.
  Rotating signal board ("FogRescue helps you ...") with static accessible
  label, interval off under prefers-reduced-motion. Bento tool tiles
  replaced by 4 arched mission doors (delayed/weather/rights/guide, icon +
  text + knob, warm terra/amber/olive/sepia). Rescue-journey timeline
  (T+0 message -> verdict -> letter -> deadlines -> AirSewa) with glowing
  lifeline. Zero blue still enforced; all motion reduced-motion gated.

- Hold-to-delete (15 Dec 2026): all destructive actions (delete case,
  delete account after password+DELETE, delete evidence record, revoke /
  remove family watch) use client/src/HoldToDelete.tsx — press-and-hold
  1.0–1.6s with warm amber->terracotta progress fill + bottom bar;
  release/slide-off/blur/Escape cancels, nothing happens. Holding is
  never the only way: keyboard hold Space, Enter twice (arm -> confirm,
  6s timeout), or visible "Can't hold? Two-step instead" button.
  No one-click destructive buttons remain.

- Flight-rights hero (15 Dec 2026, PREVIEW pending Akshat approval
  before merge; peach mist version rejected — colour disliked, background
  must relate to flight rights): deep forest emerald #123528 + ivory
  #F7F3E8 + brass #C9A227 + sage, zero blue. fog-runway-hero.svg: plane
  taking off, runway in perspective, DEPARTURES terminal, control tower,
  DGCA PASSENGER RIGHTS board (refund/rebook/meals/hotel/AirSewa), fog
  bands. .mist-hero class name kept, overrides in theme.css.
- Split editorial hero (15 Dec 2026, PREVIEW pending Akshat approval before
  merge; realistic full-bleed version rejected as not good): ivory text
  panel left (rights headline dominant, emerald "Check my rights" CTA),
  framed realistic photo right with brass border + emerald offset shadow +
  DGCA caption, beacon cord on the frame. Text never sits on the photo.
- Clean wine/brass dark-light UI (15 Dec 2026, Akshat approved preview v3
  after rejecting emerald split + background lines): porcelain #f7f1e6 /
  wine #6d1f2c / champagne brass light, espresso-plum #171013 / gold dark,
  clean smooth gradient background, decorative lines removed (runway
  strip, dashed airways/perforations/connectors, grain, eyebrow rules).
  Theme toggle in header/rail/family (labelled, aria-pressed, saved in
  localStorage fogrescue-theme, system first visit, applied before paint
  in index.html). Creative beacon cord + switch, arched mission doors,
  signal board, journey (nodes only) and hold-to-delete kept. Realistic
  hero JPG embedded base64 in client/src/heroImage.ts (snapshot UTF-8).
- Honest Skycop/Flightright-inspired guides (16 Dec 2026): problem-first
  entry on home (cancelled/delayed/denied/baggage/fog-risk, pre-selects
  checker scenario), jurisdiction router by departure airport (DGCA for
  India; EU261/UK261 routed away with no EU/UK amounts calculated, EU
  amounts never shown for India), outcome split in verdict (cash/refund/
  rebook/care/expenses separate), airline + airport rights pages with
  search (same DGCA rules, no invented success rates), baggage guide
  (PIR first, no invented amounts/deadlines), case tracker strip +
  next-deadline on case cards. No fees, no claim assignment, no fake
  trust numbers.
- Realistic 3D fog map (16 Dec 2026, Akshat approved preview): terrain
  relief image embedded base64 in client/src/mapImage.ts (880px webp,
  no name/text/watermark), live HTML pins for all 20 airports
  (REAL3D_PIN_POSITIONS in weather.ts, stem height + colour by reported
  fog-risk band, tooltip + aria-label with visibility, click selects).
  Switch to 2D keeps the flat schematic SVG; accessible list unchanged.
  Schematic relief, not an official boundary; no external tiles/CDN.
- Privacy fix (16 Dec 2026): account-owned cases open ONLY for their
  account — the per-case token left in localStorage after logout no
  longer lists/opens/mutates them for another account or guest
  (loadOwnedCase + tokenConditions in actions.ts; tokens open only
  unowned legacy guest cases). Client: signed-in saves never store the
  token, identity change drops private query caches + draft, logout/
  delete clear the query cache. Regression in tests/auth.test.ts
  (A saves, logs out, B + guest present A's token: list/open/reminders/
  dashboard/update all denied; legacy guest token still works).
  delete clear the query cache. Regression in tests/auth.test.ts
  (A saves, logs out, B + guest present A's token: list/open/reminders/
  dashboard/update all denied; legacy guest token still works).
- Live-audit fixes (16 Dec 2026): impossible dates (31/02) rejected
  explicitly in DateField/Delayed/extraction/flightStatus — never rolled
  over or silently replaced; DGCA CAR link points to dgca.gov.in (was an
  IndiGo PDF); no env-var names in passenger-facing copy; unknown routes
  = real 404 page + 404 status; WhatsApp share has wa.me text fallback
  and only AbortError is "cancelled"; case counts split account vs
  guest-in-browser (dashboard accountCases/guestCases); light mode is
  light on Check/Delayed panels too; manual entry starts blank (demo/
  draft cleared); Hindi verdict labels translated + dashboard Hindi
  scope stated honestly; fog map pins follow list filter/search;
  single IST suffix; baggage anchor selects Baggage filter.
- Panic flow (16 Dec 2026, Akshat approved preview): home hero card is
  client/src/PanicFlow.tsx + client/src/panic.ts — flight number + Today/
  Tomorrow/Yesterday chips, paste SMS, screenshot OCR, boarding-pass scan
  (BarcodeDetector camera + photo upload, BCBP parsed locally). All parsing
  on-device; PNR/name/email/phone stripped before evidence is kept; no PNR
  is ever asked for (no safe airline PNR fetch; PNR+surname can change the
  booking). One-tap confirm ("Yes, that's mine") runs the deterministic
  DGCA verdict immediately (CheckRights autoCheck); "No, fix it" opens the
  full form prefilled. Server extractEvidence remains for compatibility
  but the home flow no longer sends pasted text to it.
- Real-user retest fixes (16 Dec 2026): SMS evidence scrubbed client+server (name/PNR/email/phone/ticket, labelled variants, legacy rows on open, Hindi letter quote scrubbed, x-ray fully masked); family link verified after create, clickable, cleared on revoke/remove, network error != expired; reply checker specific-commitment only (slow refund/denied meals never resolved, model resolved downgraded by deterministic guard); stale verdict fingerprint blocks share/copy/save, snapshot share, autoCheck consumed once; Hindi delay para 3.4.2 both choices + asks-only letter; letter alternate/refund choice recorded, facilities honesty, name masking known values; outcome buckets plural (combined alternate-or-refund counts both, refund timeline excluded); DEMO XX-0000 labelled + save blocked client/server; date range >1y future/>2y past flagged; map 2D caption/aria + persisted preference; rights filter/search empty state; light verdict contrast; dashboard resolved copy; cache invalidation on delete/status. Tests tests/realuser-fixes.test.ts.
- Retest-2 fixes (16 Dec 2026): delay SMS scheduled vs revised times parsed separately (labelled, last update wins, appended evidence reparsed, delay derived explicit or revised-scheduled incl. overnight; evidence text kept, re-read button on /check); phone scrub grouped/landline formats in notes/status/reply/legacy events, scrub idempotent (masked/removed never re-masked); family stale delay/ETA cleared on non-delayed status and identity edit (provider/reason reset, 6E flight numbers not hidden); stage/deadline anchor agree (post-sent stage starts sentAt from stage date, pre-sent clears, future dates rejected, reply-before-sent = reply_received); AirSewa pack provenance section + fresh verdict + scrubbed evidence/events + preferredOption persisted (migration 0015). Tests tests/retest2-fixes.test.ts.
- Minor consistency fixes (16 Dec 2026): outcome split labels alternate-or-refund as one either/or choice (not two owed counts, refund timeline excluded); new extraction clears stale PNR; edited reply/stage change makes reply analysis stale (copy disabled); reply check never downgrades AirSewa-ready or reopens resolved/closed; copilot reply_received = check reply first, sent/waiting always has a next action. Tests tests/minor-fixes.test.ts.
- Workflow fixes (16 Dec 2026): dashboard copilot status-specific next step
  wins over generic overdue chase (follow_up/reply_received/airsewa_ready
  never told to re-check/chase; overdue urgency kept) + dashboard refetch
  on mount; English follow-up draft is deterministic-specific (subject,
  flight/route/date, chosen alternate/refund, fare, exact gaps+clauses,
  AirSewa escalation) and preferred over generic model draft when gaps
  remain; name/PNR/email excluded from verdict fingerprint (typing them
  no longer stales verdict or blocks Hindi copy/save — Hindi copy
  refreshes the letter with current identity first); time inference
  am/pm + dot times + STD/ETD + "will now depart at/now at" + compact
  7h30m / 90-minute delay (client panic + server fallback mirror);
  panic confirm route summary wraps as chips (no overflowing line).
  Tests tests/workflow-fixes.test.ts.
- Gemini review P1 fixes (16 Dec 2026): fake/unrecognised airline, missing
  flight number/date/route => consistency needs_information, headline
  "Needs information", entitled items downgraded to uncertain, letter
  preview-only; manual check form requires airline+flight+route+date.
  Copy verdict button in VerdictCard; mark-all-read + preference saves sync
  notifications/dashboard counts (refetch on focus/mount); Back button says
  "Back" (aria: back to previous page, theme surface, not white); theme
  toggle visible label is the action ("Light mode"/"Dark mode"); all
  placeholders "Example only:" with readable placeholder contrast; Delayed
  light-mode overrides for stone/red/emerald/amber text, white/5 panels,
  stone borders, instruments, premium empty/error. Tests
  tests/gemini-review.test.ts.
- 12-bug round (16 Dec 2026): home panic validation is inline + focused
  (flight/SMS/media errors in their own sections, aria-describedby, clear
  on typing — never a silent empty submit or a far-away error); auth
  validates empty/invalid email, name, password, reset token before any
  request and AuthPage is keyed by mode + clears err/msg on mode change
  (no register->forgot leak), register email helper is register-specific;
  DEMO is a property of the XX-0000 flight number only (editing to a real
  flight clears the demo banner/save block and drops demo evidence);
  FogRescue Assistant floating button opens a real deterministic help
  panel (aria-expanded/dialog, Escape/close, bottom offset clears the
  mobile bottom nav; DGCA rules decide, never AI guesswork); Delayed
  empty-state light contrast, shorter placeholders + smaller placeholder
  font; Hindi verdict labels (stated reason, legal facts, copy, gate
  agent, AirSewa checklist, freshness); 3D pins BOM/PNQ + BLR/MAA spread
  with smaller chips; hero frame reserves caption space so the artwork
  watermark is not clipped. Tests tests/bug12.test.ts.

- Recheck round (16 Dec 2026): mobile hero 112px + tighter frame keeps panic input <900px; DEMO SMS date dynamic (today+2 IST); date chips dynamic via istToday; assistant panel bottom offset clears mobile nav.

- Task 3 DGCA edge matrix (1 Jan 2027): CAR Part IV Rev.4 (25 Jan 2023,
  eff. 15 Feb 2023) re-verified; tests/dgca-edge-matrix.test.ts 51
  boundary cases + docs/DGCA_EDGE_MATRIX.md (ambiguities explicit).
  Exact optional Facts (notice minutes, alternate timing, volunteer/
  confirmed/reported, sector, downgrade km) decide denied-boarding/
  downgrade/delay bands; absent = generic/uncertain, never guessed.
  UI does not collect exact fields yet. Rules v1.5, verified 1 Jan 2027.
- Task 4 exact-facts UI (1 Jan 2027): /check collects all 14 exact
  facts in conditional sections (Yes/No/Not sure = null, never false;
  date/time inputs derive minutes on airport-local wall-clock values,
  never browser timezone or passenger maths; revised-communicated time
  is evidence only, CAR 3.4.2 ambiguity unresolved). Migration 0016
  nullable columns persist them plus the six source date/times
  (schema/insert/rowToFacts/export; draft autosave carries them in
  facts, parent No/Not sure and scenario switch clear them);
  pre-0016 cases reopen with nulls. Switching scenario strips stale
  hidden exact facts (factsForDisruption); sector/downgrade toggles
  clear downgrade distance + ticket cost in state (ticket cost is
  downgrade-only), and evidence re-read never revives a previous
  delayHours when the parsed disruption is not delayed. No rules change.

- P0-5 SentinelTrace consent gate (1 Jan 2027): server injects only
  public origin/site-id/integrity meta config, NEVER the external
  sentinel.js script tag (a script tag fetches before consent). Client
  sentinelConsent.tsx owns the banner and loads the SDK once only
  after explicit Accept; undecided/reject/revoke = no script fetch and
  no event, across navigation/reload. Stored choice reuses the SDK
  per-site key ws_sentinel_consent_<siteId> (granted/declined); SDK
  banner disabled (data-consent-banner=false); revoke calls
  Sentinel.declineConsent() and removes the script element. Live
  evidence re-fetched 1 Jan 2027: served SDK v1.4.6, 50,610 bytes,
  sha256 49eef020c5b8f9d1514b0e24c46ccade9a15b10b18ccb4434073af3d30eacb18
  (SRI sha256-Se7wIMW4+dFRSw4kxGzK3poVsQsYzLRDQHOvPTDqyxg=), CORS
  exact-origin CORS allowlist includes FogRescue production origin, so loader sets integrity +
  crossOrigin="anonymous". Server emits that pin ONLY for exact prod
  origin https://sentineltrace.4.188.117.135.sslip.io (env cannot
  override); non-prod fixture origin needs injected
  SENTINELTRACE_TEST_SCRIPT_INTEGRITY, absent/invalid = client fails
  closed. The v=1.4.6 query is only a cache-buster; SRI SHA-256 is the content pin. Payload: tab/session/page-visit/
  previous-visit/pending-previous-visit/visitor/journey/site IDs,
  hostname/origin, page+referrer paths (no query/hash), visibility,
  timing/duration, behaviour positions/categories/trusted flags,
  keyboard timing, ordinary-field input metadata (type/paste/trusted/
  programmatic/length change), browser/device signals incl. pointer
  type + device pixel ratio, request IP seen by server, pagehide
  beacon may queue final payload. Field values never sent; password
  and data-private="true" PNR/name/email/phone/evidence fields are
  excluded from keyboard/input/paste metadata too (general mouse/
  scroll/click position/category may still send). Revoke clears
  pending events, removes stored visitor/tab/journey/previous/
  pending IDs and stops later sends, but page-visit/session, journey,
  previous-visit and pending-previous-visit IDs remain in memory
  (same-page re-accept may reuse/send them, new visitor/tab IDs) and
  it cannot recall an in-flight request or queued beacon. Storage
  unavailable = in-memory choice for the page only; reject-during-load
  resets the loader so later Accept refetches. Privacy page +
  docs/PRIVACY.md state this; never reintroduce "nothing collected
  in the background". Tests: tests/consent.test.ts +
  e2e-browser/sentinel-consent.spec.ts (fake sentinel.example.test
  origin route-intercepted with fixture SRI hash; main spec defaults
  to declined). Deploy checks must grep origin/site-id/integrity meta
  config, not a sentinel.js script tag, in server HTML.
