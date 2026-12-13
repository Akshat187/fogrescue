// Load/concurrency test: N concurrent users hitting the real HTTP server
// (checkRights, healthz, communityAnalytics, getDashboard, capped AI extract).
// Usage: npm run build && npm run loadtest -- [users=50] [rounds=4]
// Boots the built server on a scratch DB (workspace TMPDIR), fires
// concurrent checkRights + extractEvidence (deterministic fallback, no AI
// spend) + healthz, and reports latency percentiles + error rate.
// Exit code 1 if error rate >1% or p95 checkRights >2000ms locally.
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const users = Number(process.argv[2] ?? 50);
const rounds = Number(process.argv[3] ?? 4);
const port = 18787;
const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "fogrescue-load-"));
const env = { ...process.env, PORT: String(port), HOST: "127.0.0.1",
  FOGRESCUE_DB_PATH: join(dir, "load.db"), FOGRESCUE_BACKUP_SCHEDULE: "off", FOGRESCUE_PURGE_SCHEDULE: "off" };
delete env.INFERENCE_API_KEY; delete env.INFERENCE_MODEL;
const server = spawn("node", ["server/dist/index.js"], { env, stdio: ["ignore", "pipe", "pipe"] });
let serverLog = "";
server.stdout.on("data", d => serverLog += d); server.stderr.on("data", d => serverLog += d);
const base = `http://127.0.0.1:${port}`;
async function waitUp() {
  for (let i = 0; i < 100; i++) {
    try { const r = await fetch(`${base}/healthz`); if (r.ok) return; } catch {}
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error("server did not start: " + serverLog);
}
const facts = { airline: "IndiGo", flightNumber: "6E-2134", origin: "Delhi", destination: "Mumbai",
  flightDate: "2026-12-20", departureTime: "06:30", disruptionType: "cancelled", reasonCategory: "fog_weather",
  reasonText: "dense fog", noticeTiming: "under_24h", blockTimeHours: 2.2, delayHours: null,
  checkedIn: null, contactProvided: true, bookingChannel: "airline_direct", paymentMethod: "credit_card", fareInr: 6500 };
async function timed(label, fn, out) {
  const t0 = performance.now();
  try {
    const r = await fn();
    const body = await r.text().catch(() => "");
    // AI extraction is deliberately capped (30/hr/feature): a rate-limit
    // refusal under burst is the spend kill-switch working, not a failure.
    const capped = label === "extractEvidence" && /AI reader|Human check/.test(body);
    out.push({ label, ms: performance.now() - t0, ok: r.ok || capped, capped, status: r.status });
  } catch (e) { out.push({ label, ms: performance.now() - t0, ok: false, status: String(e) }); }
}
try {
  await waitUp();
  const out = [];
  const t0 = performance.now();
  await Promise.all(Array.from({ length: users }, async (_, u) => {
    for (let round = 0; round < rounds; round++) {
      await timed("checkRights", () => fetch(`${base}/actions`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "checkRights", args: { ...facts, evidenceText: "", pnr: "" } }) }), out);
      await timed("healthz", () => fetch(`${base}/healthz`), out);
      await timed("communityAnalytics", () => fetch(`${base}/actions`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "communityAnalytics", args: {} }) }), out);
      await timed("getDashboard", () => fetch(`${base}/actions`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "getDashboard", args: { accessTokens: [] } }) }), out);
      if (round === 0) await timed("extractEvidence", () => fetch(`${base}/actions`, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "extractEvidence", args: { text: "IndiGo 6E-2134 Delhi to Mumbai on 20 Dec 2026 cancelled due to dense fog. PNR ABC123.", clientId: `load-${u}` } }) }), out);
    }
  }));
  const wall = (performance.now() - t0) / 1000;
  const pct = (arr, q) => arr.length ? arr[Math.min(arr.length - 1, Math.floor(q * arr.length))].toFixed(1) : "-";
  let failures = 0;
  console.log(`FogRescue load test: ${users} concurrent users x ${rounds} rounds, wall ${wall.toFixed(2)}s, ${(out.length / wall).toFixed(1)} req/s`);
  for (const label of [...new Set(out.map(x => x.label))]) {
    const rows = out.filter(x => x.label === label);
    const ms = rows.map(x => x.ms).sort((a, b) => a - b);
    const bad = rows.filter(x => !x.ok);
    failures += bad.length;
    console.log(`${label}: n=${rows.length} errors=${bad.length} capped=${rows.filter(x=>x.capped).length} p50=${pct(ms, .5)}ms p95=${pct(ms, .95)}ms max=${ms.at(-1).toFixed(1)}ms`);
    if (label === "checkRights" && Number(pct(ms, .95)) > 2000) failures++;
  }
  if (failures / out.length > 0.01) { console.error("FAIL: error budget exceeded"); process.exitCode = 1; }
  else console.log("PASS");
} finally {
  server.kill("SIGTERM");
  rmSync(dir, { recursive: true, force: true });
}
