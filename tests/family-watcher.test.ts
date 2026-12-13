import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { whatToDoNow } from "../server/src/disruption.ts";
import { Actions } from "../server/src/actions.ts";
import { createActionContext, createDatabase, dispatchAction } from "../server/src/runtime.ts";
import { clearWeatherCache, parseMetar, type WeatherProvider } from "../server/src/intelligence.ts";

test("what-to-do: unknown silent, on-time silent, cancelled acts, 6h delay rebook", () => {
  assert.equal(whatToDoNow({ status: "unknown" }).silent, true);
  assert.equal(whatToDoNow({ status: "unknown" }).stranded, "unknown");
  assert.equal(whatToDoNow({ status: "on_time" }).silent, true);
  const c = whatToDoNow({ status: "cancelled" });
  assert.equal(c.silent, false); assert.equal(c.stranded, "yes");
  assert.deepEqual(c.steps.map((s) => s.kind), ["wait", "rebook", "hotel", "refund"]);
  const long = whatToDoNow({ status: "delayed", delayHours: 7 });
  assert.match(long.steps[1]!.detail, /3\.4\.2/); assert.equal(long.steps[1]!.state, "now");
  const short = whatToDoNow({ status: "delayed", delayHours: 1 });
  assert.equal(short.steps[3]!.state, "later");
});

test("family watcher: save, share no PNR, silent then notify, revoke/expire, isolation", async () => {
  clearWeatherCache();
  const dir = mkdtempSync(join(process.env.TMPDIR || process.cwd(), "fogrescue-watch-"));
  const db = createDatabase(join(dir, "t.db"));
  const stub: WeatherProvider = { name: "stub", async getWeather(a) {
    return parseMetar(a, { visib: 0.3, temp: 8, dewp: 8, wspd: 2, reportTime: new Date().toISOString(), rawOb: `${a.icao} FG` });
  } };
  try {
    const u1 = createActionContext(db, { isAdmin: false, ownerId: null, user: { id: 1, email: "a@test.in", name: "A" }, weatherProviders: [stub] } as any);
    const u2 = createActionContext(db, { isAdmin: false, ownerId: null, user: { id: 2, email: "b@test.in", name: "B" } });
    const guest = createActionContext(db);
    const args = { airline: "IndiGo", flightNumber: "6E2134", origin: "DEL", destination: "HYD", flightDate: "2026-12-18", departureTime: "06:15", status: "unknown", delayHours: null, etaText: "PNR X7K2PQ 1pm", reasonCategory: "fog_weather" };
    await assert.rejects(() => dispatchAction(Actions, guest, "createFamilyWatch", args), /Log in/);
    const created: any = await dispatchAction(Actions, u1, "createFamilyWatch", args);
    assert.equal(created.silent, true);
    assert.match(created.sharePath, /^\/family#t=[A-Za-z0-9]+$/);
    // token hashed at rest, no PNR column/value anywhere
    const row = db.sqlite.prepare("SELECT * FROM family_watches WHERE id=?").get(created.id) as any;
    assert.notEqual(row.share_token_hash, created.shareToken);
    assert.doesNotMatch(JSON.stringify(row), /X7K2PQ/);
    assert.equal("pnr" in row, false);
    // silent: no notification yet
    let notifs: any = await dispatchAction(Actions, u1, "listNotifications", {});
    assert.equal(notifs.notifications.filter((n: any) => n.kind === "family_watch_disruption").length, 0);
    // family view: same status, what-to-do, weather, no PNR/owner
    const fam: any = await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: created.shareToken });
    assert.equal(fam.found, true); assert.equal(fam.watch.status, "unknown");
    assert.equal(fam.whatToDo.silent, true); assert.equal(fam.weather.airport, "DEL");
    assert.doesNotMatch(JSON.stringify(fam), /X7K2PQ|a@test\.in|shareToken/);
    // wrong token + other user isolation
    assert.equal((await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: "x".repeat(64) }) as any).found, false);
    assert.equal(((await dispatchAction(Actions, u2, "listFamilyWatches", {})) as any).watches.length, 0);
    await assert.rejects(() => dispatchAction(Actions, u2, "updateFamilyWatch", { id: created.id, status: "cancelled", revoke: false }), /not found/);
    // disruption update notifies once, family sees cancelled card
    const upd: any = await dispatchAction(Actions, u1, "updateFamilyWatch", { id: created.id, status: "cancelled", revoke: false });
    assert.equal(upd.notified, true);
    notifs = await dispatchAction(Actions, u1, "listNotifications", {});
    assert.equal(notifs.notifications.filter((n: any) => n.kind === "family_watch_disruption").length, 1);
    const fam2: any = await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: created.shareToken });
    assert.equal(fam2.watch.statusLabel, "Cancelled (as reported)");
    assert.equal(fam2.whatToDo.stranded, "yes");
    // revoke kills link; expiry too
    await dispatchAction(Actions, u1, "updateFamilyWatch", { id: created.id, revoke: true });
    assert.equal((await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: created.shareToken }) as any).found, false);
    // Delhi both ways: inbound to DEL also shows DEL weather
    const inbound: any = await dispatchAction(Actions, u1, "createFamilyWatch", { ...args, origin: "HYD", destination: "DEL", status: "delayed", delayHours: 2 });
    const famIn: any = await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: inbound.shareToken });
    assert.equal(famIn.weather.airport, "DEL");
    const c2: any = await dispatchAction(Actions, u1, "createFamilyWatch", { ...args, status: "delayed", delayHours: 3 });
    assert.equal(c2.silent, false);
    db.sqlite.prepare("UPDATE family_watches SET share_expires_at=? WHERE id=?").run(Date.now() - 1, c2.id);
    assert.equal((await dispatchAction(Actions, guest, "getFamilyWatch", { shareToken: c2.shareToken }) as any).found, false);
  } finally { rmSync(dir, { recursive: true, force: true }); clearWeatherCache(); }
});

test("family watcher wired: route, UI copy, no PNR field in actions", () => {
  const app = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
  const page = readFileSync(new URL("../client/src/Delayed.tsx", import.meta.url), "utf8");
  const actions = readFileSync(new URL("../server/src/actions.ts", import.meta.url), "utf8");
  assert.match(app, /"family"/); assert.match(page, /Family watcher/); assert.match(page, /What to do now/);
  assert.match(page, /Are we stranded/);
  const block = actions.slice(actions.indexOf("createFamilyWatch"), actions.indexOf("listNotifications"));
  assert.doesNotMatch(block, /pnr:/i);
});
