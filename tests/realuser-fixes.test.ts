import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parsePanicText, scrubPanicText } from "../client/src/panic.ts";
import { claimLetter, decide, type Facts } from "../server/src/rules.ts";
import { scrubEvidence } from "../server/src/pii.ts";
import { analyseReplyFallback } from "../server/src/fallbacks.ts";
const read=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");
const base:Facts={airline:"IndiGo",flightNumber:"6E-2341",origin:"DEL",destination:"HYD",flightDate:"2026-12-16",departureTime:"06:15",disruptionType:"delayed",reasonCategory:"fog_weather",reasonText:"fog",noticeTiming:"unknown",blockTimeHours:2,delayHours:7,checkedIn:true,contactProvided:true,bookingChannel:"airline_direct",paymentMethod:"credit_card",fareInr:4500,downgraded:null,ticketCostInr:null,preferredOption:"refund",sectorType:"domestic"};

test("realuser: SMS name/PNR/email/phone scrubbed client and server evidence",()=>{
 const sms="Dear Akshat Bhatnagar, your IndiGo flight 6E-2341 DEL to HYD delayed due fog. PNR is X7K2PQ. Email a@example.in phone 9876543210. Basic fare + fuel charge ₹4,500.";
 const kept=scrubPanicText(sms); assert.doesNotMatch(kept,/Akshat|X7K2PQ|a@example|9876543210/);
 assert.doesNotMatch(scrubEvidence(sms,"X7K2PQ"),/Akshat|X7K2PQ|a@example|9876543210/);
 assert.equal(parsePanicText(sms,"2026-12-16").fareInr,4500);
 assert.equal(parsePanicText("total fare ₹8500 refund","2026-12-16").fareInr,null);
});
test("realuser: Hindi delay uses 3.4.2 both choices, no cancellation clause, letter asks only",()=>{
 const v=decide(base,"2026-12-16"); const hi=v.hindi.lines.join("\n");
 assert.match(hi,/3\.4\.2/); assert.doesNotMatch(hi,/3\.3\.1|रद्द उड़ान पर नकद/);
 const letter=claimLetter(base,v,{passengerName:"Asha Rao",pnr:"",contactEmail:"",evidenceText:scrubEvidence("Dear Asha Rao PNR X7K2PQ delayed"),language:"hi"});
 assert.doesNotMatch(letter,/अगला कदम|X7K2PQ/); assert.match(letter,/पूरा रिफंड/);
});
test("realuser: reply slow refund + denied meals is not resolved",()=>{
 const v=decide(base,"2026-12-16");
 const r=analyseReplyFallback("We confirm refund will be processed in 30 days. No meals will be provided. This is confirmed as per policy.",v);
 assert.notEqual(r.assessment,"resolved"); assert.ok(r.gaps.length>0);
 const good=analyseReplyFallback("Refund of ₹4,500 confirmed, reference RF123456, within 7 days. Meals voucher provided and hotel arranged.",v);
 assert.equal(good.assessment,"resolved");
});
test("realuser: letter choice, facilities honesty, date range",()=>{
 const v=decide({...base,disruptionType:"cancelled",delayHours:null,noticeTiming:"under_24h"},"2026-12-16");
 const letter=claimLetter({...base,disruptionType:"cancelled"},v,{passengerName:"Asha Rao",pnr:"",contactEmail:"",evidenceText:""});
 assert.match(letter,/FULL REFUND/); assert.doesNotMatch(letter,/facilities the CAR provides in all cases/);
 assert.ok(decide({...base,disruptionType:"cancelled",flightDate:"2028-02-29"},"2026-12-16").consistency.issues.some(i=>/more than a year/.test(i)));
});
test("realuser UI: stale/demo/source/family/map/light guards present",()=>{
 const app=read("../client/src/App.tsx"), delayed=read("../client/src/Delayed.tsx"), css=read("../client/src/theme.css");
 assert.match(app,/Facts changed — this verdict is stale/); assert.match(app,/DEMO cannot be saved/);
 assert.match(app,/You typed the flight number/); assert.match(app,/Flat 2D schematic/);
 assert.match(app,/fogrescue-map/); assert.match(delayed,/Verified just now/);
 assert.match(delayed,/could not check this link right now/); assert.match(css,/verdict-receipt span\{background:#fffdf8/);
});
