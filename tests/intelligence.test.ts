import { test } from "node:test";
import assert from "node:assert/strict";
import { AIRPORTS, clearWeatherCache, findAirport, fogRisk, freshnessLabel, getAirportWeather, getFlightStatus, parseMetar, parseOpenMeteo, WEATHER_DISCLAIMER } from "../server/src/intelligence.ts";

test("airports: DEL/BOM known, unknown rejected", async () => {
  assert.equal(findAirport("del")?.icao, "VIDP");
  assert.ok(AIRPORTS.length >= 18);
  await assert.rejects(() => getAirportWeather("XXX", []), /Unknown airport/);
});
test("fog risk thresholds + freshness labels", () => {
  assert.equal(fogRisk(200), "severe"); assert.equal(fogRisk(800), "high");
  assert.equal(fogRisk(2000), "moderate"); assert.equal(fogRisk(10000), "low"); assert.equal(fogRisk(null), "unknown");
  const now = Date.parse("2026-12-13T04:00:00Z");
  assert.equal(freshnessLabel("2026-12-13T03:30:00Z", now).freshness, "fresh");
  assert.equal(freshnessLabel("2026-12-13T00:00:00Z", now).freshness, "stale");
  assert.equal(freshnessLabel(null, now).freshness, "unknown");
});
test("METAR parse: fog visibility metres, source, never proves cause", () => {
  const r = parseMetar(findAirport("DEL")!, { visib: 0.25, temp: 8, dewp: 8, wspd: 3, reportTime: "2026-12-13T03:30:00Z", rawOb: "VIDP 130330Z 00000KT 0400 FG" }, "2026-12-13T04:00:00Z");
  assert.equal(r.visibilityM, 402); assert.equal(r.fogRisk, "severe"); assert.equal(r.kind, "observed");
  assert.match(r.condition, /Fog/); assert.match(r.disclaimer, /do not prove/); assert.equal(WEATHER_DISCLAIMER.includes("never"), false);
});
test("Open-Meteo parse labelled forecast", () => {
  const r = parseOpenMeteo(findAirport("HYD")!, { current: { time: "2026-12-13T04:00", temperature_2m: 18, relative_humidity_2m: 90, wind_speed_10m: 5 }, hourly: { time: ["2026-12-13T04:00"], visibility: [900] } }, "2026-12-13T04:05:00Z");
  assert.equal(r.kind, "forecast"); assert.equal(r.visibilityM, 900); assert.match(r.source, /not an airport observation/);
});
test("provider fallback + cache + honest failure", async () => {
  clearWeatherCache();
  let calls = 0;
  const bad = { name: "bad", getWeather: async () => { calls++; throw new Error("down"); } };
  const good = { name: "good", getWeather: async (a: any) => { calls++; return parseOpenMeteo(a, { current: { time: "2026-12-13T04:00", temperature_2m: 10 }, hourly: { time: [], visibility: [] } }); } };
  const r = await getAirportWeather("DEL", [bad as any, good as any]);
  assert.equal(r.airport.iata, "DEL");
  const before = calls;
  const cached = await getAirportWeather("DEL", [bad as any, good as any]);
  assert.equal(calls, before, "cached within 10 min (same provider chain)");
  assert.equal(cached.servedFromCache, true);
  clearWeatherCache();
  await assert.rejects(() => getAirportWeather("BOM", [bad as any]), /temporarily unavailable/);
});
test("flight status fail-closed without key: no fake data", async () => {
  const r = await getFlightStatus("6E2134", "2026-12-18", {});
  assert.equal(r.configured, false); assert.equal(r.status, "unavailable");
  assert.equal(r.cancelled, null); assert.equal(r.scheduledDeparture, null);
  assert.match(r.message, /will not invent/);
  const partial = await getFlightStatus("6E2134", "2026-12-18", { FOGRESCUE_FLIGHT_PROVIDER: "flightaware" });
  assert.equal(partial.configured, false);
});
test("flight status with key uses provider response only", async () => {
  const fakeFetch = async (url: string, opts: any) => {
    assert.match(url, /aeroapi\.flightaware\.com/); assert.equal(opts.headers["x-apikey"], "test-key");
    return { ok: true, json: async () => ({ flights: [{ cancelled: true, origin: { code_iata: "DEL" }, destination: { code_iata: "HYD" }, scheduled_out: "2026-12-18T00:45:00Z", departure_delay: 3600 }] }) };
  };
  const r = await getFlightStatus("6E2134", "2026-12-18", { FOGRESCUE_FLIGHT_PROVIDER: "flightaware", FOGRESCUE_FLIGHT_API_KEY: "test-key" }, fakeFetch as any);
  assert.equal(r.configured, true); assert.equal(r.status, "cancelled"); assert.equal(r.delayMinutes, 60);
});

import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { Actions } from "../server/src/actions.ts";
import { createActionContext, createDatabase, dispatchAction } from "../server/src/runtime.ts";
test("in-app notifications: case saved, isolated per user, mark read, guest empty", async () => {
  process.env.FOGRESCUE_PNR_KEY = Buffer.alloc(32, 7).toString("base64");
  const dir = mkdtempSync(join(process.cwd(), ".fogrescue-test-"));
  const db = createDatabase(join(dir, "t.db"));
  try {
    const u1 = createActionContext(db, { isAdmin: false, ownerId: null, user: { id: 1, email: "a@test.in", name: "A" } });
    const u2 = createActionContext(db, { isAdmin: false, ownerId: null, user: { id: 2, email: "b@test.in", name: "B" } });
    await dispatchAction(Actions, u1, "createCase", { airline: "IndiGo", flightNumber: "6E-2134", origin: "DEL", destination: "HYD", flightDate: "2026-12-18", departureTime: "06:15", disruptionType: "cancelled", reasonCategory: "fog_weather", reasonText: "fog", noticeTiming: "under_24h", blockTimeHours: 2.2, delayHours: null, checkedIn: null, contactProvided: true, bookingChannel: "airline_direct", paymentMethod: "credit_card", fareInr: 4500, downgraded: null, ticketCostInr: null, evidenceText: "", pnr: "", passengerName: "", contactEmail: "" });
    const mine: any = await dispatchAction(Actions, u1, "listNotifications", {});
    assert.equal(mine.unread, 1); assert.match(mine.notifications[0].title, /Case saved/);
    const again: any = await dispatchAction(Actions, u1, "listNotifications", {});
    assert.equal(again.notifications.length, 1, "idempotent, no duplicates");
    const other: any = await dispatchAction(Actions, u2, "listNotifications", {});
    assert.equal(other.notifications.length, 0);
    const guest: any = await dispatchAction(Actions, createActionContext(db), "listNotifications", {});
    assert.equal(guest.notifications.length, 0);
    await dispatchAction(Actions, u1, "markNotificationsRead", {});
    const read: any = await dispatchAction(Actions, u1, "listNotifications", {});
    assert.equal(read.unread, 0);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
