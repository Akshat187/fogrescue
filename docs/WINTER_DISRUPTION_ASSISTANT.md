# Winter Disruption Assistant
Route /delayed (client/src/Delayed.tsx) + winterDisruption action (server/src/disruption.ts). For a passenger whose flight is delayed/cancelled today: fail-closed flight status (FlightAware only when configured; otherwise "unknown", never invented), origin airport weather (METAR/Open-Meteo, freshness-labelled, context only — never proof of cause), deterministic DGCA verdict via rules.decide(), official airline manage-booking rebooking links with seatAvailability always "unknown" and priceInr always null (no inventory provider — never claim seats/prices), and a PNR-free family ETA message (free text scrubbed) the user sends themselves via WhatsApp/share/copy.
Honesty rules: fog/weather = extraordinary circumstance when genuinely the cause (no cash compensation claim); claimed-but-unverified cause = uncertain. Dashboard surfaces urgent travel first and links here. Tests: tests/disruption.test.ts + Playwright delayed-page spec.

Family watcher (PR #1, verified tracking PR #3): signed-in traveller saves
a Delhi flight on /delayed (DEL on exactly one side, both directions, no
PNR field, no silent DEL default), gets /family#t=<token> link (fragment
only, hash stored, 7-day expiry, revocable) to send family themselves.
Family page calls the configured flight provider (5-min cache + in-flight
dedupe; stale labelled; not-confirmed when unconfigured/unavailable/route
mismatch) and shows provider-confirmed status separately from
traveller-reported. What-to-do card is driven by the deterministic DGCA
engine with certainty + missing facts — entitlements are never promised
from delay hours alone. Silent on normal days; owner notified in-app once
per new provider-confirmed disruption transition (migration 0014), never
by automatic WhatsApp/SMS/push. No live status is invented.
