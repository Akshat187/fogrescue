import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Actions } from "../server/src/actions.js";
import { requestReset } from "../server/src/auth.js";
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
    assert.equal(save.r.status,200); const caseId=save.j.result.id; const caseToken=save.j.result.accessToken;
    assert.ok(caseToken);
    const regB=await post("/auth/register",{name:"B",email:"b@test.in",password:"password123"});
    const cookieB=regB.cookie.split(";")[0]!;
    const listB=await post("/actions",{action:"listCases",args:{accessTokens:[]}},cookieB);
    assert.equal(listB.j.result.cases.length,0);
    const openB=await post("/actions",{action:"getCase",args:{id:caseId,accessToken:""}},cookieB);
    assert.notEqual(openB.r.status,200);
    // Regression (16 Dec 2026): the creator's browser keeps the per-case
    // token in localStorage. After A logs out and B logs in on that same
    // browser, presenting A's stored token must NOT expose A's
    // account-owned case to B — or to a logged-out guest.
    await post("/auth/logout",{},cookieA);
    for (const [label,cookie] of [["other account",cookieB],["guest",""]] as const) {
      const leakedList=await post("/actions",{action:"listCases",args:{accessTokens:[caseToken]}},cookie);
      assert.equal(leakedList.j.result.cases.length,0,`${label} must not list A's case via A's stored token`);
      const leakedOpen=await post("/actions",{action:"getCase",args:{id:caseId,accessToken:caseToken}},cookie);
      assert.notEqual(leakedOpen.r.status,200,`${label} must not open A's case via A's stored token`);
      const leakedReminders=await post("/actions",{action:"getReminders",args:{accessTokens:[caseToken]}},cookie);
      assert.equal(leakedReminders.j.result.reminders.length,0,`${label} must not see A's reminders`);
      const leakedDashboard=await post("/actions",{action:"getDashboard",args:{accessTokens:[caseToken]}},cookie);
      assert.equal(leakedDashboard.j.result.totalCases,0,`${label} dashboard must not count A's case`);
      const leakedUpdate=await post("/actions",{action:"updateCaseStatus",args:{id:caseId,accessToken:caseToken,status:"sent",note:"",date:""}},cookie);
      assert.notEqual(leakedUpdate.r.status,200,`${label} must not mutate A's case`);
    }
    // A can still use the case after logging back in, with or without token.
    const loginA=await post("/auth/login",{email:"a@test.in",password:"password123"});
    const cookieA2=loginA.cookie.split(";")[0]!;
    const listA=await post("/actions",{action:"listCases",args:{accessTokens:[caseToken]}},cookieA2);
    assert.equal(listA.j.result.cases.length,1);
    const openA=await post("/actions",{action:"getCase",args:{id:caseId,accessToken:caseToken}},cookieA2);
    assert.equal(openA.r.status,200);
    // Legacy guest cases (no account owner) still open with their token.
    const legacy=db.sqlite.prepare("INSERT INTO cases (title, access_token, owner_id, created_at, updated_at) VALUES (?,?,?,?,?)")
      .run("Legacy guest case","legacy-guest-token",null,Date.now(),Date.now());
    const legacyList=await post("/actions",{action:"listCases",args:{accessTokens:["legacy-guest-token"]}});
    assert.equal(legacyList.j.result.cases.length,1);
    assert.equal(legacyList.j.result.cases[0].id,Number(legacy.lastInsertRowid));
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

test("auth mail gate: production unconfigured/partial fail closed, configured honest, existing token redeemable", async () => {
  const dir=mkdtempSync(join(tmpdir(),"fr-auth-mail-")); const db=createDatabase(join(dir,"t.db"));
  const server=createFogRescueServer(db); await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
  const base=`http://127.0.0.1:${(server.address() as any).port}`;
  const post=async(path:string,body:any)=>{const r=await fetch(base+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});return{r,j:await r.json() as any};};
  const mailKeys=["NODE_ENV","FOGRESCUE_RESEND_API_KEY","FOGRESCUE_MAIL_FROM","FOGRESCUE_PUBLIC_URL"] as const;
  const saved=Object.fromEntries(mailKeys.map(k=>[k,process.env[k]]));
  const setEnv=(env:Record<string,string|undefined>)=>{for(const k of mailKeys){if(env[k]===undefined)delete process.env[k];else process.env[k]=env[k];}};
  const resetRows=()=>(db.sqlite.prepare("SELECT COUNT(*) AS n FROM password_resets").get() as any).n as number;
  try{
    // Dev (non-production): register + dev reset token preserved.
    setEnv({});
    assert.equal((await post("/auth/register",{name:"A",email:"a@test.in",password:"password123"})).r.status,200);
    const devForgot=await post("/auth/forgot",{email:"a@test.in"});
    assert.ok(devForgot.j.devResetToken); assert.match(devForgot.j.message,/will try to email/);
    assert.equal(resetRows(),1);
    // Production, mail unconfigured: public config boolean only.
    setEnv({NODE_ENV:"production"});
    const cfg:any=await dispatchAction(Actions,createActionContext(db),"getPublicConfig",{});
    assert.deepEqual(Object.keys(cfg).sort(),["mailConfigured","turnstileSiteKey"]);
    assert.equal(cfg.mailConfigured,false);
    // Register rejected at API, no user created; login still works.
    const reg=await post("/auth/register",{name:"B",email:"b@test.in",password:"password123"});
    assert.equal(reg.r.status,503); assert.match(reg.j.error,/New accounts are paused/);
    assert.equal((db.sqlite.prepare("SELECT COUNT(*) AS n FROM users WHERE email='b@test.in'").get() as any).n,0);
    assert.equal((await post("/auth/login",{email:"a@test.in",password:"password123"})).r.status,200);
    // Forgot: enumeration-safe identical response, no new token rows.
    const forgotExisting=await post("/auth/forgot",{email:"a@test.in"});
    const forgotMissing=await post("/auth/forgot",{email:"nobody@test.in"});
    assert.equal(forgotExisting.r.status,200); assert.deepEqual(forgotExisting.j,forgotMissing.j);
    assert.match(forgotExisting.j.message,/not available right now/);
    assert.equal(forgotExisting.j.devResetToken,undefined);
    assert.equal(resetRows(),1);
    // Existing valid token still redeemable; single-use + sessions invalidated.
    assert.equal((await post("/auth/reset",{token:devForgot.j.devResetToken,password:"newpassword123"})).r.status,200);
    assert.equal((await post("/auth/reset",{token:devForgot.j.devResetToken,password:"anotherpassword123"})).r.status,400);
    assert.equal((await post("/auth/login",{email:"a@test.in",password:"newpassword123"})).r.status,200);
    // Partial config is also fail-closed.
    setEnv({NODE_ENV:"production",FOGRESCUE_MAIL_FROM:"FogRescue <reset@example.in>"});
    const cfgPartial:any=await dispatchAction(Actions,createActionContext(db),"getPublicConfig",{});
    assert.equal(cfgPartial.mailConfigured,false);
    assert.equal((await post("/auth/register",{name:"B",email:"b@test.in",password:"password123"})).r.status,503);
    assert.match((await post("/auth/forgot",{email:"a@test.in"})).j.message,/not available right now/);
    assert.equal(resetRows(),1);
    // Configured: registration enabled again in production.
    const configuredEnv={NODE_ENV:"production",FOGRESCUE_RESEND_API_KEY:"test-key",FOGRESCUE_MAIL_FROM:"FogRescue <reset@example.in>",FOGRESCUE_PUBLIC_URL:"https://fogrescue.example.in"};
    setEnv(configuredEnv);
    const cfgOn:any=await dispatchAction(Actions,createActionContext(db),"getPublicConfig",{});
    assert.equal(cfgOn.mailConfigured,true);
    assert.equal((await post("/auth/register",{name:"B",email:"b@test.in",password:"password123"})).r.status,200);
    // Configured forgot (mocked provider): honest delayed/fail wording,
    // token row created, never disclosed in production — on success or failure.
    const sent=await requestReset(db.sqlite,{email:"a@test.in"},{env:configuredEnv as NodeJS.ProcessEnv,fetchFn:async()=>new Response("{}",{status:200}),warn:()=>{}});
    assert.match(sent.message,/will try to email/); assert.match(sent.message,/delayed or fail/);
    assert.equal(sent.devResetToken,undefined); assert.equal(resetRows(),2);
    const failed=await requestReset(db.sqlite,{email:"a@test.in"},{env:configuredEnv as NodeJS.ProcessEnv,fetchFn:async()=>new Response("no",{status:500}),warn:()=>{}});
    assert.equal(failed.message,sent.message); assert.equal(failed.devResetToken,undefined);
    const missing=await requestReset(db.sqlite,{email:"nobody@test.in"},{env:configuredEnv as NodeJS.ProcessEnv,fetchFn:async()=>new Response("{}",{status:200}),warn:()=>{}});
    assert.equal(missing.message,sent.message);
  }finally{
    setEnv(saved as Record<string,string|undefined>);
    await new Promise<void>((res,rej)=>server.close(e=>e?rej(e):res()));rmSync(dir,{recursive:true,force:true});
  }
});
test("auth mail gate: production unconfigured 503s still consume register_ip limit (10x503 then 429, no account)", async () => {
  const dir=mkdtempSync(join(tmpdir(),"fr-auth-mail-rl-")); const db=createDatabase(join(dir,"t.db"));
  const server=createFogRescueServer(db); await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
  const base=`http://127.0.0.1:${(server.address() as any).port}`;
  const mailKeys=["NODE_ENV","FOGRESCUE_RESEND_API_KEY","FOGRESCUE_MAIL_FROM","FOGRESCUE_PUBLIC_URL"] as const;
  const saved=Object.fromEntries(mailKeys.map(k=>[k,process.env[k]]));
  try{
    for(const k of mailKeys) delete process.env[k];
    process.env.NODE_ENV="production";
    // registerPerIp limit is 10/hour (server/src/ratelimit.ts): the first
    // 10 attempts from this IP get the honest 503, the 11th is limited.
    for(let i=0;i<10;i++){
      const r=await fetch(base+"/auth/register",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:"B",email:"b@test.in",password:"password123"})});
      assert.equal(r.status,503,`attempt ${i+1}`); await r.json();
    }
    const limited=await fetch(base+"/auth/register",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({name:"B",email:"b@test.in",password:"password123"})});
    assert.equal(limited.status,429); await limited.json();
    assert.equal((db.sqlite.prepare("SELECT COUNT(*) AS n FROM users").get() as any).n,0);
  }finally{
    for(const k of mailKeys){if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];}
    await new Promise<void>((res,rej)=>server.close(e=>e?rej(e):res()));rmSync(dir,{recursive:true,force:true});
  }
});
