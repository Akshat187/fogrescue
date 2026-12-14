// Airport weather/fog intelligence + flight-tracking provider abstraction.
// Weather is CONTEXT only: observed/forecast conditions at an airport never
// prove why a particular flight was delayed or cancelled, and never decide
// DGCA entitlement (rules.ts does that from confirmed facts).
// Free, no-key sources: AviationWeather METAR (observed) + Open-Meteo
// (forecast/current model). IMD (api.imd.gov.in) is an opt-in provider that
// fails closed until the owner completes IMD onboarding (API key + station
// mapping + terms — see docs/WEATHER.md); it never fabricates data and its
// current-weather product reports no visibility, so it cannot drive the
// fog-risk indicator on its own. Flight tracking needs a paid provider key
// and fails closed without one — no fabricated status, ever.

export type Airport = { iata: string; icao: string; city: string; name: string; lat: number; lon: number };
export const AIRPORTS: Airport[] = [
  { iata: "DEL", icao: "VIDP", city: "Delhi", name: "Indira Gandhi Intl", lat: 28.5562, lon: 77.1 },
  { iata: "BOM", icao: "VABB", city: "Mumbai", name: "Chhatrapati Shivaji Maharaj Intl", lat: 19.0896, lon: 72.8656 },
  { iata: "BLR", icao: "VOBL", city: "Bengaluru", name: "Kempegowda Intl", lat: 13.1986, lon: 77.7066 },
  { iata: "HYD", icao: "VOHS", city: "Hyderabad", name: "Rajiv Gandhi Intl", lat: 17.2313, lon: 78.4294 },
  { iata: "MAA", icao: "VOMM", city: "Chennai", name: "Chennai Intl", lat: 13.06, lon: 80.1693 },
  { iata: "CCU", icao: "VECC", city: "Kolkata", name: "Netaji Subhas Chandra Bose Intl", lat: 22.6547, lon: 88.4467 },
  { iata: "AMD", icao: "VAAH", city: "Ahmedabad", name: "Sardar Vallabhbhai Patel Intl", lat: 23.0734, lon: 72.6347 },
  { iata: "PNQ", icao: "VAPO", city: "Pune", name: "Pune Airport", lat: 18.5822, lon: 73.9197 },
  { iata: "JAI", icao: "VIJP", city: "Jaipur", name: "Jaipur Intl", lat: 26.8242, lon: 75.8122 },
  { iata: "LKO", icao: "VILK", city: "Lucknow", name: "Chaudhary Charan Singh Intl", lat: 26.7606, lon: 80.8893 },
  { iata: "PAT", icao: "VEPT", city: "Patna", name: "Jay Prakash Narayan Intl", lat: 25.5913, lon: 85.088 },
  { iata: "GAU", icao: "VEGT", city: "Guwahati", name: "Lokpriya Gopinath Bordoloi Intl", lat: 26.1061, lon: 91.5859 },
  { iata: "IXC", icao: "VICG", city: "Chandigarh", name: "Chandigarh Intl", lat: 30.6735, lon: 76.7885 },
  { iata: "ATQ", icao: "VIAR", city: "Amritsar", name: "Sri Guru Ram Dass Jee Intl", lat: 31.7096, lon: 74.7973 },
  { iata: "SXR", icao: "VISR", city: "Srinagar", name: "Sheikh ul-Alam Intl", lat: 33.9871, lon: 74.7742 },
  { iata: "IXB", icao: "VEBD", city: "Bagdogra", name: "Bagdogra Airport", lat: 26.6812, lon: 88.3286 },
  { iata: "BBI", icao: "VEBS", city: "Bhubaneswar", name: "Biju Patnaik Intl", lat: 20.2444, lon: 85.8178 },
  { iata: "COK", icao: "VOCI", city: "Kochi", name: "Cochin Intl", lat: 10.152, lon: 76.4019 },
  { iata: "TRV", icao: "VOTV", city: "Thiruvananthapuram", name: "Trivandrum Intl", lat: 8.4821, lon: 76.92 },
  { iata: "GOI", icao: "VOGO", city: "Goa (Dabolim)", name: "Manohar Intl / Dabolim", lat: 15.3808, lon: 73.8314 },
];
export function findAirport(code: string): Airport | null {
  const c = code.trim().toUpperCase();
  return AIRPORTS.find((a) => a.iata === c || a.icao === c) ?? null;
}

export type Freshness = "fresh" | "recent" | "stale" | "unknown";
export function freshnessLabel(observedAt: string | null, now = Date.now()): { freshness: Freshness; ageMinutes: number | null } {
  if (!observedAt) return { freshness: "unknown", ageMinutes: null };
  const t = Date.parse(observedAt);
  if (!Number.isFinite(t)) return { freshness: "unknown", ageMinutes: null };
  const age = Math.max(0, Math.round((now - t) / 60000));
  return { freshness: age <= 60 ? "fresh" : age <= 180 ? "recent" : "stale", ageMinutes: age };
}
export type FogRisk = "severe" | "high" | "moderate" | "low" | "unknown";
export function fogRisk(visibilityM: number | null): FogRisk {
  if (visibilityM == null || !Number.isFinite(visibilityM)) return "unknown";
  if (visibilityM < 550) return "severe";
  if (visibilityM < 1000) return "high";
  if (visibilityM < 3000) return "moderate";
  return "low";
}

export const WEATHER_CACHE_MS = 600_000; // 10 minutes, matches UI auto-refresh
export const WEATHER_MANUAL_REFRESH_MIN_MS = 60_000; // provider protection
export const WEATHER_FETCH_TIMEOUT_MS = 6_000;
export const FOG_RISK_INDICATOR_LABEL =
  "FogRescue fog-risk indicator (not an official IMD, DGCA or airport warning)";
export const FOG_RISK_METHODOLOGY =
  "Derived by FogRescue from reported/forecast visibility only: severe below 550 m, high 550-999 m, moderate 1,000-2,999 m, low 3,000 m or more, unknown when visibility is not reported. It is not an official IMD, DGCA or airport warning, not a delay/cancellation prediction, and never proves why a flight was disrupted. See docs/WEATHER.md.";
export function fogRiskLabel(risk: FogRisk): string {
  return `FogRescue fog-risk indicator: ${risk}`;
}

export type WeatherReport = {
  airport: Airport;
  kind: "observed" | "forecast";
  source: string;
  observedAt: string | null;
  fetchedAt: string;
  freshness: Freshness;
  ageMinutes: number | null;
  visibilityM: number | null;
  temperatureC: number | null;
  dewpointC: number | null;
  humidityPct: number | null;
  windKmh: number | null;
  condition: string;
  fogRisk: FogRisk;
  fogRiskLabel: string;
  indicatorLabel: string;
  methodology: string;
  rawMetar: string | null;
  disclaimer: string;
  /** True when this report came from the server cache (fresh or retained
   * after a failed refresh) rather than a just-completed provider call. */
  servedFromCache: boolean;
  /** Why cached/stale data is being shown, or null on a fresh fetch. */
  refreshNote: string | null;
};
export const WEATHER_DISCLAIMER =
  "Weather is context only. Conditions at an airport do not prove why your flight was delayed or cancelled, and do not decide your DGCA rights — the airline must state and prove the cause.";

type FetchFn = typeof fetch;
async function fetchJson(url: string, fetchFn: FetchFn, headers?: Record<string, string>, timeoutMs = WEATHER_FETCH_TIMEOUT_MS): Promise<any> {
  // Ref'd timer + AbortController, not AbortSignal.timeout(): its timer is
  // unref'd, so a hanging provider can let the event loop empty before the
  // abort fires (observed in CI: the timeout test and every later test in
  // the file failed when nothing else kept the process alive).
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error(`provider timeout after ${timeoutMs}ms`)), timeoutMs);
  try {
    const res = await fetchFn(url, { headers: { accept: "application/json", ...headers }, signal: controller.signal });
    if (!res.ok) throw new Error(`provider HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function metarVisibilityM(raw: string | null): number | null {
  if (!raw) return null;
  if (/\bCAVOK\b/.test(raw)) return 10000;
  const tokens = raw.split(/\s+/);
  for (const tok of tokens) {
    if (/^\d{4}$/.test(tok)) { const n = Number(tok); return n === 9999 ? 10000 : n; }
    const rvr = /^R\d{2}[LCR]?\/(\d{4})/.exec(tok); if (rvr) return Number(rvr[1]);
  }
  return null;
}
export function parseMetar(airport: Airport, row: any, fetchedAt = new Date().toISOString()): WeatherReport {
  // AviationWeather visib is statute miles (number or "10+"); convert to m.
  let visM: number | null = null;
  if (typeof row?.visib === "number") visM = Math.round(row.visib * 1609.34);
  else if (typeof row?.visib === "string") { const n = parseFloat(row.visib); if (Number.isFinite(n)) visM = Math.round(n * 1609.34); }
  const observedAt = typeof row?.reportTime === "string" ? row.reportTime : typeof row?.obsTime === "number" ? new Date(row.obsTime * 1000).toISOString() : null;
  const f = freshnessLabel(observedAt, Date.parse(fetchedAt));
  const raw = typeof row?.rawOb === "string" ? row.rawOb : null;
  const rawVis = metarVisibilityM(raw); if (rawVis != null) visM = rawVis; // raw METAR metres win over statute-mile conversion (3500 must not become 3492)
  const foggy = raw ? /\b(FG|BR|HZ)\b/.test(raw) : false;
  return {
    airport, kind: "observed", source: "AviationWeather METAR (observed at airport)",
    observedAt, fetchedAt, ...f, visibilityM: visM,
    temperatureC: num(row?.temp), dewpointC: num(row?.dewp), humidityPct: null,
    windKmh: num(row?.wspd) == null ? null : Math.round(num(row.wspd)! * 1.852),
    condition: foggy ? "Fog / mist / haze reported in METAR" : visM != null && visM < 3000 ? "Reduced visibility reported" : "No fog reported in latest METAR",
    fogRisk: fogRisk(visM), fogRiskLabel: fogRiskLabel(fogRisk(visM)),
    indicatorLabel: FOG_RISK_INDICATOR_LABEL, methodology: FOG_RISK_METHODOLOGY,
    rawMetar: raw, disclaimer: WEATHER_DISCLAIMER, servedFromCache: false, refreshNote: null,
  };
}
export function parseOpenMeteo(airport: Airport, json: any, fetchedAt = new Date().toISOString()): WeatherReport {
  const cur = json?.current ?? {};
  const hourly = json?.hourly ?? {};
  let visM: number | null = null;
  if (Array.isArray(hourly.visibility) && Array.isArray(hourly.time) && typeof cur.time === "string") {
    const idx = hourly.time.findIndex((t: string) => t.slice(0, 13) === cur.time.slice(0, 13));
    if (idx >= 0) visM = num(hourly.visibility[idx]);
  }
  const observedAt = typeof cur.time === "string" ? new Date(cur.time + (cur.time.endsWith("Z") ? "" : "Z")).toISOString() : null;
  const f = freshnessLabel(observedAt, Date.parse(fetchedAt));
  return {
    airport, kind: "forecast", source: "Open-Meteo (model forecast, not an airport observation)",
    observedAt, fetchedAt, ...f, visibilityM: visM,
    temperatureC: num(cur.temperature_2m), dewpointC: null, humidityPct: num(cur.relative_humidity_2m),
    windKmh: num(cur.wind_speed_10m),
    condition: visM != null && visM < 1000 ? "Forecast low visibility — fog possible" : "Forecast visibility not in fog range",
    fogRisk: fogRisk(visM), fogRiskLabel: fogRiskLabel(fogRisk(visM)),
    indicatorLabel: FOG_RISK_INDICATOR_LABEL, methodology: FOG_RISK_METHODOLOGY,
    rawMetar: null, disclaimer: WEATHER_DISCLAIMER, servedFromCache: false, refreshNote: null,
  };
}

export interface WeatherProvider { name: string; getWeather(airport: Airport): Promise<WeatherReport>; }
export class MetarProvider implements WeatherProvider {
  name = "aviationweather-metar";
  constructor(private fetchFn: FetchFn = fetch, private timeoutMs = WEATHER_FETCH_TIMEOUT_MS) {}
  async getWeather(airport: Airport): Promise<WeatherReport> {
    const json = await fetchJson(`https://aviationweather.gov/api/data/metar?ids=${airport.icao}&format=json&hours=3`, this.fetchFn, undefined, this.timeoutMs);
    const row = Array.isArray(json) ? json[0] : null;
    if (!row) throw new Error("no METAR available");
    return parseMetar(airport, row);
  }
}
export class OpenMeteoProvider implements WeatherProvider {
  name = "open-meteo";
  constructor(private fetchFn: FetchFn = fetch, private timeoutMs = WEATHER_FETCH_TIMEOUT_MS) {}
  async getWeather(airport: Airport): Promise<WeatherReport> {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${airport.lat}&longitude=${airport.lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m&hourly=visibility&forecast_days=1&timezone=UTC`;
    return parseOpenMeteo(airport, await fetchJson(url, this.fetchFn, undefined, this.timeoutMs));
  }
}

// ---- IMD (India Meteorological Department): opt-in, fail-closed ----------
// Investigation 13 Dec 2026 (docs/WEATHER.md): IMD runs an API portal at
// api.imd.gov.in (reference: /public/api_reference.html) with endpoints such
// as /api/v1/current_wx and /api/v1/cityforecast. Calls without an API key
// return 401; organisational use is arranged with IMD's nodal officer under
// IMD's terms, no public licence/rate card is published, and IP whitelisting
// has been reported. Historical data is chargeable via dsp.imdpune.gov.in.
// FogRescue therefore ships NO IMD key, NO station mapping and NO scraped
// IMD data. The provider below only activates when the owner sets ALL of
// FOGRESCUE_IMD_API_KEY + FOGRESCUE_IMD_STATION_IDS (JSON IATA -> IMD station
// id) after onboarding; partial/invalid config fails closed and METAR +
// Open-Meteo keep serving. current_wx documents temperature, humidity, wind
// and a present-weather code but NO visibility, so an IMD report honestly
// carries visibilityM=null and fog-risk indicator "unknown" (unless a future
// response carries an explicit visibility-in-metres field). It sits after
// METAR in the chain so airport-observed visibility wins when available.
// The exact JSON key spellings could not be verified without a key, so the
// parser accepts the documented label variants and throws (falling through
// to Open-Meteo) when nothing recognisable is present — verify the mapping
// against a live response during onboarding before trusting it.
export type ImdConfig = { apiKey: string; stationIds: Record<string, string>; apiKeyHeader: string; baseUrl: string };
export function imdConfigFromEnv(env: NodeJS.ProcessEnv = process.env): { config: ImdConfig | null; configured: boolean; note: string } {
  const apiKey = env.FOGRESCUE_IMD_API_KEY?.trim() ?? "";
  const rawStations = env.FOGRESCUE_IMD_STATION_IDS?.trim() ?? "";
  const apiKeyHeader = (env.FOGRESCUE_IMD_API_KEY_HEADER?.trim() || "x-api-key").toLowerCase();
  const baseUrl = (env.FOGRESCUE_IMD_BASE_URL?.trim() || "https://api.imd.gov.in/api/v1").replace(/\/+$/, "");
  if (!apiKey && !rawStations) return { config: null, configured: false, note: "IMD not configured (needs an IMD API key + station mapping after IMD onboarding and terms agreement); using METAR/Open-Meteo." };
  if (!apiKey || !rawStations) return { config: null, configured: false, note: "IMD config incomplete: set both FOGRESCUE_IMD_API_KEY and FOGRESCUE_IMD_STATION_IDS, or neither. IMD disabled (fail-closed); using METAR/Open-Meteo." };
  let stationIds: Record<string, string>;
  try {
    const parsed: unknown = JSON.parse(rawStations);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
    stationIds = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof v !== "string" && typeof v !== "number") throw new Error("bad station id");
      stationIds[k.trim().toUpperCase()] = String(v);
    }
    if (Object.keys(stationIds).length === 0) throw new Error("empty");
  } catch {
    return { config: null, configured: false, note: "FOGRESCUE_IMD_STATION_IDS is not a JSON object like {\"DEL\":\"42182\"}. IMD disabled (fail-closed); using METAR/Open-Meteo." };
  }
  if (!baseUrl.startsWith("https://")) return { config: null, configured: false, note: "FOGRESCUE_IMD_BASE_URL must be https. IMD disabled (fail-closed); using METAR/Open-Meteo." };
  if (!/^[a-z0-9-]+$/.test(apiKeyHeader)) return { config: null, configured: false, note: "FOGRESCUE_IMD_API_KEY_HEADER is not a valid header name. IMD disabled (fail-closed); using METAR/Open-Meteo." };
  return { config: { apiKey, stationIds, apiKeyHeader, baseUrl }, configured: true, note: "IMD configured via env (key + station mapping). Verify field mapping and licence terms against the live IMD response; visibility is not part of current_wx, so the fog-risk indicator stays unknown on IMD-only reports." };
}

const IMD_WEATHER_CODES: Record<number, string> = {
  4: "Visibility reduced by smoke (IMD weather code 04)",
  5: "Haze (IMD weather code 05)",
  10: "Mist (IMD weather code 10)",
  11: "Patches of shallow fog (IMD weather code 11)",
  12: "Shallow fog (IMD weather code 12)",
  28: "Fog (IMD weather code 28)",
};
function pickNum(row: any, keys: string[]): number | null {
  for (const k of keys) {
    const v = row?.[k];
    if (typeof v === "number" && Number.isFinite(v)) return v;
    if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  }
  return null;
}
function pickStr(row: any, keys: string[]): string | null {
  for (const k of keys) { const v = row?.[k]; if (typeof v === "string" && v.trim()) return v.trim(); if (typeof v === "number") return String(v); }
  return null;
}
export function parseImdCurrentWx(airport: Airport, json: any, stationId: string, fetchedAt = new Date().toISOString()): WeatherReport {
  const rows: any[] = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : Array.isArray(json?.result) ? json.result : [json];
  const row = rows.find((r) => pickStr(r, ["Station Id", "StationId", "station_id", "stationId", "id"]) === stationId) ?? rows[0];
  if (!row || typeof row !== "object") throw new Error("IMD response had no station row");
  const temperatureC = pickNum(row, ["Temperature", "temperature", "temp", "Temp", "temperature_c"]);
  const humidityPct = pickNum(row, ["Humidity", "humidity", "relative_humidity", "RH"]);
  // Wind unit is not verified for current_wx; only an explicit km/h field is
  // trusted. Guessing knots vs km/h would fabricate a number.
  const windKmh = pickNum(row, ["wind_speed_kmh", "WindSpeedKmh", "windSpeedKmh"]);
  const code = pickNum(row, ["Weather Code", "weather_code", "weatherCode", "wx_code"]);
  const visM = pickNum(row, ["visibility_m", "Visibility_m", "visibilityM"]);
  if (temperatureC == null && humidityPct == null && code == null && visM == null) {
    throw new Error("IMD response had no recognisable fields (field mapping unverified — see docs/WEATHER.md)");
  }
  const dateStr = pickStr(row, ["Date of Observation", "date_of_observation", "observation_date", "Date", "date"]);
  const timeStr = pickStr(row, ["Time of Observation", "time_of_observation", "observation_time", "Time", "time"]);
  let observedAt: string | null = null;
  if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const t = timeStr && /^\d{1,2}:\d{2}/.test(timeStr) ? timeStr.slice(0, 5).padStart(5, "0") : "00:00";
    const parsed = Date.parse(`${dateStr}T${t}:00Z`); // IMD documents observation time in UTC
    if (Number.isFinite(parsed)) observedAt = new Date(parsed).toISOString();
  }
  const f = freshnessLabel(observedAt, Date.parse(fetchedAt));
  const codeText = code == null ? null : IMD_WEATHER_CODES[code] ?? `IMD present-weather code ${code}`;
  const risk = fogRisk(visM);
  return {
    airport, kind: "observed",
    source: `IMD current weather (api.imd.gov.in, station ${stationId}${visM == null ? "; visibility not reported by this product" : ""})`,
    observedAt, fetchedAt, ...f, visibilityM: visM, temperatureC, dewpointC: null, humidityPct, windKmh,
    condition: `${codeText ?? "IMD current weather reported"}${visM == null ? " — visibility not reported, so the FogRescue fog-risk indicator is unknown" : ""}`,
    fogRisk: risk, fogRiskLabel: fogRiskLabel(risk),
    indicatorLabel: FOG_RISK_INDICATOR_LABEL, methodology: FOG_RISK_METHODOLOGY,
    rawMetar: null, disclaimer: WEATHER_DISCLAIMER, servedFromCache: false, refreshNote: null,
  };
}
export class ImdProvider implements WeatherProvider {
  name = "imd-current-wx";
  constructor(private config: ImdConfig, private fetchFn: FetchFn = fetch, private timeoutMs = WEATHER_FETCH_TIMEOUT_MS) {}
  async getWeather(airport: Airport): Promise<WeatherReport> {
    const stationId = this.config.stationIds[airport.iata];
    if (!stationId) throw new Error(`IMD station not mapped for ${airport.iata} (FOGRESCUE_IMD_STATION_IDS)`);
    const json = await fetchJson(`${this.config.baseUrl}/current_wx?id=${encodeURIComponent(stationId)}`, this.fetchFn, { [this.config.apiKeyHeader]: this.config.apiKey }, this.timeoutMs);
    return parseImdCurrentWx(airport, json, stationId);
  }
}

/** Default provider chain: METAR (airport-observed visibility) first, IMD
 * only when fully configured via env, Open-Meteo forecast last. */
export function defaultWeatherProviders(env: NodeJS.ProcessEnv = process.env, fetchFn: FetchFn = fetch): WeatherProvider[] {
  const imd = imdConfigFromEnv(env);
  return [new MetarProvider(fetchFn), ...(imd.config ? [new ImdProvider(imd.config, fetchFn)] : []), new OpenMeteoProvider(fetchFn)];
}
export function weatherProviderStatus(env: NodeJS.ProcessEnv = process.env): { active: string[]; imdConfigured: boolean; imdNote: string } {
  const imd = imdConfigFromEnv(env);
  return { active: defaultWeatherProviders(env).map((p) => p.name), imdConfigured: imd.configured, imdNote: imd.note };
}

// 10-minute cache: respect free providers, avoid hammering on fog mornings.
// Round 1 refresh semantics:
// - Normal reads serve the cache for WEATHER_CACHE_MS (matches the UI's
//   10-minute auto-refresh, which pauses while the tab is hidden/offline).
// - Manual refresh (forceRefresh) bypasses the cache, but at most once per
//   minute per airport; sooner requests get the cached report + a note.
// - A failed refresh RETAINS the last successful report (servedFromCache +
//   refreshNote, freshness recomputed) instead of blanking the page. Only a
//   cold cache with every provider down throws — nothing is guessed.
// - Concurrent requests for the same airport+provider chain share one
//   in-flight fetch (no stampede on a fog morning).
const cache = new Map<string, { at: number; report: WeatherReport }>();
const inflight = new Map<string, Promise<WeatherReport>>();
function cachedCopy(hit: { at: number; report: WeatherReport }, now: number, note: string | null): WeatherReport {
  const f = freshnessLabel(hit.report.observedAt, now);
  return { ...hit.report, ...f, servedFromCache: true, refreshNote: note };
}
export async function getAirportWeather(
  code: string,
  providers?: WeatherProvider[],
  now = Date.now(),
  opts: { forceRefresh?: boolean } = {},
): Promise<WeatherReport> {
  const airport = findAirport(code);
  if (!airport) throw new Error(`Unknown airport code "${code}". Use a supported Indian airport code like DEL, BOM, BLR, HYD.`);
  const chain = providers ?? defaultWeatherProviders();
  const key = `${airport.iata}|${chain.map((p) => p.name).join(",")}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < WEATHER_CACHE_MS) {
    if (!opts.forceRefresh) return cachedCopy(hit, now, null);
    if (now - hit.at < WEATHER_MANUAL_REFRESH_MIN_MS) {
      return cachedCopy(hit, now, `Manual refresh is limited to once a minute per airport to protect the free providers; showing data fetched ${hit.report.fetchedAt}.`);
    }
  }
  const pending = inflight.get(key);
  if (pending) return pending;
  const attempt = (async (): Promise<WeatherReport> => {
    let lastErr: unknown = null;
    for (const p of chain) {
      try {
        const report = await p.getWeather(airport);
        const fresh = { ...report, servedFromCache: false, refreshNote: null };
        cache.set(key, { at: now, report: fresh });
        return fresh;
      } catch (e) { lastErr = e; }
    }
    if (hit) {
      return cachedCopy(hit, now, `Refresh failed (${lastErr instanceof Error ? lastErr.message : "provider error"}); showing the last successful data fetched ${hit.report.fetchedAt}.`);
    }
    throw new Error(`Weather is temporarily unavailable for ${airport.city} (${airport.iata}). No conditions are shown rather than guessing. (${lastErr instanceof Error ? lastErr.message : "provider error"})`);
  })();
  inflight.set(key, attempt);
  try { return await attempt; } finally { inflight.delete(key); }
}
export function clearWeatherCache() { cache.clear(); inflight.clear(); }

// ---- Flight tracking: provider abstraction, fail-closed -------------------
export type FlightStatus = {
  configured: boolean; provider: string | null; status: string;
  flightNumber: string; date: string;
  origin: string | null; destination: string | null;
  scheduledDeparture: string | null; estimatedDeparture: string | null; actualDeparture: string | null;
  scheduledArrival: string | null; estimatedArrival: string | null; actualArrival: string | null;
  cancelled: boolean | null; delayMinutes: number | null;
  fetchedAt: string; message: string;
  servedFromCache?: boolean; stale?: boolean;
};
export function flightProviderConfig(env: NodeJS.ProcessEnv = process.env): { provider: string; apiKey: string } | null {
  const provider = env.FOGRESCUE_FLIGHT_PROVIDER?.trim().toLowerCase();
  const apiKey = env.FOGRESCUE_FLIGHT_API_KEY?.trim();
  if (!provider || !apiKey) return null; // all-or-none, fail closed
  if (provider !== "flightaware") return null;
  return { provider, apiKey };
}
export interface FlightProvider { name: string; getFlight(flightNumber: string, date: string): Promise<FlightStatus>; }
export class FlightAwareProvider implements FlightProvider {
  name = "flightaware";
  constructor(private apiKey: string, private fetchFn: FetchFn = fetch) {}
  async getFlight(flightNumber: string, date: string): Promise<FlightStatus> {
    const ident = flightNumber.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    const start = `${date}T00:00:00Z`, end = `${date}T23:59:59Z`;
    const json = await fetchJson(`https://aeroapi.flightaware.com/aeroapi/flights/${encodeURIComponent(ident)}?start=${start}&end=${end}`, this.fetchFn, { "x-apikey": this.apiKey });
    const f = Array.isArray(json?.flights) ? json.flights[0] : null;
    const base: FlightStatus = {
      configured: true, provider: this.name, status: "not_found", flightNumber, date,
      origin: null, destination: null, scheduledDeparture: null, estimatedDeparture: null, actualDeparture: null,
      scheduledArrival: null, estimatedArrival: null, actualArrival: null, cancelled: null, delayMinutes: null,
      fetchedAt: new Date().toISOString(), message: "Provider returned no flight for that number/date. Nothing is guessed.",
    };
    if (!f) return base;
    const delay = typeof f.departure_delay === "number" ? Math.round(f.departure_delay / 60) : null;
    return {
      ...base, status: f.cancelled ? "cancelled" : delay != null && delay >= 30 ? "delayed" : f.actual_out ? "departed" : f.estimated_out ? "scheduled" : "unknown",
      origin: f.origin?.code_iata ?? f.origin?.code ?? null, destination: f.destination?.code_iata ?? f.destination?.code ?? null,
      scheduledDeparture: f.scheduled_out ?? null, estimatedDeparture: f.estimated_out ?? null, actualDeparture: f.actual_out ?? null,
      scheduledArrival: f.scheduled_in ?? null, estimatedArrival: f.estimated_in ?? null, actualArrival: f.actual_in ?? null,
      cancelled: typeof f.cancelled === "boolean" ? f.cancelled : null, delayMinutes: delay,
      message: "Live provider data (FlightAware AeroAPI). Times are provider estimates unless marked actual.",
    };
  }
}
export async function getFlightStatus(flightNumber: string, date: string, env: NodeJS.ProcessEnv = process.env, fetchFn: FetchFn = fetch): Promise<FlightStatus> {
  const cfg = flightProviderConfig(env);
  if (!cfg) return {
    configured: false, provider: null, status: "unavailable", flightNumber, date,
    origin: null, destination: null, scheduledDeparture: null, estimatedDeparture: null, actualDeparture: null,
    scheduledArrival: null, estimatedArrival: null, actualArrival: null, cancelled: null, delayMinutes: null,
    fetchedAt: new Date().toISOString(),
    message: "Live flight tracking is not switched on yet (needs a flight-data provider key: FOGRESCUE_FLIGHT_PROVIDER + FOGRESCUE_FLIGHT_API_KEY). FogRescue will not invent a status — check the airline app, or paste the airline message to check your rights.",
  };
  return new FlightAwareProvider(cfg.apiKey, fetchFn).getFlight(flightNumber, date);
}

// Cached/deduped flight status: every family viewer polling must not create
// a provider request. 5-min TTL, in-flight dedupe; on provider failure a
// stale cached answer is returned LABELLED stale, never as fresh; with no
// cache the result is honest not-confirmed (status "unavailable").
export const FLIGHT_CACHE_TTL_MS = 5 * 60_000;
const flightCache = new Map<string, { at: number; status: FlightStatus }>();
const flightInflight = new Map<string, Promise<FlightStatus>>();
export function clearFlightCache() { flightCache.clear(); flightInflight.clear(); }
export async function getFlightStatusCached(
  flightNumber: string, date: string,
  opts: { env?: NodeJS.ProcessEnv; fetchFn?: FetchFn; now?: number; provider?: FlightProvider | null } = {},
): Promise<FlightStatus> {
  const now = opts.now ?? Date.now();
  const key = `${flightNumber.replace(/[^A-Za-z0-9]/g, "").toUpperCase()}|${date}`;
  const hit = flightCache.get(key);
  if (hit && now - hit.at < FLIGHT_CACHE_TTL_MS) return { ...hit.status, servedFromCache: true, stale: false };
  const pending = flightInflight.get(key);
  if (pending) return pending;
  const attempt = (async (): Promise<FlightStatus> => {
    try {
      const fresh = opts.provider !== undefined
        ? opts.provider === null
          ? { configured: false, provider: null, status: "unavailable", flightNumber, date, origin: null, destination: null, scheduledDeparture: null, estimatedDeparture: null, actualDeparture: null, scheduledArrival: null, estimatedArrival: null, actualArrival: null, cancelled: null, delayMinutes: null, fetchedAt: new Date(now).toISOString(), message: "Live flight tracking is not switched on yet. FogRescue will not invent a status." } as FlightStatus
          : await opts.provider.getFlight(flightNumber, date)
        : await getFlightStatus(flightNumber, date, opts.env, opts.fetchFn);
      const out = { ...fresh, servedFromCache: false, stale: false };
      if (out.configured) flightCache.set(key, { at: now, status: out });
      return out;
    } catch (e) {
      if (hit) return { ...hit.status, servedFromCache: true, stale: true, message: `Provider refresh failed; showing last provider data fetched ${hit.status.fetchedAt} (stale, may have changed).` };
      return { configured: true, provider: opts.provider?.name ?? flightProviderConfig(opts.env)?.provider ?? null, status: "unavailable", flightNumber, date, origin: null, destination: null, scheduledDeparture: null, estimatedDeparture: null, actualDeparture: null, scheduledArrival: null, estimatedArrival: null, actualArrival: null, cancelled: null, delayMinutes: null, fetchedAt: new Date(now).toISOString(), servedFromCache: false, stale: false, message: `Flight provider could not confirm this flight right now (${e instanceof Error ? e.message : "provider error"}). Status not confirmed — nothing is guessed.` };
    }
  })();
  flightInflight.set(key, attempt);
  try { return await attempt; } finally { flightInflight.delete(key); }
}

// ---- All-airport weather-risk batch (Fog watch map/list) -------------------
// "Disruption" here means WEATHER RISK ONLY. There is no delay/cancellation
// feed behind this batch, so no entry claims a flight is delayed or
// cancelled; the label says so on every response. Partial provider failures
// stay visible as unavailable entries (sorted last) instead of being dropped
// or filled with guessed conditions. The 10-minute per-airport cache in
// getAirportWeather is shared with the single-airport view.
export const DISRUPTION_LABEL =
  "Weather risk only — this is not delay or cancellation data. FogRescue has no live disruption feed for these airports, so nothing here says a flight is delayed or cancelled.";
export type AirportWeatherEntry = {
  airport: Airport;
  status: "ok" | "unavailable";
  kind: "observed" | "forecast" | null;
  source: string | null;
  observedAt: string | null;
  fetchedAt: string;
  freshness: Freshness;
  ageMinutes: number | null;
  visibilityM: number | null;
  temperatureC: number | null;
  windKmh: number | null;
  condition: string;
  fogRisk: FogRisk;
  fogRiskLabel: string;
  servedFromCache: boolean;
  refreshNote: string | null;
  error: string | null;
};
export type AirportWeatherBatch = {
  /** When this batch response was assembled. NOT a data-freshness time:
   * it advances on every request, including cached/retained-stale ones. */
  generatedAt: string;
  /** Newest fetchedAt among status:"ok" reports — the last time a provider
   * actually returned data. Null when every airport is unavailable.
   * Unavailable entries carry fetchedAt=now and must never count here. */
  lastSuccessfulFetchAt: string | null;
  /** Oldest fetchedAt among ok reports, so retained-stale airports are
   * visible instead of hidden behind the newest fetch. */
  oldestSuccessfulFetchAt: string | null;
  label: string;
  indicatorLabel: string;
  methodology: string;
  providers: { active: string[]; imdConfigured: boolean; imdNote: string };
  disclaimer: string;
  summary: Record<FogRisk, number>;
  failures: number;
  entries: AirportWeatherEntry[];
};
const RISK_ORDER: Record<FogRisk, number> = { severe: 0, high: 1, moderate: 2, low: 3, unknown: 4 };
export function sortWeatherEntries(entries: AirportWeatherEntry[]): AirportWeatherEntry[] {
  return [...entries].sort((a, b) =>
    RISK_ORDER[a.fogRisk] - RISK_ORDER[b.fogRisk] ||
    (a.visibilityM ?? Number.MAX_SAFE_INTEGER) - (b.visibilityM ?? Number.MAX_SAFE_INTEGER) ||
    a.airport.city.localeCompare(b.airport.city));
}
export type WeatherRiskFilter = FogRisk | "all";
export function filterWeatherEntries(entries: AirportWeatherEntry[], filter: WeatherRiskFilter): AirportWeatherEntry[] {
  return filter === "all" ? [...entries] : entries.filter((e) => e.fogRisk === filter);
}
export async function getAllAirportWeather(
  providers?: WeatherProvider[],
  now = Date.now(),
  opts: { forceRefresh?: boolean } = {},
): Promise<AirportWeatherBatch> {
  const chain = providers ?? defaultWeatherProviders();
  const settled = await Promise.allSettled(AIRPORTS.map((a) => getAirportWeather(a.iata, chain, now, opts)));
  const entries: AirportWeatherEntry[] = settled.map((result, i) => {
    const airport = AIRPORTS[i]!;
    if (result.status === "fulfilled") {
      const r = result.value;
      return {
        airport: r.airport, status: "ok", kind: r.kind, source: r.source,
        observedAt: r.observedAt, fetchedAt: r.fetchedAt, freshness: r.freshness,
        ageMinutes: r.ageMinutes, visibilityM: r.visibilityM,
        temperatureC: r.temperatureC, windKmh: r.windKmh, condition: r.condition,
        fogRisk: r.fogRisk, fogRiskLabel: r.fogRiskLabel,
        servedFromCache: r.servedFromCache, refreshNote: r.refreshNote, error: null,
      };
    }
    return {
      airport, status: "unavailable", kind: null, source: null, observedAt: null,
      fetchedAt: new Date(now).toISOString(), freshness: "unknown", ageMinutes: null,
      visibilityM: null, temperatureC: null, windKmh: null,
      condition: "Weather unavailable right now — no conditions are shown rather than guessing.",
      fogRisk: "unknown", fogRiskLabel: fogRiskLabel("unknown"),
      servedFromCache: false, refreshNote: null,
      error: `Weather is temporarily unavailable for ${airport.city} (${airport.iata}).`,
    };
  });
  const summary: Record<FogRisk, number> = { severe: 0, high: 0, moderate: 0, low: 0, unknown: 0 };
  for (const e of entries) summary[e.fogRisk]++;
  const imdActive = chain.some((p) => p.name === "imd-current-wx");
  const okFetched = entries.filter((e) => e.status === "ok")
    .map((e) => Date.parse(e.fetchedAt)).filter((t) => Number.isFinite(t));
  return {
    // Assembly finishes after the fetches it contains, so never stamp it
    // earlier than the newest ok fetch (now is the request start).
    generatedAt: new Date(Math.max(now, ...okFetched)).toISOString(),
    lastSuccessfulFetchAt: okFetched.length ? new Date(Math.max(...okFetched)).toISOString() : null,
    oldestSuccessfulFetchAt: okFetched.length ? new Date(Math.min(...okFetched)).toISOString() : null,
    label: DISRUPTION_LABEL,
    indicatorLabel: FOG_RISK_INDICATOR_LABEL,
    methodology: FOG_RISK_METHODOLOGY,
    providers: providers
      ? { active: chain.map((p) => p.name), imdConfigured: imdActive, imdNote: imdActive ? "IMD provider active in this chain." : "IMD not in this provider chain; using METAR/Open-Meteo." }
      : weatherProviderStatus(),
    disclaimer: WEATHER_DISCLAIMER,
    summary,
    failures: entries.filter((e) => e.status === "unavailable").length,
    entries: sortWeatherEntries(entries),
  };
}
