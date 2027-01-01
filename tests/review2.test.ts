import assert from "node:assert/strict";
import { test } from "node:test";
import { claimLetter, decide, type Facts } from "../server/src/rules.ts";
import { metarVisibilityM, parseMetar, AIRPORTS } from "../server/src/intelligence.ts";
const base: Facts = { airline:"IndiGo",flightNumber:"6E-1",origin:"DEL",destination:"HYD",flightDate:"2026-12-20",departureTime:"06:15",disruptionType:"denied_boarding",reasonCategory:"fog_weather",reasonText:"fog",noticeTiming:"unknown",blockTimeHours:2,delayHours:null,checkedIn:true,contactProvided:true,bookingChannel:"airline_direct",paymentMethod:"credit_card",fareInr:4500,downgraded:true,ticketCostInr:20000 };
test("future denied boarding is preview, no entitled stacking", () => {
  const v = decide(base, "2026-12-15");
  assert.match(v.headline, /Preview only/);
  assert.ok(!v.items.some(i=>i.status==="entitled"), JSON.stringify(v.items));
  assert.match(v.humanReview ?? "", /future/);
  const letter = claimLetter(base, v, {passengerName:"A",pnr:"X",contactEmail:"",evidenceText:""});
  assert.ok(!/200%|75%/.test(letter.split("I request")[1] ?? ""));
});
test("past overbooking denied boarding, zero exact facts: compensation uncertain, downgrade mutually exclusive", () => {
  const v = decide({...base, flightDate:"2026-12-10", reasonCategory:"overbooking"}, "2026-12-15");
  assert.equal(v.items.find(i=>/confirm eligibility facts first/.test(i.title))?.status, "uncertain");
  assert.ok(!v.items.some(i=>i.status==="entitled" && /compensation/i.test(i.title)));
  assert.equal(v.items.find(i=>/downgrade/i.test(i.title))?.status, "uncertain");
});
test("raw METAR metres win over mile conversion", () => {
  assert.equal(metarVisibilityM("VIDP 141200Z 00000KT 3500 BR SCT020 18/16 Q1015"), 3500);
  assert.equal(metarVisibilityM("VIDP 141200Z 00000KT 6000 HZ"), 6000);
  assert.equal(metarVisibilityM("VIDP 141200Z 00000KT CAVOK"), 10000);
  const del = AIRPORTS.find(a=>a.iata==="DEL")!;
  const r = parseMetar(del, { visib: 2.17, rawOb: "VIDP 141200Z 00000KT 3500 BR", reportTime: "2026-12-14T12:00:00Z" });
  assert.equal(r.visibilityM, 3500);
});
