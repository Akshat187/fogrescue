# Data Plan

## Context provenance
- `i am not building the project for hackont fo my self i build hich should have great ui design and production ready ebsite` + `FogRescue ko production website banao` + `Abhi banao, hackathon mein submit nahi karunga` (verbatim request; build now as a production-quality website for the user, explicitly NOT a hackathon submission/demo)
- `Lock FogRescue 2.0` (prior user statement; the locked concept: India's fog-disruption passenger caseworker — evidence-backed case, DGCA clause-cited rights incl. weather exception, follow-through/escalation, AirSewa-ready pack)
- Original product specification (handed-off source; agent loop ingest→investigate→decide→act→monitor→escalate, hard rule: fog = extraordinary circumstance, NO cash compensation, never claim otherwise; mask PNR, permission before sending, case deletion)
- Parent conversation: user wants real-world problem, AI agent that acts, easy/simple explanations; challenges noted: no airline/IRCTC booking API (cannot truly rebook), legal accuracy, AirSewa/AirHelp exist (wedge = during-disruption casework + automatic follow-through)
- Honest product boundary inside this application: it cannot send email to an airline or submit to AirSewa on the user's behalf. It generates the claim/follow-up drafts (copy + mailto), tracks the case with deadlines, analyses pasted airline replies, and produces a downloadable AirSewa-ready pack the user files themselves. UI must say this plainly, never simulate sending.

## Tested sources
### DGCA CAR Section 3, Series M, Part IV (primary rules text, Rev. 4 dated 25 Jan 2023, effective 15 Feb 2023)
**Used by**: deterministic rules engine (server), rights library, claim-letter citations
**Test command**: browser.search `DGCA CAR Section 3 Series M Part IV passenger rights flight cancellation delay refund extraordinary circumstances weather`, then browser.open result 3 (full PDF text, 488 lines read)
**Sample output**: Para 1.5 no compensation for meteorological conditions/ATC; 3.3.1 cancellation notice ≥2 weeks / <2 weeks–24h → alternate flight or refund as acceptable; 3.3.2 not informed as required → alternate or full refund + compensation ₹5,000/₹7,500/₹10,000 by block time (≤1h / 1–2h / >2h, capped at one-way basic fare + fuel charge) + airport meals 3.8.1(a); 3.3.3 no compensation without contact info; 3.3.4 no compensation for extraordinary circumstances; 3.4.1 delay meals at 2h/3h/4h by block time (≤2.5h / 2.5–5h / >5h) if checked in on time; 3.4.2 domestic delay >6h → alternate within 6h or full refund; 3.4.3 delay >24h or >6h for 2000–0300 departures → hotel+transfers 3.8.1(b); 3.4.4 airline not obliged re 3.8 facilities if extraordinary circumstances; 3.2 denied boarding 200%/400% caps ₹10,000/₹20,000; 3.9.1 complain to airline, 3.9.2 AirSewa grievance, 3.9.3 statutory body/court; 3.10.4 nodal officer + appellate authority; 3.10.5 unique complaint reference number
**Processing**: hand-encoded as a deterministic decision table in server code with clause citations on every verdict line; fog/weather/ATC/security/force-majeure reasons suppress cash compensation (1.4/1.5/3.3.4) and flag meals/hotel as not guaranteed under 3.4.4 while alternate/refund choice remains. Uncertainty shown when reason/notice/block-time unknown.
**Source URL (verbatim)**: https://www.goindigo.in/content/dam/s6web/in/en/assets/static-pages/conditions-of-carriage/D3M_M4_R4_Jan2023.pdf

### DGCA CAR Part II refund timelines (Rev. 3, 24 Feb 2026, in force 26 Mar 2026) — secondary reporting, cross-checked across 4 sources
**Used by**: refund-deadline computation in case tracker, rights library
**Test command**: browser.search `DGCA CAR Part II refund timeline credit card 7 days cash immediate travel agent 14 working days 2026`
**Sample output**: credit card refund within 7 days; cash immediate at selling office; agent/portal booking airline must complete within 14 working days; credit shell only with passenger consent; 48-hour look-in window (limits apply). One source cautions the public DGCA portal copy may still show older figures — UI will present timelines as per Part II Rev. 3 with a check-latest note.
**Processing**: deadline = claim/cancellation date + 7 days (card) or +14 working days (agent/portal); shown as tracker milestones, not guarantees.
**Source URLs (verbatim)**: https://www.happyfares.in/news/dgca-passenger-rights-india-guide-2026 ; https://caakhilesh.in/blog/flight-ticket-cancellation-refund-rules-48-hour-window-fee-cap/ ; https://www.re-view.io/blog/flight-cancelled-delayed-refund-compensation-india

### AirSewa escalation route
**Used by**: escalation ladder, AirSewa pack generator, outbound link
**Test command**: browser.search `AirSewa portal official grievance flight complaint India airsewa.gov.in`
**Sample output**: AirSewa is Ministry of Civil Aviation grievance portal (airsewa.gov.in / app), CAR Part IV para 3.9.2; ladder: airline customer care → nodal officer → appellate authority → AirSewa → statutory body/court (3.9.3). Portal URL as printed in sources: https://airsewa.gov.in
**Processing**: outbound link only (target _blank); pack is a downloadable text file with fields AirSewa asks for (airline, PNR, flight, date, summary, relief sought, evidence list). No submission is simulated.

### Message extraction and reply analysis
**Used by**: `extractEvidence` and `analyseReply` server actions
**Processing**: an optional OpenAI-compatible inference provider may extract/classify only facts the user pasted (null when absent, never guesses). Without provider configuration, conservative deterministic fallbacks in `server/src/fallbacks.ts` are used. All entitlement decisions come from the deterministic DGCA table, never the model. Extraction fills editable form fields for user confirmation before any verdict/letter.

### Hero imagery
**Used by**: landing hero background
**Source**: a hand-authored text SVG in `client/src/assets/fog-runway-hero.svg` (foggy runway, amber lights, parked aircraft silhouette, no text/logos) — decoration, not a photograph of a real place, and no binary asset is required to build. No other imagery; airline logos are never reproduced (airlines named in text only).

## Phase 2 readiness (standalone reconciliation, 12 Dec 2026)
Ported from the hosted artifact's Phase 2 with honest standalone adaptations — no platform identity exists here, so nothing fakes a login:
- **Owner identity instead of accounts**: passengers keep the Phase 1 per-case access-token model. The site operator presenting `FOGRESCUE_ADMIN_TOKEN` (header, timing-safe compare, fail closed when unset) runs in owner mode as `owner:<FOGRESCUE_OWNER_ID>`; cases created/opened in owner mode bind to `cases.owner_id` (migration 0004) and open without a token in owner mode. The admin token alone does not open guest cases. Real accounts = the documented auth slot in DEPLOY.md (session → action context).
- **PNR encryption at rest**: AES-256-GCM via node:crypto, `v1.<iv>.<ciphertext+tag>` (same layout as the artifact's WebCrypto form). The key comes only from `FOGRESCUE_PNR_KEY` (base64, 32 bytes) and is never stored in the DB (`app_config` is kept for schema compatibility, unused for secrets). Fail closed: no/invalid key → createCase refuses to store a PNR, the UI says so, and the server warns at startup. Legacy plaintext rows still read; undecryptable rows error clearly on the case page and mask as •••••• in lists. Honest limit: claim-letter draft and pasted evidence are stored as written and may contain the PNR.
- **Deadline reminders**: `server/src/deadlines.ts` copied from the artifact (pure functions, 12 tests in `tests/deadlines.test.ts`); `getReminders` + Cases-page panel; `purgeAt` shown on finished cases/cards.
- **CAPTCHA-ready challenge**: burst gate at ≥25 AI calls/feature/hour requires a one-time arithmetic human check (10-min TTL, single use, ≤60 issued/hour), rendered inline on both AI flows. Turnstile swap point documented in DEPLOY.md; arithmetic only slows naive bots and caps are global, not per-IP.
- **Auto-delete**: `purgeOldCases` (owner-only) deletes resolved/closed cases untouched 180 days + timelines, expired challenges, AI-usage rows >90 days. Standalone runnable path: `npm run purge` CLI (`server/src/purge.ts`, local shell access is the credential) scheduled daily via cron/systemd per DEPLOY.md — there is no in-process scheduler.
- **Monitoring/analytics**: `app_events` privacy-safe counts (kind + timestamp only) written by extract/checkRights/createCase/updateCaseStatus(sent)/analyseReply/airSewaPack; owner-only `getStats` site-health panel. No Sentry/UptimeRobot wiring in code (runbook items).
- **Migration safety**: standalone runner pre-marks only verifiably-present migrations on ledger-less DBs (fixing the Phase 1 bug where pre-marked 0001/0002 were replayed) and applies 0003/0004 as needed; covered by fixture tests (Phase 1 DB, full Phase 2 no-ledger DB, original 0002 DB).
- **Tests**: 41 node:test cases (22 rules + 12 deadlines + 7 standalone: full flow with encrypted-PNR assertions, HTTP admin-token gating, owner binding/reminders/stats/purge, PNR fail-closed, crypto tamper/wrong-key, challenge gate, migration fixtures).

## Long-term data behavior
## Round 3 fixes + sharing (standalone reconciliation, 12 Dec 2026)
Ported from the hosted artifact's round 3 (ChatGPT/Claude review of the live
site, ~/workspace/fogrescue-next-steps.md) with the same honest standalone
adaptations as Phase 2 (no accounts, admin-token owner mode, env PNR key):
- **Hashed access keys + lockout**: migration 0005 adds
  `cases.access_token_hash`, `ai_calls.client_id`, `access_attempts`. New
  cases store only the SHA-256 hash; legacy plaintext rows upgrade on first
  successful open; 10 failed attempts/hour lock token access; lost-key
  policy stated in the privacy page.
- **Per-device AI limits**: 12 AI calls/hour per opaque browser device id,
  layered under per-feature caps + daily kill switch; not IP-based (CGNAT).
- **IST deadlines**: all day math via `istDateKey()` (explicit
  Asia/Kolkata); tests use late-evening UTC instants.
- **Never assume fog**: form default cause "Not told", unknown cause →
  uncertain compensation/meals/hotel with both branches, stated reason on
  every verdict, `humanReview` needs-a-human outcome (denied boarding,
  agent/portal, long-haul, unconfirmed cause).
- **Disclaimer everywhere**: verdict, claim letter, AirSewa pack, share
  report; stored pre-round-3 verdicts still parse via schema defaults.
- **WhatsApp share report**: `shareReport` action from flight facts only
  (no PNR/name/contact field exists in its schema); wa.me anchor + copy
  fallback on check result and case page.
- **Progress tracker**: 7-step tracker with next action + next deadline
  date; case cards show "Step n of 7".
- **OG tags** in client/index.html (text-only, no og:image).
- **README/DEPLOY corrected** to the live Railway deployment + backup
  routine; `railpack.json` + `.dockerignore` pin npm builds and exclude
  the stale bun.lock (snapshot pushes cannot delete repo files).
- **Tests**: artifact suite 47 (31 rules + 16 deadlines) plus standalone
  suite incl. hashed-token, lockout, per-device limit, share-report
  no-PNR, and 0005 migration fixtures.
- **Refresh policy**: no external live data; DGCA rules are versioned reference content in code with revision dates shown. One daily retention sweep (`npm run purge`, operator-scheduled) deletes finished cases after 180 days; no content refresh cron.
- **Growth**: user-created cases only (starts empty; a clearly-labelled sample SMS can be loaded into the intake form but is never saved as a case unless the user saves it). Case events append as the user logs sent/reply/escalation steps. `app_events` grows by one small row per product event (counts only).
- **Ordering**: cases newest-updated first; timeline chronological.
- **Time semantics**: flight date/time and notice timing are user-entered local facts; refund/follow-up deadlines computed from user-marked sent dates; created/updated instants rendered viewer-local. PNR stored only if user enters it and a valid encryption key is configured, masked in list views, deletable with the case and auto-deleted with finished cases after 180 days.

## Rejected approaches
- **Tried**: simulating SES email sending / Step Functions escalation / airline sandbox replies from the hackathon spec.
  **Why rejected**: user explicitly wants a production website for themselves, not a hackathon demo; fake sending would be dishonest. Replaced with real drafts (copy/mailto), user-marked sent dates, deadline tracking, reply analysis, and a real AirSewa pack download.
- **Tried**: promising rebooking or cash compensation for fog.
  **Why rejected**: no airline API exists for this, and DGCA para 1.5/3.3.4 bars compensation for meteorological causes — the site's credibility rests on stating this clearly.
- **Tried**: hard-coding airline nodal-officer emails.
  **Why rejected**: contacts change and unverified emails would misdirect claims; UI directs users to the nodal officer/appellate contacts each airline must publish (para 3.10.4) and lets them paste the address into the draft.
