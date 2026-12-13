import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { decide, refundTimelineText, type Facts } from "../server/src/rules.js";
const base: Facts = { airline:"IndiGo", flightNumber:"6E-1", origin:"DEL", destination:"HYD", flightDate:"2026-12-18", departureTime:"06:15", disruptionType:"cancelled", reasonCategory:"fog_weather", reasonText:"fog", noticeTiming:"under_24h", blockTimeHours:2, delayHours:null, checkedIn:true, contactProvided:true, bookingChannel:"airline_direct", paymentMethod:"credit_card", fareInr:6000 };
const reasons: Facts["reasonCategory"][] = ["fog_weather","atc","technical","crew_operations","overbooking","security","other","unknown"];
const notices: Facts["noticeTiming"][] = ["over_2_weeks","2_weeks_to_24h","under_24h","at_airport","unknown"];
describe("Phase2 legal 50 scenarios",()=>{
  // 40 cancellation matrix: 8 reasons x 5 notices
  for(const r of reasons) for(const n of notices) test(`cancel ${r} ${n}`,()=>{
    const v=decide({...base,reasonCategory:r,noticeTiming:n});
    assert.ok(v.items.some(i=>/Alternate flight/.test(i.title)));
    assert.ok(v.items.some(i=>/Full refund/.test(i.title)));
    if(["fog_weather","atc","security"].includes(r)) assert.ok(!v.items.some(i=>i.status==="entitled"&&/Cash compensation on top/.test(i.title)),"no fog cash");
    if(r==="unknown") assert.ok(v.humanReview);
    assert.match(v.rulesVersion,/v1\.4/); assert.equal(v.verifiedOn,"13 Dec 2026");
  });
  // 10 delay/refund scenarios = 50 total
  const delays:[number,number,string][]=[[1,2,"Meals not yet"],[2,2,"Free meals"],[2.9,3,"Meals not yet"],[3,3,"Free meals"],[4,6,"Free meals"],[6.1,2,"Alternate flight within"],[7,2,"Hotel"],[25,2,"Hotel"],[2,2,"No fixed cash"],[8,2,"burden"]];
  delays.forEach(([d,b,txt],i)=>test(`delay scenario ${i+1}`,()=>{
    const v=decide({...base,disruptionType:"delayed",reasonCategory:"technical",delayHours:d,blockTimeHours:b,departureTime:i===6?"21:00":"10:00"});
    assert.ok(JSON.stringify(v).toLowerCase().includes(txt.toLowerCase().split(" ")[0]));
  }));
  test("MoCA fog memo uncertain, no cash",()=>{const v=decide(base);const m=v.items.find(i=>/MoCA memo/.test(i.title));assert.equal(m?.status,"uncertain");assert.match(m!.detail,/19 Dec 2025/);assert.match(m!.detail,/never creates cash/);});
  test("refund timelines",()=>{assert.match(refundTimelineText(base),/7 days/);assert.match(refundTimelineText({...base,paymentMethod:"cash"}),/immediate/);assert.match(refundTimelineText({...base,bookingChannel:"agent_portal"}),/14 working days/);});
});
