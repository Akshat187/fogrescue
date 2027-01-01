# DGCA entitlement edge-case matrix (Task 3, 1 Jan 2027)

Source verified 1 Jan 2027: DGCA Civil Aviation Requirements,
Section 3 – Air Transport, Series M, Part IV, Issue I (6 Aug 2010),
**Rev. 4 dated 25 Jan 2023, effective 15 Feb 2023** — "Facilities to
be provided to passengers by airlines due to denied boarding,
cancellation of flights and delays in flights". Full text read from
the DGCA CAR PDF (`D3M_M4_R4_Jan2023.pdf`, hosted by IndiGo; DGCA's
own portal also hosts the Dec 2022 draft of the same revision).
No newer Part IV revision was found. This is an independent summary;
the official CAR text prevails and no outcome is guaranteed.

Tests: `tests/dgca-edge-matrix.test.ts` (58 table-driven cases,
-1/at/+1 minute or km at every threshold, asserting exact status,
CAR clause, amount and explanation).

## Matrix (clause → boundary → result)

| Area | Clause | Boundary | Result |
|---|---|---|---|
| Cancellation notice | 3.3.1 | ≥14d (20160m) | alternate/refund choice, no compensation |
| Cancellation notice | 3.3.1 | 24h–14d (1440m incl.) | alternate/refund choice, no compensation |
| Cancellation notice | 3.3.2 | <24h (1439m) | compensation + full refund, or alternate |
| Missed connection, same ticket | 3.3.2 | any notice | compensation band applies |
| Cancellation cap | 3.3.2 | block ≤1h / ≤2h / >2h | lower of ₹5,000 / ₹7,500 / ₹10,000 and one-way basic fare + fuel |
| No contact details | 3.3.3 | email/phone missing | no compensation; refund/alternate + waiting facilities remain |
| Extraordinary (fog/ATC/security) | 1.5, 3.3.4 | claimed, unproven | compensation **uncertain**; alternate/refund entitled either way |
| Cause unknown | 1.5, 3.3.2 | — | compensation uncertain, never assumed fog |
| Delay meals | 3.4.1, 3.8.1(a) | block ≤2.5h→2h, ≤5h→3h, >5h→4h ("or more") | free meals only if checked in on time (true); false = not entitled; unknown/null = uncertain |
| Delay alternate/refund | 3.4.2 | domestic, **more than** 6h (361m) | alternate within 6h OR full refund; international = no 3.4.2 right; unknown sector = uncertain |
| Delay hotel | 3.4.3, 3.8.1(b) | **more than** 24h, or >6h for 20:00–03:00 departures | hotel + transfers when necessary |
| Delay facilities, extraordinary | 3.4.4 | fog claimed | meals/hotel uncertain (MoCA 19 Dec 2025 memo kept uncertain, never guaranteed) |
| Denied boarding definition | 2.6, 3.2.1–3.2.2 | confirmed ticket + reported on time + involuntary + denied due to over-capacity (confirmed timely passengers exceeding seats) | explicit false = not denied boarding / volunteer benefits only / no 3.2.2 bands; any prerequisite missing = compensation uncertain, never a firm band; **unknown stated cause never establishes over-capacity** (explicit `deniedDueOvercapacity: true`, or overbooking stated cause with the exact fact absent, does; explicit false overrides an overbooking label) |
| Volunteers first | 3.2.1 | over-capacity condition | airline must first ask for volunteers **provided** the airports concerned have dedicated check-in facilities/gate areas which make it practical — shown as `ask` (conditional), never unconditional entitled; over-capacity unestablished = uncertain, explicitly not over-capacity = not entitled |
| Volunteer | 2.7, 3.2.1 | surrendered seat | agreed benefits only, no fixed compensation |
| Denied, alternate ≤1h | 3.2.2 | 60m incl. | no compensation |
| Denied, alternate ≤24h | 3.2.2(a) | 61–1440m | 200% basic+fuel, cap ₹10,000 |
| Denied, alternate >24h | 3.2.2(b) | 1441m+ | 400%, cap ₹20,000 |
| Denied, declines alternate | 3.2.2(c) | — | full refund + 400%, cap ₹20,000 |
| Denied, missed connection | 3.2.3 | booked on connecting flights + denied boarding on first leg + final arrival ≥3h late (180m incl.) + 2.6/3.2.1 eligibility | first airline compensates under 3.2.2; timing alone or eligibility alone = uncertain naming missing facts; any explicit false = not entitled; <180m = not entitled |
| Downgrade domestic | 3.5.1(a) | — | 75% of ticket cost incl. taxes |
| Downgrade international | 3.5.1(b) | ≤1500km / ≤3500km / >3500km | 30% / 50% / 75% of ticket cost incl. taxes |
| Mode of payment | 3.7.1 | — | cash / bank transfer / vouchers only with signed agreement |

Exact facts are optional `Facts` fields (`noticeMinutesBeforeDeparture`,
`missedConnectionSameTicket`, `alternateDepartureAfterOriginalMinutes`,
`passengerAcceptsAlternate`, `volunteer`, `confirmedTicket`,
`reportedOnTime`, `deniedDueOvercapacity`, `bookedConnectingFlights`,
`deniedFirstLeg`, `finalArrivalDelayMinutes`, `sectorType`,
`downgradeDistanceKm`), accepted by the API `factsShape`. Exact notice minutes override the legacy notice bucket (including
`unknown`). Absent facts are never guessed; zero or partial
denied-boarding facts never produce firm compensation — the item
stays uncertain naming the missing prerequisites (confirmed ticket,
timely reporting, involuntary denial, denial due to the para 3.2.1
over-capacity condition) with the 200%/400% bands as
explanation only, until all are established. Para 3.2.3 additionally
needs the connecting-booking and first-leg-denial facts.
The web UI does not collect these exact fields yet (follow-up task).

## Mismatches fixed by this matrix

1. Denied boarding was a generic 200%/400% summary for every case —
   now exact band/amount, volunteer, confirmed/timely, decline and
   connection outcomes when facts are supplied.
2. Downgrade always explained domestic 75% — now exact domestic /
   international distance band and rupee amount.
3. Delay >6h alternate/refund was shown entitled without sector —
   para 3.4.2 is domestic-only: international = not entitled under
   3.4.2, unknown sector = uncertain.
4. Meals with `checkedIn: false` were "uncertain" — para 3.4.1
   requires check-in on time, so not entitled on those facts.
5. Cancellation notice buckets could not decide exact 24h/14d
   boundaries or missed-connection-same-ticket — exact minutes now win.
6. Night-hotel window used whole hours — now exact 20:00/03:00 minutes.
7. Unknown-cause denied boarding could still reach a firm 200%/400%
   band from confirmed+timely+involuntary alone — para 3.2.2 needs
   denial due to the para 3.2.1 over-capacity condition, now an
   explicit fact; unknown/missing = uncertain, explicit false =
   no 3.2.2 bands (cancellation/delay rights not decided by that).
8. Para 3.2.3 entitled on final-arrival ≥180m + eligibility alone —
   now also requires booked-on-connecting-flights and
   denied-on-first-leg facts; missing = uncertain, explicit false =
   not entitled.
9. Volunteers-first shown as unconditional entitled — para 3.2.1
   conditions it on dedicated check-in/gate facilities making it
   practical; now `ask`/uncertain with the proviso named (Hindi
   verdict wording likewise conditional).

## Ambiguities (explicit, not guessed)

- Para 3.3.2 "either alternate flight … or compensation in addition
  to full refund": whether accepting an alternate also keeps
  compensation is not stated. Engine wording ties compensation to
  taking the refund; the 1-hour denied-boarding exception (3.2.2)
  does **not** appear in 3.3 and is not applied to cancellations.
- Endpoints: 3.3.1 "at least two weeks" / "up to 24 hours" encoded
  as 20160m and 1440m inclusive in the informed bands. 3.4.3
  "between 2000 and 0300" encoded 20:00 inclusive, 03:00 exclusive.
  3.5.1(b) 1500km is explicitly "or less" (30%); 3500km encoded in
  the 50% band ("between 1500 km to 3500 km"), >3500km is 75%.
  3.2.2 "within one hour / within 24 hours" encoded inclusive.
- Para 3.2.3 connection compensation vs the 3.2.2 alternate-timing
  bands can overlap; engine reports both items, human review stays.
- Para 3.6.1 foreign carriers may pay under their country-of-origin
  regulations instead — not modelled; amounts shown are CAR amounts.
- Para 3.4.2 parenthetical (revised time communicated >24h prior)
  and expected-vs-actual delay are not captured facts.
- Extraordinary cause is airline-claimed, not proven, in FogRescue
  facts — compensation/care stay uncertain until the recorded cause
  is shown. MoCA fog memo handling preserved as uncertain.
- Baggage is outside Part IV and outside this matrix.
