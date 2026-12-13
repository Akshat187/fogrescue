# FogRescue Weather — methodology, providers, IMD investigation

Updated 13 Dec 2026 (Weather Round 1). Code: `server/src/intelligence.ts`,
`client/src/weather.ts`, `client/src/ist.ts`, WeatherPage in
`client/src/App.tsx`. Tests: `tests/weather.test.ts`,
`tests/intelligence.test.ts`, weather spec in `e2e-browser/fogrescue.spec.ts`.

## The FogRescue fog-risk indicator (not an official warning)

Every band shown on `/weather` and `/delayed` is labelled **"FogRescue
fog-risk indicator (not an official IMD, DGCA or airport warning)"**. It is
derived by FogRescue from reported/forecast **visibility only**:

| Band | Visibility |
|---|---|
| severe | below 550 m |
| high | 550–999 m |
| moderate | 1,000–2,999 m |
| low | 3,000 m or more |
| unknown | visibility not reported — nothing guessed |

It is not an IMD/DGCA/airport warning, not a delay/cancellation prediction,
and never proves why a flight was disrupted or decides DGCA rights (the
deterministic rules engine does that from confirmed facts; fog genuinely
causing a disruption is an extraordinary circumstance with no cash
compensation). The API returns `indicatorLabel`, `methodology` and a
per-report `fogRiskLabel` so no client can present the band as official.

## Providers (in order)

1. **AviationWeather METAR** (free, no key) — observed at the airport,
   includes visibility. Primary source.
2. **IMD current weather** — only when fully configured via env (below).
   Its product reports temperature/humidity/wind/present-weather code but
   **no visibility**, so an IMD-only report honestly carries
   `visibilityM: null` and indicator `unknown`.
3. **Open-Meteo** (free, no key) — model forecast, labelled forecast, never
   presented as an airport observation.

Each provider call times out after 6 s (`WEATHER_FETCH_TIMEOUT_MS`) and
falls through to the next provider. If every provider fails and there is no
cached report, the airport is shown unavailable — conditions are never
invented.

## Refresh, cache, stale data

- Server cache: 10 minutes per airport per provider chain
  (`WEATHER_CACHE_MS`), shared by the map/batch and single-airport views;
  concurrent requests share one in-flight fetch.
- UI auto-refresh: every 10 minutes **while the tab is visible and online**
  (`weatherRefetchInterval` in `client/src/weather.ts`); pauses when hidden
  or offline, catches up on focus/reconnect.
- Manual "Refresh now" sends `forceRefresh`, bypassing the server cache at
  most once a minute per airport (provider protection); sooner requests get
  the cached report with an explanatory `refreshNote`.
- A failed refresh **retains the last successful data**, labelled
  stale/retained with the failure note and recomputed freshness, instead of
  blanking the page. The UI shows last successful provider fetch, oldest
  airport data, and last attempt (IST), plus a refresh-failed banner over
  retained data.
- Timestamp semantics (do not regress): the batch `generatedAt` is only
  when the response was assembled — it advances on every request,
  including cached/retained-stale ones, so it is labelled "Batch
  assembled" and never used as a freshness time. `lastSuccessfulFetchAt`
  / `oldestSuccessfulFetchAt` in the batch response derive from the
  actual `fetchedAt` of `status:"ok"` reports only; unavailable entries
  (stamped with request time) never count, and a total outage yields
  `null` (UI: "No successful provider fetch yet"). Regression tests:
  `tests/failure-modes.test.ts`.

## Map

Schematic SVG: hand-drawn India outline (orientation only, **not an official
boundary**, not to scale, no map tiles/CDN) with airport dots projected from
lat/lon, IATA labels, a threshold legend, and risk-band filters. Dots are
keyboard-focusable buttons (Tab + Enter/Space, visible focus ring,
`aria-pressed`, descriptive labels); the adjacent list carries the exact
values for anyone who cannot use the map.

## IST dates

"Today" is always the Asia/Kolkata calendar date, client
(`client/src/ist.ts`) and server (`istDateKey` in
`server/src/deadlines.ts`) alike — never UTC (which lags IST 00:00–05:30)
and never the device timezone. Weather flight-date defaults, case event
dates, community month buckets and nodal-contact staleness all use IST;
midnight-boundary behaviour is unit-tested.

## IMD investigation (13 Dec 2026, web research)

Findings from IMD's own publications and the API reference:

- IMD runs an API portal at `api.imd.gov.in` (reference:
  `https://api.imd.gov.in/public/api_reference.html`) with JSON endpoints
  such as `/api/v1/current_wx` (current weather: MSLP, wind, temperature,
  present-weather code, nebulosity, humidity, 24 h rainfall — **no
  visibility field**) and `/api/v1/cityforecast` (7-day city forecast).
- Calls without an API key return **401 "API key missing"**. Keys come with
  a portal account after profile validation; IMD's API document
  (`https://mausam.imd.gov.in/Forecast/marquee_data/API_doc.pdf`) directs
  organisations to IMD's nodal officer to use the APIs under IMD's terms
  and conditions. No public licence, rate card or quota is published, and
  IP whitelisting of the calling server has been reported — so there is no
  self-serve, licence-clear way for FogRescue to consume IMD today.
- Historical/archival data is chargeable via IMD's Data Supply Portal
  (`dsp.imdpune.gov.in`), with an undertaking restricting use to the
  declared purpose and prohibiting onward sharing without prior written
  approval. Real-time AWS data was restricted to designated users in 2025.

Conclusion: **do not scrape IMD pages or ship an IMD key/mapping we do not
have.** FogRescue keeps METAR + Open-Meteo, and ships a fail-closed IMD
provider abstraction ready for owner onboarding:

- Set **both** `FOGRESCUE_IMD_API_KEY` and `FOGRESCUE_IMD_STATION_IDS`
  (JSON, e.g. `{"DEL":"42182"}`) after IMD onboarding/terms agreement;
  optional `FOGRESCUE_IMD_API_KEY_HEADER` (default `x-api-key`) and
  `FOGRESCUE_IMD_BASE_URL` (default `https://api.imd.gov.in/api/v1`, https
  only). Partial/invalid config disables IMD with an explanatory
  `providers.imdNote` in the batch response — never a silent fake.
- The exact JSON key spellings could not be verified without a key, so
  `parseImdCurrentWx` accepts the documented label variants, trusts wind
  only from an explicit km/h field (unit unverified otherwise), and throws
  on unrecognisable responses so the chain falls through to Open-Meteo.
  **On onboarding, verify the field mapping and licence terms against a
  live response before trusting IMD values**, and confirm attribution
  requirements with IMD.
