import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { claimLetter, consistencyIssues, decide, type Facts } from "../server/src/rules.ts";
const base: Facts = { airline:"IndiGo",flightNumber:"6E-1",origin:"DEL",destination:"HYD",flightDate:"2026-12-10",departureTime:"06:15",disruptionType:"cancelled",reasonCategory:"fog_weather",reasonText:"fog",noticeTiming:"under_24h",blockTimeHours:2,delayHours:null,checkedIn:true,contactProvided:true,bookingChannel:"airline_direct",paymentMethod:"credit_card",fareInr:4500,downgraded:false,ticketCostInr:null };
const read=(p:string)=>readFileSync(new URL(p,import.meta.url),"utf8");

test("consistency: contradictory facts flagged, letter preview-only", () => {
  const f = {...base, origin:"DEL", destination:"del"};
  const v = decide(f, "2026-12-15");
  assert.equal(v.consistency.status, "needs_information");
  assert.ok(v.consistency.issues.some(i=>/same/.test(i)));
  const letter = claimLetter(f, v, {passengerName:"A",pnr:"ABC123",contactEmail:"a@b.c",evidenceText:""});
  assert.match(letter, /PREVIEW ONLY/);
  assert.ok(!/1\. Alternate flight/.test(letter));
  assert.ok(consistencyIssues({...base, flightDate:"2026-02-30"}, "2026-12-15").length > 0);
});

test("matrix: disruption x cause x notice never breaks invariants", () => {
  const disruptions = ["cancelled","delayed","denied_boarding"] as const;
  const causes = ["fog_weather","atc","technical","crew_operations","overbooking","security","other","unknown"] as const;
  const notices = ["over_2_weeks","2_weeks_to_24h","under_24h","at_airport","unknown"] as const;
  let n = 0;
  for (const disruptionType of disruptions) for (const reasonCategory of causes) for (const noticeTiming of notices)
    for (const downgraded of [false, true]) for (const contactProvided of [true, false, null]) {
      const f: Facts = {...base, disruptionType, reasonCategory, noticeTiming, downgraded, contactProvided,
        delayHours: disruptionType==="delayed" ? 7 : null, ticketCostInr: downgraded ? 20000 : null};
      const v = decide(f, "2026-12-15"); n++;
      const titles = v.items.map(i=>i.title);
      assert.equal(new Set(titles).size, titles.length, `duplicate titles ${disruptionType}/${reasonCategory}`);
      if (reasonCategory==="fog_weather" || reasonCategory==="unknown")
        assert.ok(!v.items.some(i=>i.status==="entitled" && /Cash compensation on top/.test(i.title)), `fog/unknown cash entitled ${disruptionType}/${noticeTiming}`);
      if (disruptionType==="denied_boarding" && downgraded)
        assert.equal(v.items.find(i=>/downgrade/i.test(i.title))?.status, "uncertain");
      const letter = claimLetter(f, v, {passengerName:"A",pnr:"ABC123",contactEmail:"",evidenceText:""});
      if (v.consistency.status==="needs_information") assert.match(letter, /PREVIEW ONLY/);
      else for (const i of v.items.filter(x=>x.status!=="entitled"))
        assert.ok(!letter.includes(`. ${i.title} —`), `letter demands non-entitled ${i.title}`);
    }
  assert.equal(n, 3*8*5*2*3);
});

test("review3 UI: mask, DD/MM/YYYY, progressive, weather feed, rights filters, trust", () => {
  const app = read("../client/src/App.tsx");
  const delayed = read("../client/src/Delayed.tsx");
  assert.match(app, /maskIdentifiers/);
  assert.match(app, /Identifiers masked on screen/);
  assert.match(app, /Copy letter with real details/);
  assert.match(app, /parseDdMmYyyy/);
  assert.match(app, /We read this as/);
  assert.doesNotMatch(app, /type="date"/);
  assert.doesNotMatch(delayed, /type="date"/);
  assert.match(delayed, /DD\/MM\/YYYY/);
  assert.match(app, /Add optional details/);
  assert.match(app, /fogrescue-check-draft/);
  assert.match(app, /Feed status:/);
  assert.match(app, /data-unavailable/);
  assert.match(app, /Rights contents/);
  assert.match(app, /deterministic DGCA rules table/);
  assert.match(app, /Report a wrong rule here/);
  assert.match(app, /Export and delete-account controls live only in Account/);
  assert.doesNotMatch(app, /#e0f2fe|#0d1b2e/);
  assert.doesNotMatch(delayed, /#0d1b2e/);
});
