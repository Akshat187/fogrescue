// Airport weather/fog intelligence + flight-tracking provider abstraction.
// Weather is CONTEXT only: observed/forecast conditions at an airport never
// prove why a particular flight was delayed or cancelled, and never decide
// DGCA entitlement (rules.ts does that from confirmed facts).
// Free, no-key sources: AviationWeather METAR (observed) + Open-Meteo
// (forecast/current model). Flight tracking needs a paid provider key and
// fails closed without one — no fabricated status, ever.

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
  rawMetar: string | null;
  disclaimer: string;
};
export const WEATHER_DISCLAIMER =
  "Weather is context only. Conditions at an airport do not prove why your flight was delayed or cancelled, and do not decide your DGCA rights — the airline must state and prove the cause.";

type FetchFn = typeof fetch;
async function fetchJson(url: string, fetchFn: FetchFn, headers?: Record<string, string>): Promise<any> {
  const res = await fetchFn(url, { headers: { accept: "application/json", ...headers }, signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`provider HTTP ${res.status}`);
  return res.json();
}
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

export function parseMetar(airport: Airport, row: any, fetchedAt = new Date().toISOString()): WeatherReport {
  // AviationWeather visib is statute miles (number or "10+"); convert to m.
  let visM: number | null = null;
  if (typeof row?.visib === "number") visM = Math.round(row.visib * 1609.34);
  else if (typeof row?.visib === "string") { const n = parseFloat(row.visib); if (Number.isFinite(n)) visM = Math.round(n * 1609.34); }
  const observedAt = typeof row?.reportTime === "string" ? row.reportTime : typeof row?.obsTime === "number" ? new Date(row.obsTime * 1000).toISOString() : null;
  const f = freshnessLabel(observedAt, Date.parse(fetchedAt));
  const raw = typeof row?.rawOb === "string" ? row.rawOb : null;
  const foggy = raw ? /\b(FG|BR|HZ)\b/.test(raw) : false;
  return {
    airport, kind: "observed", source: "AviationWeather METAR (observed at airport)",
    observedAt, fetchedAt, ...f, visibilityM: visM,
    temperatureC: num(row?.temp), dewpointC: num(row?.dewp), humidityPct: null,
    windKmh: num(row?.wspd) == null ? null : Math.round(num(row.wspd)! * 1.852),
    condition: foggy ? "Fog / mist / haze reported in METAR" : visM != null && visM < 3000 ? "Reduced visibility reported" : "No fog reported in latest METAR",
    fogRisk: fogRisk(visM), rawMetar: raw, disclaimer: WEATHER_DISCLAIMER,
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
    fogRisk: fogRisk(visM), rawMetar: null, disclaimer: WEATHER_DISCLAIMER,
  };
}

export interface WeatherProvider { name: string; getWeather(airport: Airport): Promise<WeatherReport>; }
export class MetarProvider implements WeatherProvider {
  name = "aviationweather-metar";
  constructor(private fetchFn: FetchFn = fetch) {}
  async getWeather(airport: Airport): Promise<WeatherReport> {
    const json = await fetchJson(`https://aviationweather.gov/api/data/metar?ids=${airport.icao}&format=json&hours=3`, this.fetchFn);
    const row = Array.isArray(json) ? json[0] : null;
    if (!row) throw new Error("no METAR available");
    return parseMetar(airport, row);
  }
}
export class OpenMeteoProvider implements WeatherProvider {
  name = "open-meteo";
  constructor(private fetchFn: FetchFn = fetch) {}
  async getWeather(airport: Airport): Promise<WeatherReport> {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${airport.lat}&longitude=${airport.lon}&current=temperature_2m,relative_humidity_2m,wind_speed_10m&hourly=visibility&forecast_days=1&timezone=UTC`;
    return parseOpenMeteo(airport, await fetchJson(url, this.fetchFn));
  }
}

// 10-minute cache: respect free providers, avoid hammering on fog mornings.
const cache = new Map<string, { at: number; report: WeatherReport }>();
export async function getAirportWeather(code: string, providers: WeatherProvider[] = [new MetarProvider(), new OpenMeteoProvider()], now = Date.now()): Promise<WeatherReport> {
  const airport = findAirport(code);
  if (!airport) throw new Error(`Unknown airport code "${code}". Use a supported Indian airport code like DEL, BOM, BLR, HYD.`);
  const hit = cache.get(airport.iata);
  if (hit && now - hit.at < 600_000) return hit.report;
  let lastErr: unknown = null;
  for (const p of providers) {
    try { const report = await p.getWeather(airport); cache.set(airport.iata, { at: now, report }); return report; }
    catch (e) { lastErr = e; }
  }
  throw new Error(`Weather is temporarily unavailable for ${airport.city} (${airport.iata}). No conditions are shown rather than guessing. (${lastErr instanceof Error ? lastErr.message : "provider error"})`);
}
export function clearWeatherCache() { cache.clear(); }

// ---- Flight tracking: provider abstraction, fail-closed -------------------
export type FlightStatus = {
  configured: boolean; provider: string | null; status: string;
  flightNumber: string; date: string;
  origin: string | null; destination: string | null;
  scheduledDeparture: string | null; estimatedDeparture: string | null; actualDeparture: string | null;
  scheduledArrival: string | null; estimatedArrival: string | null; actualArrival: string | null;
  cancelled: boolean | null; delayMinutes: number | null;
  fetchedAt: string; message: string;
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
      ...base, status: f.cancelled ? "cancelled" : f.actual_out ? "departed" : f.estimated_out ? "scheduled" : "unknown",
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
  error: string | null;
};
export type AirportWeatherBatch = {
  generatedAt: string;
  label: string;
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
export async function getAllAirportWeather(
  providers: WeatherProvider[] = [new MetarProvider(), new OpenMeteoProvider()],
  now = Date.now(),
): Promise<AirportWeatherBatch> {
  const settled = await Promise.allSettled(AIRPORTS.map((a) => getAirportWeather(a.iata, providers, now)));
  const entries: AirportWeatherEntry[] = settled.map((result, i) => {
    const airport = AIRPORTS[i]!;
    if (result.status === "fulfilled") {
      const r = result.value;
      return {
        airport: r.airport, status: "ok", kind: r.kind, source: r.source,
        observedAt: r.observedAt, fetchedAt: r.fetchedAt, freshness: r.freshness,
        ageMinutes: r.ageMinutes, visibilityM: r.visibilityM,
        temperatureC: r.temperatureC, windKmh: r.windKmh, condition: r.condition,
        fogRisk: r.fogRisk, error: null,
      };
    }
    return {
      airport, status: "unavailable", kind: null, source: null, observedAt: null,
      fetchedAt: new Date(now).toISOString(), freshness: "unknown", ageMinutes: null,
      visibilityM: null, temperatureC: null, windKmh: null,
      condition: "Weather unavailable right now — no conditions are shown rather than guessing.",
      fogRisk: "unknown",
      error: `Weather is temporarily unavailable for ${airport.city} (${airport.iata}).`,
    };
  });
  const summary: Record<FogRisk, number> = { severe: 0, high: 0, moderate: 0, low: 0, unknown: 0 };
  for (const e of entries) summary[e.fogRisk]++;
  return {
    generatedAt: new Date(now).toISOString(),
    label: DISRUPTION_LABEL,
    disclaimer: WEATHER_DISCLAIMER,
    summary,
    failures: entries.filter((e) => e.status === "unavailable").length,
    entries: sortWeatherEntries(entries),
  };
}
