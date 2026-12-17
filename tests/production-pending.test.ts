import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { decide, type Facts } from "../server/src/rules.ts";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const base: Facts = {
  airline: "IndiGo", flightNumber: "6E-1", origin: "DEL", destination: "HYD",
  flightDate: "2026-12-10", departureTime: "06:15", disruptionType: "cancelled",
  reasonCategory: "technical", reasonText: "technical", noticeTiming: "under_24h",
  blockTimeHours: 2, delayHours: null, checkedIn: true, contactProvided: true,
  bookingChannel: "airline_direct", paymentMethod: "credit_card", fareInr: 4500,
  downgraded: false, ticketCostInr: null,
};

test("hard consistency contradiction blocks firm entitled items", () => {
  // Impossible delay hours is a consistency issue outside the old
  // missing-field subset; it must still downgrade every entitled item.
  const v = decide({ ...base, disruptionType: "delayed", delayHours: 200 }, "2026-12-15");
  assert.equal(v.consistency.status, "needs_information");
  assert.ok(v.consistency.issues.length > 0);
  assert.ok(!v.items.some((i) => i.status === "entitled"));
  assert.match(v.headline, /Needs information/);
});

test("PWA shell exists and never caches private routes", () => {
  const manifest = JSON.parse(read("../client/public/manifest.webmanifest"));
  assert.equal(manifest.short_name, "FogRescue");
  assert.equal(manifest.display, "standalone");
  const sw = read("../client/public/sw.js");
  for (const prefix of ["/actions", "/auth/", "/account/", "/metrics", "/family"]) {
    assert.ok(sw.includes(prefix), `service worker must refuse ${prefix}`);
  }
  assert.match(sw, /url\.search/);
  assert.match(read("../client/index.html"), /rel="manifest"/);
  assert.match(read("../client/src/main.tsx"), /serviceWorker\.register\("\/sw\.js"\)/);
  assert.match(read("../client/public/offline.html"), /will not guess/);
});
