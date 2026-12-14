import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { clearFlightCache, clearWeatherCache, parseMetar, type FlightProvider, type FlightStatus, type WeatherProvider } from "../server/src/intelligence.ts";
import { Actions } from "../server/src/actions.ts";
import { createActionContext, createDatabase, dispatchAction } from "../server/src/runtime.ts";

const stubWeather: WeatherProvider = { name: "stub", async getWeather(a) {
  return parseMetar(a, { visib: 0.3, temp: 8, dewp: 8, wspd: 2, reportTime: new Date().toISOString(), rawOb: `${a.icao} FG` });
} };
function flight(over: Partial<FlightStatus>): FlightStatus {
  return { configured: true, provider: "stub", status: "scheduled", flightNumber: "6E2134", date: "2026-12-18",
    origin: "DEL", destination: "HYD", scheduledDeparture: null, estimatedDeparture: null, actualDeparture: null,
    scheduledArrival: null, estimatedArrival: null, actualArrival: null,
    cancelled: false, delayMinutes: 0, fetchedAt: new Date().toISOString(), message: "stub provider", ...over };
}

test("PR11: stale never notifies/updates, fresh notifies once, strict route, departed honesty", async () => {
  clearWeatherCache(); clearFlightCache();
  const dir = mkdtempSync(join(process.env.TMPDIR || process.cwd(), "fogrescue-pr11-"));
  const db = createDatabase(join(dir, "t.db"));
  let mode: "delayed" | "fail" | "ontime" = "delayed";
  let providerFlight = flight({ status: "delayed", delayMinutes: 420 });
  const provider: FlightProvider = { name: "stub", async getFlight() {
    if (mode === "fail") throw new Error("provider down");
    return providerFlight;
  } };
  try {
    const u1 = createActionContext(db, { isAdmin: false, ownerId: null, user: { id: 1, email: "a@test.in", name: "A" } } as any,
      { weatherProviders: [stubWeather], flightProvider: provider });
    const guest = createActionContext(db, undefined, { weatherProviders: [stubWeather], flightProvider: provider });
    const created: any = await dispatchAction(Actions, u1, "createFamilyWatch", {
      airline: "IndiGo", flightNumber: "6E2134", origin: "DEL", destination: "HYD", flightDate: "2026-12-18",
      departureTime: "06:15", status: "unknown", delayHours: null, etaText: "", reasonCategory: "fog_weather" });
    const disruptionCount = async () => {
      const n: any = await dispatchAction(Actions, u1, "listNotifications", {});
      return n.notifications.filter((x: any) => x.kind === "family_watch_disruption").length;
    };

    // Prime the provider cache via a second watch on the same flight
    // (fresh delayed -> that watch notifies once), then jump the clock
    // 10 minutes and fail the provider: this watch's poll gets STALE
    // delayed data, which must not notify or update its transition state.
    const primer: any = await dispatchAction(Actions, u1, "createFamilyWatch", {
      airline: "IndiGo", flightNumber: "6E2134", origin: "DEL", destination: "HYD", flightDate: "2026-12-18",
      departureTime: "06:15", status: "unknown", delayHours: null, etaText: "", reasonCategory: "fog_weather" });
    clearFlightCache();
    await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: primer.shareToken });
    assert.equal(await disruptionCount(), 1);
    const realNow = Date.now;
    mode = "fail";
    let fam: any;
    try {
      Date.now = () => realNow() + 10 * 60_000;
      fam = await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: created.shareToken });
    } finally { Date.now = realNow; }
    assert.equal(fam.provider.freshness, "stale");
    assert.match(fam.provider.statusLabel, /stale/i);
    assert.match(fam.liveStatusNote, /STALE/);
    assert.equal(await disruptionCount(), 1, "stale delayed must not notify");

    // Fresh delayed response: exactly one more notification (stale did not
    // update provider_status and suppress this genuine transition),
    // repeated polling does not duplicate.
    mode = "delayed";
    fam = await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: created.shareToken });
    assert.equal(fam.provider.statusLabel, "Delayed (provider-confirmed)");
    assert.equal(await disruptionCount(), 2);
    await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: created.shareToken });
    await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: created.shareToken });
    assert.equal(await disruptionCount(), 2);

    // Recovery to on-time: silent, no false alert.
    clearFlightCache(); providerFlight = flight({ status: "scheduled", delayMinutes: 0 });
    fam = await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: created.shareToken });
    assert.equal(fam.provider.status, "on_time");
    assert.equal(await disruptionCount(), 2);

    // Missing origin or destination: Not confirmed, never another flight.
    for (const over of [{ origin: null }, { destination: null }, { origin: null, destination: null }]) {
      clearFlightCache();
      providerFlight = flight({ status: "cancelled", cancelled: true, delayMinutes: null, ...over });
      fam = await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: created.shareToken });
      assert.equal(fam.provider.confirmed, false);
      assert.equal(fam.provider.status, "not_confirmed");
      assert.equal(fam.watch.effectiveStatus, "unknown");
    }
    assert.equal(await disruptionCount(), 2);

    // Departed with unknown delay is not described as on-time.
    clearFlightCache();
    providerFlight = flight({ status: "departed", delayMinutes: null, actualDeparture: "2026-12-18T01:00:00Z" });
    fam = await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: created.shareToken });
    assert.notEqual(fam.provider.status, "on_time");
    assert.equal(fam.provider.confirmed, false);

    // Provider timeout/unavailable with no cache: honest not confirmed.
    clearFlightCache(); mode = "fail";
    fam = await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: created.shareToken });
    assert.equal(fam.provider.confirmed, false);
    assert.equal(fam.provider.status, "not_confirmed");
    assert.equal(await disruptionCount(), 2);
  } finally { rmSync(dir, { recursive: true, force: true }); clearWeatherCache(); clearFlightCache(); }
});
