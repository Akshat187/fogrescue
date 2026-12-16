// Weather Round 1: refresh/cache/stale/timeout/filter, IMD fail-closed
// provider, fog-risk indicator labelling, schematic map helpers, and IST
// date handling around midnight (client + server must agree).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  clearWeatherCache, defaultWeatherProviders, filterWeatherEntries, findAirport,
  fogRiskLabel, FOG_RISK_INDICATOR_LABEL, FOG_RISK_METHODOLOGY, getAirportWeather,
  getAllAirportWeather, imdConfigFromEnv, ImdProvider, MetarProvider,
  parseImdCurrentWx, parseMetar, weatherProviderStatus, WEATHER_CACHE_MS,
  type WeatherProvider,
} from "../server/src/intelligence.ts";
import { istDateKey as serverIstDateKey } from "../server/src/deadlines.ts";
import { contactsStale } from "../server/src/nodal.ts";
import { formatIstTime, istDateKey, istToday } from "../client/src/ist.ts";
import {
  filterWeatherEntries as clientFilter, indiaOutlinePath, INDIA_OUTLINE_LONLAT,
  projectIndia, RISK_LEGEND, weatherRefetchInterval, WEATHER_REFRESH_MS,
} from "../client/src/weather.ts";

const T0 = Date.parse("2026-12-13T04:00:00Z");
function stub(name: string, visib: number, calls = { n: 0 }): WeatherProvider {
  return {
    name,
    async getWeather(airport) {
      calls.n++;
      return parseMetar(airport, { visib, temp: 8, dewp: 8, wspd: 2, reportTime: new Date(T0).toISOString(), rawOb: `${airport.icao} FG` }, new Date(T0).toISOString());
    },
  };
}
const down = (name: string, calls = { n: 0 }): WeatherProvider => ({
  name,
  async getWeather() { calls.n++; throw new Error("provider down"); },
});

test("indicator labelling: FogRescue indicator, never official", () => {
  assert.equal(fogRiskLabel("severe"), "FogRescue fog-risk indicator: severe");
  assert.match(FOG_RISK_INDICATOR_LABEL, /not an official IMD, DGCA or airport warning/);
  assert.match(FOG_RISK_METHODOLOGY, /below 550 m/);
  assert.match(FOG_RISK_METHODOLOGY, /never proves/);
  const r = parseMetar(findAirport("DEL")!, { visib: 0.2, reportTime: "2026-12-13T03:30:00Z", rawOb: "VIDP FG" }, "2026-12-13T04:00:00Z");
  assert.equal(r.fogRiskLabel, "FogRescue fog-risk indicator: severe");
  assert.equal(r.indicatorLabel, FOG_RISK_INDICATOR_LABEL);
});

test("cache: 10-minute hit, expiry refetch, provider-scoped keys", async () => {
  clearWeatherCache();
  const calls = { n: 0 };
  const chain = [stub("a", 6, calls)];
  const first = await getAirportWeather("DEL", chain, T0);
  assert.equal(first.servedFromCache, false);
  const hit = await getAirportWeather("DEL", chain, T0 + WEATHER_CACHE_MS - 1);
  assert.equal(hit.servedFromCache, true);
  assert.equal(calls.n, 1, "no provider call inside cache window");
  await getAirportWeather("DEL", chain, T0 + WEATHER_CACHE_MS + 1);
  assert.equal(calls.n, 2, "refetch after cache expiry");
  // A different provider chain must not be served another chain's cache.
  const other = { n: 0 };
  await getAirportWeather("DEL", [stub("b", 6, other)], T0 + 1000);
  assert.equal(other.n, 1);
});

test("manual refresh: force bypasses cache but throttled to 1/min/airport", async () => {
  clearWeatherCache();
  const calls = { n: 0 };
  const chain = [stub("a", 6, calls)];
  await getAirportWeather("DEL", chain, T0);
  const tooSoon = await getAirportWeather("DEL", chain, T0 + 30_000, { forceRefresh: true });
  assert.equal(calls.n, 1, "force within a minute does not hit providers");
  assert.equal(tooSoon.servedFromCache, true);
  assert.match(tooSoon.refreshNote ?? "", /once a minute/);
  const forced = await getAirportWeather("DEL", chain, T0 + 61_000, { forceRefresh: true });
  assert.equal(calls.n, 2, "force after a minute refetches");
  assert.equal(forced.servedFromCache, false);
  assert.equal(forced.refreshNote, null);
});

test("stale retention: failed refresh keeps last successful data, labelled", async () => {
  clearWeatherCache();
  let fail = false;
  const flaky: WeatherProvider = {
    name: "flaky",
    async getWeather(airport) {
      if (fail) throw new Error("provider down");
      return parseMetar(airport, { visib: 0.2, reportTime: new Date(T0).toISOString(), rawOb: "VIDP FG" }, new Date(T0).toISOString());
    },
  };
  const good = await getAirportWeather("DEL", [flaky], T0);
  assert.equal(good.fogRisk, "severe");
  fail = true;
  const retained = await getAirportWeather("DEL", [flaky], T0 + WEATHER_CACHE_MS + 60_000);
  assert.equal(retained.fogRisk, "severe", "last successful data retained, not blanked");
  assert.equal(retained.servedFromCache, true);
  assert.match(retained.refreshNote ?? "", /Refresh failed.*last successful data/);
  assert.equal(retained.fetchedAt, good.fetchedAt);
  // Cold cache + all providers down still throws honestly.
  clearWeatherCache();
  await assert.rejects(() => getAirportWeather("DEL", [down("x")], T0), /temporarily unavailable/);
});

test("concurrent requests share one in-flight fetch", async () => {
  clearWeatherCache();
  const calls = { n: 0 };
  const slow: WeatherProvider = {
    name: "slow",
    async getWeather(airport) {
      calls.n++;
      await new Promise((r) => setTimeout(r, 30));
      return parseMetar(airport, { visib: 6, reportTime: new Date(T0).toISOString() }, new Date(T0).toISOString());
    },
  };
  const [a, b] = await Promise.all([getAirportWeather("BOM", [slow], T0), getAirportWeather("BOM", [slow], T0)]);
  assert.equal(calls.n, 1);
  assert.equal(a.airport.iata, b.airport.iata);
});

test("provider timeout: hanging fetch aborts and falls through", async () => {
  clearWeatherCache();
  const hangingFetch = (_url: string, opts: any) => new Promise((_resolve, reject) => {
    opts.signal.addEventListener("abort", () => reject(new Error("aborted")));
  });
  const metar = new MetarProvider(hangingFetch as any, 25);
  const calls = { n: 0 };
  const r = await getAirportWeather("DEL", [metar, stub("fallback", 6, calls)], T0);
  assert.equal(r.airport.iata, "DEL");
  assert.equal(calls.n, 1, "fallback used after METAR timeout");
  await assert.rejects(() => metar.getWeather(findAirport("DEL")!), /aborted/);
});

test("batch: indicator/methodology/providers, stale entries, filter", async () => {
  clearWeatherCache();
  let fail = false;
  const flaky: WeatherProvider = {
    name: "flaky",
    async getWeather(airport) {
      if (fail) throw new Error("down");
      const visib = airport.iata === "DEL" ? 0.2 : airport.iata === "LKO" ? 0.5 : 6;
      return parseMetar(airport, { visib, reportTime: new Date(T0).toISOString() }, new Date(T0).toISOString());
    },
  };
  const batch = await getAllAirportWeather([flaky], T0);
  assert.equal(batch.indicatorLabel, FOG_RISK_INDICATOR_LABEL);
  assert.match(batch.methodology, /not an official/);
  assert.deepEqual(batch.providers.active, ["flaky"]);
  assert.equal(batch.providers.imdConfigured, false);
  assert.equal(batch.entries[0]!.airport.iata, "DEL");
  assert.equal(batch.entries[0]!.fogRiskLabel, "FogRescue fog-risk indicator: severe");
  assert.equal(filterWeatherEntries(batch.entries, "severe").length, batch.summary.severe);
  assert.equal(filterWeatherEntries(batch.entries, "all").length, batch.entries.length);
  assert.equal(clientFilter(batch.entries, "high").length, batch.summary.high);
  assert.equal(clientFilter(batch.entries, "unknown").length, 0);
  // Refresh failure after expiry: batch retains every airport, labelled.
  fail = true;
  const stale = await getAllAirportWeather([flaky], T0 + WEATHER_CACHE_MS + 1000);
  assert.equal(stale.failures, 0, "retained data is not counted unavailable");
  assert.ok(stale.entries.every((e) => e.servedFromCache && /Refresh failed/.test(e.refreshNote ?? "")));
});

test("IMD config: absent/partial/invalid fail closed, complete enables", () => {
  assert.equal(imdConfigFromEnv({}).configured, false);
  assert.match(imdConfigFromEnv({}).note, /not configured/);
  assert.equal(imdConfigFromEnv({ FOGRESCUE_IMD_API_KEY: "k" }).configured, false);
  assert.match(imdConfigFromEnv({ FOGRESCUE_IMD_API_KEY: "k" }).note, /not configured/);
  assert.equal(imdConfigFromEnv({ FOGRESCUE_IMD_API_KEY: "k", FOGRESCUE_IMD_STATION_IDS: "not-json" }).configured, false);
  assert.equal(imdConfigFromEnv({ FOGRESCUE_IMD_API_KEY: "k", FOGRESCUE_IMD_STATION_IDS: "{}" }).configured, false);
  assert.equal(imdConfigFromEnv({ FOGRESCUE_IMD_API_KEY: "k", FOGRESCUE_IMD_STATION_IDS: '{"DEL":"42182"}', FOGRESCUE_IMD_BASE_URL: "http://x" }).configured, false);
  const ok = imdConfigFromEnv({ FOGRESCUE_IMD_API_KEY: "k", FOGRESCUE_IMD_STATION_IDS: '{"del":42182}' });
  assert.equal(ok.configured, true);
  assert.equal(ok.config!.stationIds.DEL, "42182");
  // Default chain: METAR -> (IMD only when configured) -> Open-Meteo.
  assert.deepEqual(defaultWeatherProviders({}).map((p) => p.name), ["aviationweather-metar", "open-meteo"]);
  assert.deepEqual(
    defaultWeatherProviders({ FOGRESCUE_IMD_API_KEY: "k", FOGRESCUE_IMD_STATION_IDS: '{"DEL":"42182"}' }).map((p) => p.name),
    ["aviationweather-metar", "imd-current-wx", "open-meteo"],
  );
  assert.equal(weatherProviderStatus({}).imdConfigured, false);
});

test("IMD parser: fog code honest unknown indicator, unrecognisable throws", async () => {
  const del = findAirport("DEL")!;
  const r = parseImdCurrentWx(del, [{ "Station Id": "42182", Temperature: "9", Humidity: 98, "Weather Code": 28, "Date of Observation": "2026-12-13", "Time of Observation": "03:30" }], "42182", "2026-12-13T04:00:00Z");
  assert.equal(r.temperatureC, 9);
  assert.equal(r.humidityPct, 98);
  assert.equal(r.visibilityM, null, "current_wx reports no visibility — never invented");
  assert.equal(r.fogRisk, "unknown");
  assert.match(r.condition, /Fog \(IMD weather code 28\)/);
  assert.equal(r.observedAt, "2026-12-13T03:30:00.000Z");
  assert.match(r.source, /IMD current weather/);
  assert.throws(() => parseImdCurrentWx(del, [{ something: "else" }], "42182"), /no recognisable fields/);
  // Provider sends key header + station id; unmapped airport fails closed.
  let seen: any = null;
  const fetchFn = async (url: string, opts: any) => {
    seen = { url, headers: opts.headers };
    return { ok: true, json: async () => [{ "Station Id": "42182", Temperature: 9, "Weather Code": 10 }] };
  };
  const imd = new ImdProvider({ apiKey: "secret-key", stationIds: { DEL: "42182" }, apiKeyHeader: "x-api-key", baseUrl: "https://api.imd.gov.in/api/v1" }, fetchFn as any);
  await imd.getWeather(del);
  assert.match(seen.url, /current_wx\?id=42182/);
  assert.equal(seen.headers["x-api-key"], "secret-key");
  await assert.rejects(() => imd.getWeather(findAirport("BOM")!), /not mapped/);
});

test("auto-refresh cadence: 10 min visible+online, paused hidden/offline", () => {
  assert.equal(WEATHER_REFRESH_MS, 600_000);
  assert.equal(weatherRefetchInterval({ visibilityState: "visible", online: true }), 600_000);
  assert.equal(weatherRefetchInterval({ visibilityState: "hidden", online: true }), false);
  assert.equal(weatherRefetchInterval({ visibilityState: "visible", online: false }), false);
});

test("schematic India outline + legend + projection bounds", () => {
  const path = indiaOutlinePath();
  assert.match(path, /^M/);
  assert.match(path, /Z$/);
  for (const [lon, lat] of INDIA_OUTLINE_LONLAT) {
    const { x, y } = projectIndia(lat, lon);
    assert.ok(x >= 0 && x <= 295 && y >= 0 && y <= 310, `outline point ${lon},${lat} inside viewBox`);
  }
  // Delhi projects north of Chennai; Mumbai west of Kolkata.
  assert.ok(projectIndia(28.5562, 77.1).y < projectIndia(13.06, 80.1693).y);
  assert.ok(projectIndia(19.0896, 72.8656).x < projectIndia(22.6547, 88.4467).x);
  assert.equal(RISK_LEGEND.length, 5);
  assert.match(RISK_LEGEND[0]!.threshold, /550 m/);
});

test("IST midnight: client and server agree either side of 00:00 IST", () => {
  // 18:29 UTC = 23:59 IST same day; 18:30 UTC = 00:00 IST next day.
  const before = new Date("2026-12-13T18:29:00Z");
  const at = new Date("2026-12-13T18:30:00Z");
  const after = new Date("2026-12-13T19:00:00Z"); // 00:30 IST 14 Dec, still 13 Dec UTC
  assert.equal(istDateKey(before), "2026-12-13");
  assert.equal(istDateKey(at), "2026-12-14");
  assert.equal(istDateKey(after), "2026-12-14");
  assert.equal(istToday(after), "2026-12-14");
  assert.equal(serverIstDateKey(after), istDateKey(after));
  // Early IST morning: 00:30 IST = previous UTC day — the old UTC slice bug.
  assert.equal(istDateKey(new Date("2026-12-12T19:00:00Z")), "2026-12-13");
  assert.match(formatIstTime("2026-12-13T18:30:00Z"), /IST$/);
});

test("nodal contact staleness flips on IST date, not UTC", () => {
  const c: any = { airline: "X", lastVerified: "2026-09-14" }; // +90d = 2026-12-13 due
  // 2026-12-13 23:59 IST: due date reached but not past -> not stale.
  assert.equal(contactsStale(c, new Date("2026-12-13T18:29:00Z")), false);
  // 2026-12-14 00:30 IST (still 13 Dec in UTC): stale in IST terms.
  assert.equal(contactsStale(c, new Date("2026-12-13T19:00:00Z")), true);
});

test("realistic 3D map: all 20 airport pins positioned, stem by band", async () => {
  const { REAL3D_PIN_POSITIONS, real3dPinPosition, fogPinStemPx } = await import("../client/src/weather.ts");
  const codes = ["DEL","BOM","BLR","HYD","MAA","CCU","AMD","PNQ","JAI","LKO","PAT","GAU","IXC","ATQ","SXR","IXB","BBI","COK","TRV","GOI"];
  for (const c of codes) { const p = REAL3D_PIN_POSITIONS[c]; assert.ok(p && p.x >= 0 && p.x <= 100 && p.y >= 0 && p.y <= 100, c); }
  assert.ok(fogPinStemPx("severe") > fogPinStemPx("high") && fogPinStemPx("high") > fogPinStemPx("low") && fogPinStemPx("low") > fogPinStemPx("unknown"));
  const fb = real3dPinPosition("XXX", 28, 77); assert.ok(fb.x >= 4 && fb.y >= 6);
});
