// Production failure modes (review 13 Dec 2026): weather last-success
// timestamp must come from actual ok reports' fetchedAt — never batch
// generatedAt, which advances on cached/retained-stale responses and made
// old data look freshly updated. Plus provider outage/timeout, refresh
// throttling, and DB-down health/readiness behaviour.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  clearWeatherCache, getAirportWeather, getAllAirportWeather, MetarProvider,
  parseMetar, WEATHER_CACHE_MS, type WeatherProvider,
} from "../server/src/intelligence.ts";
import { lastSuccessfulFetchAt, oldestSuccessfulFetchAt } from "../client/src/weather.ts";
import { createFogRescueServer } from "../server/src/index.ts";
import { createDatabase } from "../server/src/runtime.ts";

const T0 = Date.parse("2026-12-13T04:00:00Z");
const iso = (t: number) => new Date(t).toISOString();

function fetchedAtProvider(name: string, fetchedAt: number, failFor = new Set<string>()): WeatherProvider {
  return {
    name,
    async getWeather(airport) {
      if (failFor.has(airport.iata)) throw new Error("provider down");
      return parseMetar(airport,
        { visib: 6, temp: 9, dewp: 9, wspd: 2, reportTime: iso(fetchedAt), rawOb: `${airport.icao} NSC` },
        iso(fetchedAt));
    },
  };
}

test("lastSuccess: batch fields derive from ok fetchedAt, not generatedAt", async () => {
  clearWeatherCache();
  // Provider data actually fetched 20 min before the batch is assembled.
  const batch = await getAllAirportWeather([fetchedAtProvider("p", T0 - 20 * 60_000)], T0);
  assert.equal(batch.generatedAt, iso(T0), "generatedAt is assembly time");
  assert.equal(batch.lastSuccessfulFetchAt, iso(T0 - 20 * 60_000),
    "last success is the real provider fetch, 20 min older than generatedAt");
  assert.equal(batch.oldestSuccessfulFetchAt, iso(T0 - 20 * 60_000));
  assert.equal(lastSuccessfulFetchAt(batch.entries), T0 - 20 * 60_000, "client helper agrees");
  assert.equal(oldestSuccessfulFetchAt(batch.entries), T0 - 20 * 60_000);
});

test("lastSuccess: failed refresh advances generatedAt but NOT last success (regression)", async () => {
  clearWeatherCache();
  let fail = false;
  const flaky: WeatherProvider = {
    name: "flaky",
    async getWeather(airport) {
      if (fail) throw new Error("provider outage");
      return parseMetar(airport,
        { visib: 0.2, reportTime: iso(T0), rawOb: `${airport.icao} FG` }, iso(T0));
    },
  };
  const good = await getAllAirportWeather([flaky], T0);
  assert.equal(good.lastSuccessfulFetchAt, iso(T0));
  fail = true;
  const later = T0 + WEATHER_CACHE_MS + 5 * 60_000;
  const stale = await getAllAirportWeather([flaky], later);
  assert.equal(stale.generatedAt, iso(later), "assembly time moved on");
  assert.equal(stale.lastSuccessfulFetchAt, iso(T0),
    "retained-stale data must not look freshly fetched");
  assert.equal(stale.oldestSuccessfulFetchAt, iso(T0));
  assert.ok(stale.entries.every((e) => e.servedFromCache && /Refresh failed/.test(e.refreshNote ?? "")));
  assert.equal(lastSuccessfulFetchAt(stale.entries), T0);
});

test("lastSuccess: unavailable entries (fetchedAt=now) never count; total outage = null", async () => {
  clearWeatherCache();
  const partial = await getAllAirportWeather(
    [fetchedAtProvider("p", T0 - 60_000, new Set(["SXR", "DEL"]))], T0);
  assert.equal(partial.failures, 2);
  const del = partial.entries.find((e) => e.airport.iata === "DEL")!;
  assert.equal(del.status, "unavailable");
  assert.equal(del.fetchedAt, iso(T0), "unavailable entry is stamped with request time");
  assert.equal(partial.lastSuccessfulFetchAt, iso(T0 - 60_000),
    "unavailable fetchedAt=now must not masquerade as a successful fetch");

  clearWeatherCache();
  const down: WeatherProvider = { name: "down", async getWeather() { throw new Error("outage"); } };
  const outage = await getAllAirportWeather([down], T0);
  assert.equal(outage.failures, outage.entries.length);
  assert.equal(outage.lastSuccessfulFetchAt, null, "no success ever -> null, not generatedAt");
  assert.equal(outage.oldestSuccessfulFetchAt, null);
  assert.equal(lastSuccessfulFetchAt(outage.entries), null);
  assert.equal(oldestSuccessfulFetchAt([]), null);
  assert.equal(lastSuccessfulFetchAt([{ status: "ok", fetchedAt: "not-a-date" }]), null);
});

test("failure: provider timeout falls through; all-timeout cold cache is honest unavailable", async () => {
  clearWeatherCache();
  const hanging = (_url: string, opts: any) => new Promise((_res, reject) => {
    opts.signal.addEventListener("abort", () => reject(new Error("aborted")));
  });
  const metar = new MetarProvider(hanging as any, 25);
  const r = await getAirportWeather("DEL", [metar, fetchedAtProvider("fallback", T0)], T0);
  assert.equal(r.airport.iata, "DEL", "fallback serves after METAR timeout");
  clearWeatherCache();
  const batch = await getAllAirportWeather([metar], T0);
  assert.equal(batch.failures, batch.entries.length, "every airport honestly unavailable");
  assert.equal(batch.lastSuccessfulFetchAt, null);
  assert.ok(batch.entries.every((e) => e.visibilityM === null), "no invented visibility");
});

test("failure: refresh throttle holds under repeated forceRefresh (provider protected)", async () => {
  clearWeatherCache();
  const calls = { n: 0 };
  const counting: WeatherProvider = {
    name: "counting",
    async getWeather(airport) {
      calls.n++;
      return parseMetar(airport, { visib: 6, reportTime: iso(T0) }, iso(T0));
    },
  };
  await getAirportWeather("DEL", [counting], T0);
  for (let i = 1; i <= 5; i++) {
    const r = await getAirportWeather("DEL", [counting], T0 + i * 5_000, { forceRefresh: true });
    assert.equal(r.servedFromCache, true);
    assert.match(r.refreshNote ?? "", /once a minute/);
  }
  assert.equal(calls.n, 1, "5 forced refreshes inside a minute = 0 extra provider calls");
});

test("failure: DB down -> healthz/readyz 503 minimal, no internals leaked", async () => {
  const dir = mkdtempSync(join(tmpdir(), "fogrescue-failure-"));
  const database = createDatabase(join(dir, "t.db"));
  const server = createFogRescueServer(database, undefined, { weatherProviders: [fetchedAtProvider("p", T0)] });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  try {
    assert.equal((await fetch(`${base}/healthz`)).status, 200);
    // Simulate DB failure at the probe boundary.
    (database as any).health = () => { throw new Error("disk I/O error at /data/secret-path.db"); };
    const health = await fetch(`${base}/healthz`);
    assert.equal(health.status, 503);
    const healthText = await health.text();
    assert.deepEqual(JSON.parse(healthText), { ok: false, db: "error" });
    assert.doesNotMatch(healthText, /secret-path|disk/, "no internal detail in probe body");
    const ready = await fetch(`${base}/readyz`);
    assert.equal(ready.status, 503);
    assert.deepEqual(await ready.json(), { ok: false, ready: false });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
    clearWeatherCache();
  }
});
