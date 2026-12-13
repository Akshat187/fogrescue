# Winter Disruption Assistant
Route /delayed (client/src/Delayed.tsx) + winterDisruption action (server/src/disruption.ts). For a passenger whose flight is delayed/cancelled today: fail-closed flight status (FlightAware only when configured; otherwise "unknown", never invented), origin airport weather (METAR/Open-Meteo, freshness-labelled, context only — never proof of cause), deterministic DGCA verdict via rules.decide(), official airline manage-booking rebooking links with seatAvailability always "unknown" and priceInr always null (no inventory provider — never claim seats/prices), and a PNR-free family ETA message (free text scrubbed) the user sends themselves via WhatsApp/share/copy.
Honesty rules: fog/weather = extraordinary circumstance when genuinely the cause (no cash compensation claim); claimed-but-unverified cause = uncertain. Dashboard surfaces urgent travel first and links here. Tests: tests/disruption.test.ts + Playwright delayed-page spec.

Family watcher: signed-in traveller saves flight on /delayed (no PNR field),
gets /family#t=<token> link (fragment only, hash stored, 7-day expiry,
revocable) to send family themselves. Family page shows reported status,
origin weather context, and deterministic what-to-do-now card
(wait/rebook/hotel/refund). Silent unless status changes into a
disruption, then one in-app notification. No live status is invented.
