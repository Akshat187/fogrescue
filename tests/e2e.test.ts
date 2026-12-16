// HTTP end-to-end tests (honest label: real HTTP server + fetch, NOT a
// browser/Playwright suite — no browser is downloaded). Covers the full
// register -> save case -> list -> export -> delete flow, admin metrics
// gating, health/readiness probes, the all-airport weather batch with an
// injected stub provider (no network, no flakiness), plus static
// mobile/contrast guards for the new UI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFogRescueServer } from "../server/src/index.ts";
import { createDatabase } from "../server/src/runtime.ts";
import { clearWeatherCache, parseMetar, type WeatherProvider } from "../server/src/intelligence.ts";

const ADMIN = "e2e-admin-token";

function stubWeather(calls: { n: number }): WeatherProvider {
  return {
    name: "stub",
    async getWeather(airport) {
      calls.n++;
      if (airport.iata === "SXR") throw new Error("stub provider down for SXR");
      const visib = airport.iata === "DEL" ? 0.2 : airport.iata === "LKO" ? 0.5 : 6;
      return parseMetar(
        airport,
        { visib, temp: 9, dewp: 9, wspd: 2, reportTime: new Date().toISOString(), rawOb: `${airport.icao} 00000KT ${visib < 1 ? "FG" : "NSC"}` },
      );
    },
  };
}

async function startServer(weatherCalls = { n: 0 }) {
  process.env.FOGRESCUE_ADMIN_TOKEN = ADMIN;
  process.env.FOGRESCUE_PNR_KEY = Buffer.alloc(32, 11).toString("base64");
  clearWeatherCache();
  const dir = mkdtempSync(join(tmpdir(), "fogrescue-e2e-"));
  const database = createDatabase(join(dir, "t.db"));
  const server = createFogRescueServer(database, undefined, { weatherProviders: [stubWeather(weatherCalls)] });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as any).port}`;
  const close = async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(dir, { recursive: true, force: true });
    delete process.env.FOGRESCUE_ADMIN_TOKEN;
    clearWeatherCache();
  };
  return { base, database, close };
}

async function req(base: string, path: string, opts: { method?: string; body?: unknown; cookie?: string; admin?: string } = {}) {
  const res = await fetch(base + path, {
    method: opts.method ?? (opts.body === undefined ? "GET" : "POST"),
    headers: {
      "content-type": "application/json",
      ...(opts.cookie ? { cookie: opts.cookie } : {}),
      ...(opts.admin ? { "x-fogrescue-admin-token": opts.admin } : {}),
    },
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* keep text */ }
  return { status: res.status, json, text, headers: res.headers };
}
const cookieOf = (r: { headers: Headers }) => (r.headers.get("set-cookie") ?? "").split(";")[0]!;
const caseArgs = {
  airline: "IndiGo", flightNumber: "6E-2134", origin: "DEL", destination: "HYD",
  flightDate: "2026-12-18", departureTime: "06:15", disruptionType: "cancelled",
  reasonCategory: "fog_weather", reasonText: "fog", noticeTiming: "under_24h",
  blockTimeHours: 2.2, delayHours: null, checkedIn: null, contactProvided: true,
  bookingChannel: "airline_direct", paymentMethod: "credit_card", fareInr: 4500,
  downgraded: null, ticketCostInr: null, evidenceText: "SMS: flight cancelled, PNR XYZ789",
  pnr: "XYZ789", passengerName: "Test Passenger", contactEmail: "a@test.in",
};

test("e2e: healthz minimal, readyz ready, metrics owner-only with audit log", async () => {
  const { base, database, close } = await startServer();
  try {
    const health = await req(base, "/healthz");
    assert.equal(health.status, 200);
    assert.deepEqual(health.json, { ok: true }, "healthz stays exactly {ok:true}");
    const ready = await req(base, "/readyz");
    assert.equal(ready.status, 200);
    assert.deepEqual(ready.json, { ok: true, ready: true });

    for (const opts of [{}, { admin: "wrong-token" }]) {
      const denied = await req(base, "/metrics", opts);
      assert.equal(denied.status, 403, "metrics denied without/with wrong admin token");
      assert.equal(denied.json.counts, undefined);
    }
    const metrics = await req(base, "/metrics", { admin: ADMIN });
    assert.equal(metrics.status, 200);
    assert.equal(metrics.json.counts.cases, 0);
    assert.equal(metrics.json.counts.users, 0);
    assert.equal(typeof metrics.json.counts.notifications, "number");
    assert.equal(typeof metrics.json.counts.appEvents, "number");
    assert.equal(typeof metrics.json.ai.callsToday, "number");
    assert.equal(metrics.json.config.adminConfigured, true);
    assert.equal(typeof metrics.json.config.backupConfigured, "boolean");
    assert.equal(typeof metrics.json.config.mailConfigured, "boolean");
    assert.equal(typeof metrics.json.scheduler.purgeEnabled, "boolean");
    assert.ok(metrics.json.uptimeSeconds >= 0);
    assert.match(metrics.json.rulesVersion, /DGCA/);
    assert.doesNotMatch(metrics.text, /@|XYZ789|password/i, "metrics carries no PII/secrets");
    const audit = database.sqlite
      .prepare("SELECT COUNT(*) AS n FROM app_events WHERE kind='admin_metrics_access'")
      .get() as { n: number };
    assert.equal(audit.n, 1, "admin metrics access audit-logged (counts only)");

    // Owner site-health action: denied for guest, allowed with token.
    const statsDenied = await req(base, "/actions", { body: { action: "getStats", args: {} } });
    assert.equal(statsDenied.status, 403);
    const stats = await req(base, "/actions", { body: { action: "getStats", args: {} }, admin: ADMIN });
    assert.equal(stats.status, 200);
    assert.equal(stats.json.result.usersTotal, 0);
    assert.equal(typeof stats.json.result.config.backupConfigured, "boolean");
    assert.match(stats.json.result.rulesVersion, /DGCA/);
  } finally { await close(); }
});

test("e2e: register, save, list, export (PNR masked), delete account; other user untouched", async () => {
  const { base, database, close } = await startServer();
  try {
    // Guests denied export/delete.
    assert.equal((await req(base, "/account/export")).status, 401);
    assert.equal((await req(base, "/account/delete", { body: { password: "x", confirm: "DELETE" } })).status, 401);

    const reg = await req(base, "/auth/register", { body: { name: "Asha", email: "a@test.in", password: "password-a1" } });
    assert.equal(reg.status, 200);
    const cookieA = cookieOf(reg);
    assert.ok(cookieA.startsWith("fogrescue_session="));
    const regB = await req(base, "/auth/register", { body: { name: "Bala", email: "b@test.in", password: "password-b1" } });
    const cookieB = cookieOf(regB);

    const created = await req(base, "/actions", { body: { action: "createCase", args: caseArgs }, cookie: cookieA });
    assert.equal(created.status, 200, created.text);
    const createdB = await req(base, "/actions", { body: { action: "createCase", args: { ...caseArgs, pnr: "BBB222" } }, cookie: cookieB });
    assert.equal(createdB.status, 200, createdB.text);

    const list = await req(base, "/actions", { body: { action: "listCases", args: { accessTokens: [] } }, cookie: cookieA });
    assert.equal(list.json.result.cases.length, 1);
    assert.equal(list.json.result.cases[0].pnrMasked, "XY••••");

    const exp = await req(base, "/account/export", { cookie: cookieA });
    assert.equal(exp.status, 200);
    assert.match(exp.headers.get("content-disposition") ?? "", /fogrescue-my-data\.json/);
    assert.equal(exp.json.profile.email, "a@test.in");
    assert.equal(exp.json.cases.length, 1);
    assert.equal(exp.json.cases[0].pnrMasked, "XY••••");
    assert.ok(exp.json.notifications.length >= 1, "case-saved notification exported");
    assert.deepEqual(exp.json.issueReports, []);
    assert.doesNotMatch(exp.text, /XYZ789/, "full PNR never appears in export, even in letter/evidence");
    assert.doesNotMatch(exp.text, /b@test\.in|BBB222/, "other user's data not in export");
    assert.match(exp.text, /backups taken before deletion/, "backup retention caveat stated honestly");

    // Wrong password and wrong typed confirmation both refuse.
    assert.equal((await req(base, "/account/delete", { body: { password: "nope-nope", confirm: "DELETE" }, cookie: cookieA })).status, 400);
    assert.equal((await req(base, "/account/delete", { body: { password: "password-a1", confirm: "delete" }, cookie: cookieA })).status, 400);

    const del = await req(base, "/account/delete", { body: { password: "password-a1", confirm: "DELETE" }, cookie: cookieA });
    assert.equal(del.status, 200, del.text);
    assert.equal(del.json.deletedCases, 1);
    assert.match(del.headers.get("set-cookie") ?? "", /Max-Age=0/, "session cookie cleared");

    // Gone: session dead, login fails, rows cascaded.
    assert.equal((await req(base, "/account/export", { cookie: cookieA })).status, 401);
    assert.equal((await req(base, "/auth/login", { body: { email: "a@test.in", password: "password-a1" } })).status, 400);
    const counts = database.sqlite.prepare(
      "SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM cases) AS cases, " +
      "(SELECT COUNT(*) FROM notifications WHERE owner_id LIKE 'user:%') AS notifs",
    ).get() as any;
    assert.equal(counts.users, 1, "only the other user remains");
    assert.equal(counts.cases, 1, "only the other user's case remains");

    // Other user fully untouched.
    const loginB = await req(base, "/auth/login", { body: { email: "b@test.in", password: "password-b1" } });
    assert.equal(loginB.status, 200);
    const listB = await req(base, "/actions", { body: { action: "listCases", args: { accessTokens: [] } }, cookie: cookieOf(loginB) });
    assert.equal(listB.json.result.cases.length, 1);
  } finally { await close(); }
});

test("e2e: weather batch sorted severe-first, partial failure honest, cached, no fake disruption data", async () => {
  const calls = { n: 0 };
  const { base, close } = await startServer(calls);
  try {
    const batch = await req(base, "/actions", { body: { action: "airportWeatherBatch", args: {} } });
    assert.equal(batch.status, 200, batch.text);
    const r = batch.json.result;
    assert.equal(r.entries.length, 20, "all supported airports present");
    assert.equal(r.entries[0].airport.iata, "DEL");
    assert.equal(r.entries[0].fogRisk, "severe");
    assert.equal(r.entries[1].airport.iata, "LKO");
    assert.equal(r.entries[1].fogRisk, "high");
    const sxr = r.entries.find((e: any) => e.airport.iata === "SXR");
    assert.equal(sxr.status, "unavailable", "partial failure stays visible");
    assert.equal(sxr.fogRisk, "unknown");
    assert.equal(sxr.visibilityM, null, "no guessed conditions");
    assert.equal(r.failures, 1);
    assert.equal(r.summary.severe, 1);
    assert.match(r.label, /Weather risk only — this is not delay or cancellation data/);
    assert.match(r.indicatorLabel, /FogRescue fog-risk indicator \(not an official IMD, DGCA or airport warning\)/);
    assert.match(r.methodology, /below 550 m/);
    assert.equal(r.entries[0].fogRiskLabel, "FogRescue fog-risk indicator: severe");
    assert.equal(r.providers.imdConfigured, false);
    assert.match(r.disclaimer, /do not prove/);
    assert.equal(typeof r.entries[0].airport.lat, "number", "lat/lon present for the dot map");
    assert.equal(r.entries[0].delayMinutes, undefined, "no invented delay data");
    assert.equal(r.entries[0].cancelled, undefined, "no invented cancellation data");

    const before = calls.n;
    const again = await req(base, "/actions", { body: { action: "airportWeatherBatch", args: {} } });
    assert.equal(again.status, 200);
    assert.equal(calls.n, before + 1, "only the failed airport is retried; successes served from 10-min cache");
  } finally { await close(); }
});

test("static mobile/contrast guards for new UI (not a browser test)", () => {
  const app = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
  const html = readFileSync(new URL("../client/index.html", import.meta.url), "utf8");
  assert.match(html, /name="viewport"[^>]*width=device-width/, "mobile viewport meta present");
  assert.match(app, /Realistic 3D relief of India/, "realistic 3D relief map present"); assert.match(app, /real3d-pin/, "live pins on realistic map");
  assert.match(app, /not an official boundary/, "outline labelled not an official boundary");
  assert.match(app, /FogRescue fog-risk indicator legend/, "indicator legend present");
  assert.match(app, /Refresh now/, "manual refresh present");
  assert.match(app, /Last successful provider fetch/, "last-success display present");
  assert.doesNotMatch(app, /lastSuccessAt=batch\.data\?Date\.parse\(batch\.data\.generatedAt\)/, "last success never derives from generatedAt");
  assert.doesNotMatch(app, /tile\.openstreetmap|maps\.googleapis|basemaps\.cartocdn/, "no external map tiles/CDN");
  assert.match(app, /Filter airports by FogRescue fog-risk indicator/, "risk filter present");
  assert.match(app, /Export my data \(JSON\)/, "export UI present");
  assert.match(app, /Type DELETE to confirm/, "typed-delete confirmation present");
  assert.match(app, /Site health is owner-only/, "admin denied message present");
  assert.match(app, /max-h-\[420px\][^"]*overflow-y-auto/, "airport list scrolls within mobile viewport");
});

test("e2e: og-image.png serves real 1200x630 PNG, HEAD ok, POST rejected", async () => {
  const { base, close } = await startServer();
  try {
    const res = await fetch(base + "/og-image.png");
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "image/png");
    const buf = Buffer.from(await res.arrayBuffer());
    assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    assert.equal(buf.readUInt32BE(16), 1200);
    assert.equal(buf.readUInt32BE(20), 630);
    assert.equal(Number(res.headers.get("content-length")), buf.length);
    const head = await fetch(base + "/og-image.png", { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal((await head.arrayBuffer()).byteLength, 0);
    const post = await fetch(base + "/og-image.png", { method: "POST" });
    assert.equal(post.status, 405);
  } finally { await close(); }
});
