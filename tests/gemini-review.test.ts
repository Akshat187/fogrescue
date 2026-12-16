import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { decide, claimLetter, type Facts } from "../server/src/rules.ts";

const base: Facts = { airline:"IndiGo", flightNumber:"6E-2341", origin:"DEL", destination:"HYD", flightDate:"2026-12-16", departureTime:"06:15", disruptionType:"cancelled", reasonCategory:"fog_weather", reasonText:"fog", noticeTiming:"under_24h", blockTimeHours:2.2, delayHours:null, checkedIn:true, contactProvided:true, bookingChannel:"airline_direct", paymentMethod:"credit_card", fareInr:4500, downgraded:null, ticketCostInr:null, preferredOption:"refund" };
const app = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
const dash = readFileSync(new URL("../client/src/Dashboard.tsx", import.meta.url), "utf8");
const css = readFileSync(new URL("../client/src/theme.css", import.meta.url), "utf8");

test("gemini P1: fake airline / missing route never gets a firm entitled verdict", () => {
  const fake = decide({ ...base, airline: "FakeAir Totally Real", flightNumber: "ZZ-9999" }, "2026-12-16");
  assert.equal(fake.consistency.status, "needs_information");
  assert.ok(fake.consistency.issues.some((i) => /not recognised/.test(i)));
  assert.equal(fake.items.filter((i) => i.status === "entitled").length, 0);
  assert.match(fake.headline, /Needs information/);
  assert.match(claimLetter({ ...base, airline: "FakeAir" }, fake, { passengerName: "", pnr: "", contactEmail: "", evidenceText: "" }), /PREVIEW ONLY/);
  const noRoute = decide({ ...base, origin: "", destination: "" }, "2026-12-16");
  assert.ok(noRoute.consistency.issues.some((i) => /Route is missing/.test(i)));
  assert.equal(noRoute.items.filter((i) => i.status === "entitled").length, 0);
  const ok = decide(base, "2026-12-16");
  assert.equal(ok.consistency.status, "ok");
  assert.ok(ok.items.some((i) => i.status === "entitled"));
});

test("gemini P1: verdict copy, notification sync, back + toggle labels, placeholders, delayed light contrast", () => {
  assert.match(app, /Copy verdict/);
  assert.match(app, /Verdict copied!/);
  assert.match(app, /invalidateQueries\(\{queryKey:\["dashboard"\]\}\)/);
  assert.match(app, /refetchOnWindowFocus:true/);
  assert.match(dash, /invalidateQueries\(\{ queryKey: \["notifications"\] \}\)/);
  assert.match(app, /Back to previous page \(you are on/);
  assert.doesNotMatch(app, /Back · \{label\}/);
  assert.match(app, /dark \? "Light mode" : "Dark mode"/);
  assert.doesNotMatch(app, /placeholder="e\.g\./);
  assert.match(app, /will not give a firm verdict without the airline and route/);
  assert.match(css, /Delayed page light-mode contrast/);
  assert.match(css, /\[data-theme="light"\] \.tower-bg \.text-red-200/);
  assert.match(css, /input::placeholder,textarea::placeholder\{color:var\(--dim\);opacity:1\}/);
});
