import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { familyGuidance, validateDelhiRoute } from "../server/src/disruption.ts";
import { clearFlightCache, clearWeatherCache, getFlightStatusCached, parseMetar, type FlightProvider, type FlightStatus, type WeatherProvider } from "../server/src/intelligence.ts";
import { Actions } from "../server/src/actions.ts";
import { createActionContext, createDatabase, dispatchAction } from "../server/src/runtime.ts";

const stubWeather: WeatherProvider = { name: "stub", async getWeather(a) {
  return parseMetar(a, { visib: 0.3, temp: 8, dewp: 8, wspd: 2, reportTime: new Date().toISOString(), rawOb: `${a.icao} FG` });
} };
function flight(over: Partial<FlightStatus>): FlightStatus {
  return { configured: true, provider: "stub", status: "scheduled", flightNumber: "6E2134", date: "2026-12-18",
    origin: "DEL", destination: "HYD", scheduledDeparture: null, estimatedDeparture: null, actualDeparture: null,
    scheduledArrival: null, estimatedArrival: "2026-12-18T07:35:00Z", actualArrival: null,
    cancelled: false, delayMinutes: 0, fetchedAt: new Date().toISOString(), message: "stub provider", ...over };
}

test("DEL route strict both ways, no silent DEL default", () => {
  assert.deepEqual(validateDelhiRoute("del", "hyd"), { origin: "DEL", destination: "HYD" });
  assert.deepEqual(validateDelhiRoute("HYD", "DEL"), { origin: "HYD", destination: "DEL" });
  assert.throws(() => validateDelhiRoute("BOM", "HYD"), /one side must be DEL/);
  assert.throws(() => validateDelhiRoute("", "HYD"), /both airport codes/);
  assert.throws(() => validateDelhiRoute("DEL", ""), /both airport codes/);
  assert.throws(() => validateDelhiRoute("DEL", "DEL"), /same airport/);
});

test("DGCA guidance: engine-driven, uncertain + missing facts, no hotel/refund promise", () => {
  const g = familyGuidance({ status: "delayed", delayHours: 7, airline: "IndiGo", flightNumber: "6E2134",
    origin: "DEL", destination: "HYD", flightDate: "2026-12-18", reasonCategory: "fog_weather", providerConfirmed: false });
  assert.equal(g.dgca.certainty, "uncertain"); // reported only
  assert.ok(g.dgca.items.length > 0);
  assert.ok(g.dgca.missingFacts.some((m) => /notice timing/i.test(m)));
  assert.ok(g.dgca.missingFacts.some((m) => /block time/i.test(m)));
  assert.ok(g.dgca.missingFacts.some((m) => /not yet verified/i.test(m)));
  // fog compensation must stay uncertain, never entitled
  const comp = g.dgca.items.find((i) => /compensation/i.test(i.title));
  if (comp) assert.notEqual(comp.status, "entitled");
  const unknown = familyGuidance({ status: "unknown", origin: "DEL", destination: "HYD", flightDate: "2026-12-18", providerConfirmed: false });
  assert.equal(unknown.dgca.items.length, 0); assert.equal(unknown.silent, true);
});

test("flight cache: dedupe concurrent, TTL hit, stale on failure, honest unavailable", async () => {
  clearFlightCache();
  let calls = 0;
  const provider: FlightProvider = { name: "stub", async getFlight() { calls++; await new Promise((r) => setTimeout(r, 20)); return flight({ status: "delayed", delayMinutes: 180 }); } };
  const [a, b] = await Promise.all([
    getFlightStatusCached("6E2134", "2026-12-18", { provider, now: 1000 }),
    getFlightStatusCached("6e-2134", "2026-12-18", { provider, now: 1000 }),
  ]);
  assert.equal(calls, 1); assert.equal(a.status, "delayed"); assert.equal(b.status, "delayed");
  const hit = await getFlightStatusCached("6E2134", "2026-12-18", { provider, now: 2000 });
  assert.equal(calls, 1); assert.equal(hit.servedFromCache, true);
  const failing: FlightProvider = { name: "stub", async getFlight() { throw new Error("boom"); } };
  const stale = await getFlightStatusCached("6E2134", "2026-12-18", { provider: failing, now: 1000 + 10 * 60_000 });
  assert.equal(stale.stale, true); assert.match(stale.message, /stale/i);
  clearFlightCache();
  const none = await getFlightStatusCached("6E2134", "2026-12-18", { provider: failing, now: 5000 });
  assert.equal(none.status, "unavailable"); assert.match(none.message, /not confirmed/i);
  const unconfigured = await getFlightStatusCached("6E9999", "2026-12-18", { provider: null, now: 6000 });
  assert.equal(unconfigured.configured, false);
  clearFlightCache();
});

test("family PR3: provider confirmed separate, notify once, silent normal, DEL enforced, privacy", async () => {
  clearWeatherCache(); clearFlightCache();
  const dir = mkdtempSync(join(process.env.TMPDIR || process.cwd(), "fogrescue-pr3-"));
  const db = createDatabase(join(dir, "t.db"));
  let providerFlight = flight({ status: "scheduled", delayMinutes: 0 });
  let calls = 0;
  const provider: FlightProvider = { name: "stub", async getFlight() { calls++; return providerFlight; } };
  try {
    const u1 = createActionContext(db, { isAdmin: false, ownerId: null, user: { id: 1, email: "a@test.in", name: "A" } } as any,
      { weatherProviders: [stubWeather], flightProvider: provider });
    const guest = createActionContext(db, undefined, { weatherProviders: [stubWeather], flightProvider: provider });
    const args = { airline: "IndiGo", flightNumber: "6E2134", origin: "DEL", destination: "HYD", flightDate: "2026-12-18",
      departureTime: "06:15", status: "unknown", delayHours: null, etaText: "", reasonCategory: "fog_weather" };
    await assert.rejects(() => dispatchAction(Actions, u1, "createFamilyWatch", { ...args, origin: "BOM" }), /one side must be DEL/);
    await assert.rejects(() => dispatchAction(Actions, u1, "createFamilyWatch", { ...args, origin: "", destination: "HYD" }), /both airport codes/);
    const created: any = await dispatchAction(Actions, u1, "createFamilyWatch", args);
    // normal provider status: confirmed on-time, silent, no notification
    let fam: any = await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: created.shareToken });
    assert.equal(fam.provider.confirmed, true); assert.equal(fam.provider.status, "on_time");
    assert.equal(fam.watch.reportedStatus, "unknown"); assert.equal(fam.watch.effectiveStatus, "on_time");
    assert.equal(fam.whatToDo.silent, true);
    let notifs: any = await dispatchAction(Actions, u1, "listNotifications", {});
    assert.equal(notifs.notifications.filter((n: any) => n.kind === "family_watch_disruption").length, 0);
    // provider confirms delay -> effective delayed, DGCA guidance, notify once despite repeated polls
    clearFlightCache();
    providerFlight = flight({ status: "delayed", delayMinutes: 420 });
    fam = await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: created.shareToken });
    assert.equal(fam.provider.statusLabel, "Delayed (provider-confirmed)");
    assert.equal(fam.watch.effectiveStatus, "delayed"); assert.equal(fam.watch.delayHours, 7);
    assert.ok(fam.whatToDo.dgca.items.length > 0);
    assert.ok(fam.whatToDo.dgca.missingFacts.length > 0);
    assert.doesNotMatch(JSON.stringify(fam), /a@test\.in|shareToken|X7K2PQ/);
    const callsAfterFirst = calls;
    await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: created.shareToken });
    await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: created.shareToken });
    assert.equal(calls, callsAfterFirst); // cached: family polling != provider requests
    notifs = await dispatchAction(Actions, u1, "listNotifications", {});
    const disruption = notifs.notifications.filter((n: any) => n.kind === "family_watch_disruption");
    assert.equal(disruption.length, 1); assert.match(disruption[0].title, /confirmed by provider/);
    // cancellation transition notifies again (meaningful change)
    clearFlightCache();
    providerFlight = flight({ status: "cancelled", cancelled: true, delayMinutes: null });
    fam = await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: created.shareToken });
    assert.equal(fam.watch.effectiveStatus, "cancelled");
    notifs = await dispatchAction(Actions, u1, "listNotifications", {});
    assert.equal(notifs.notifications.filter((n: any) => n.kind === "family_watch_disruption").length, 2);
    // route mismatch / no provider: not confirmed, reported shown separately
    clearFlightCache();
    providerFlight = flight({ status: "cancelled", cancelled: true, origin: "BOM", destination: "GOI" });
    fam = await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: created.shareToken });
    assert.equal(fam.provider.confirmed, false); assert.equal(fam.provider.status, "not_confirmed");
    assert.equal(fam.watch.effectiveStatus, "unknown"); // reported, not provider's wrong-route cancel
    const guestNoProvider = createActionContext(db, undefined, { weatherProviders: [stubWeather], flightProvider: null });
    clearFlightCache();
    fam = await dispatchAction(Actions, guestNoProvider, "getFamilyWatch", { shareToken: created.shareToken });
    assert.equal(fam.provider.configured, false); assert.equal(fam.provider.statusLabel, "Not confirmed");
    assert.match(fam.liveStatusNote, /not independently verified/);
    // update cannot move route away from DEL
    await assert.rejects(() => dispatchAction(Actions, u1, "updateFamilyWatch", { id: created.id, origin: "BOM", destination: "GOI" }), /one side must be DEL/);
  } finally { rmSync(dir, { recursive: true, force: true }); clearWeatherCache(); clearFlightCache(); }
});
