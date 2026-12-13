import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Actions } from "../server/src/actions.js";
import { createFogRescueServer } from "../server/src/index.js";
import { createActionContext, createDatabase, dispatchAction } from "../server/src/runtime.js";
const facts={airline:"IndiGo",flightNumber:"6E-1",origin:"DEL",destination:"HYD",flightDate:"2026-12-18",departureTime:"",disruptionType:"cancelled",reasonCategory:"fog_weather",reasonText:"fog",noticeTiming:"under_24h",blockTimeHours:2,delayHours:null,checkedIn:null,contactProvided:null,bookingChannel:"airline_direct",paymentMethod:"credit_card",fareInr:5000};
test("auth: register/login cookie, ownership isolation, guest cannot save, forgot/reset", async () => {
  const dir=mkdtempSync(join(tmpdir(),"fr-auth-")); const db=createDatabase(join(dir,"t.db"));
  const server=createFogRescueServer(db); await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
  const base=`http://127.0.0.1:${(server.address() as any).port}`;
  const post=async(path:string,body:any,cookie="")=>{const r=await fetch(base+path,{method:"POST",headers:{"content-type":"application/json",cookie},body:JSON.stringify(body)});return{r,j:await r.json() as any,cookie:r.headers.get("set-cookie")??""};};
  try{
    const reg=await post("/auth/register",{name:"A",email:"a@test.in",password:"password123"});
    assert.equal(reg.r.status,200); assert.match(reg.cookie,/HttpOnly/); assert.match(reg.cookie,/SameSite=Lax/);
    const cookieA=reg.cookie.split(";")[0]!;
    assert.equal((await post("/auth/register",{name:"A",email:"a@test.in",password:"password123"})).r.status,400);
    assert.equal((await post("/auth/login",{email:"a@test.in",password:"wrong"})).r.status,400);
    const me=await fetch(base+"/auth/me",{headers:{cookie:cookieA}}); assert.equal(((await me.json()) as any).user.email,"a@test.in");
    // guest checker public, guest save refused
    const guest=createActionContext(db);
    assert.ok(await dispatchAction(Actions,guest,"checkRights",facts));
    await assert.rejects(()=>dispatchAction(Actions,guest,"createCase",{...facts,evidenceText:"",pnr:"",passengerName:"",contactEmail:""}),/log in/);
    // A saves via HTTP cookie, B cannot list/open
    const save=await post("/actions",{action:"createCase",args:{...facts,evidenceText:"",pnr:"",passengerName:"A",contactEmail:""}},cookieA);
    assert.equal(save.r.status,200); const caseId=save.j.result.id;
    const regB=await post("/auth/register",{name:"B",email:"b@test.in",password:"password123"});
    const cookieB=regB.cookie.split(";")[0]!;
    const listB=await post("/actions",{action:"listCases",args:{accessTokens:[]}},cookieB);
    assert.equal(listB.j.result.cases.length,0);
    const openB=await post("/actions",{action:"getCase",args:{id:caseId,accessToken:""}},cookieB);
    assert.notEqual(openB.r.status,200);
    const listA=await post("/actions",{action:"listCases",args:{accessTokens:[]}},cookieA);
    assert.equal(listA.j.result.cases.length,1);
    // forgot/reset (dev token, NODE_ENV not production in tests)
    const forgot=await post("/auth/forgot",{email:"a@test.in"});
    assert.ok(forgot.j.devResetToken);
    assert.equal((await post("/auth/reset",{token:forgot.j.devResetToken,password:"newpassword123"})).r.status,200);
    assert.equal((await post("/auth/login",{email:"a@test.in",password:"newpassword123"})).r.status,200);
    // security headers + minimal healthz
    const h=await fetch(base+"/healthz"); assert.deepEqual(await h.json(),{ok:true});
    assert.equal(h.headers.get("x-frame-options"),"DENY");
    assert.match(h.headers.get("content-security-policy")??"",/frame-ancestors 'none'/);
  }finally{await new Promise<void>((res,rej)=>server.close(e=>e?rej(e):res()));rmSync(dir,{recursive:true,force:true});}
});
