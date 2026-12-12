import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { Actions } from "../server/src/actions.js";
import { createFogRescueServer } from "../server/src/index.js";
import { createActionContext, createDatabase, dispatchAction } from "../server/src/runtime.js";

const sample =
  "Dear Passenger, we regret to inform you that your IndiGo flight 6E-2134 from Delhi (DEL) to Hyderabad (HYD) on 18 Dec 2026, departing 06:15, has been cancelled due to low visibility / fog at Delhi. PNR: X7K2PQ. You may opt for an alternate flight or a full refund through Manage Booking.";

test("standalone actions extract, decide, save, analyse, and delete a case", async () => {
  const dir = mkdtempSync(join(tmpdir(), "fogrescue-test-"));
  const database = createDatabase(join(dir, "test.db"));
  const context = createActionContext(database);
  try {
    const extracted = (await dispatchAction(Actions, context, "extractEvidence", { text: sample })) as any;
    assert.equal(extracted.airline, "IndiGo");
    assert.equal(extracted.flightNumber, "6E-2134");
    assert.equal(extracted.origin, "Delhi (DEL)");
    assert.equal(extracted.destination, "Hyderabad (HYD)");
    assert.equal(extracted.flightDate, "2026-12-18");
    assert.equal(extracted.departureTime, "06:15");
    assert.equal(extracted.pnr, "X7K2PQ");
    assert.equal(extracted.reasonCategory, "fog_weather");

    const facts = {
      airline: extracted.airline,
      flightNumber: extracted.flightNumber,
      origin: extracted.origin,
      destination: extracted.destination,
      flightDate: extracted.flightDate,
      departureTime: extracted.departureTime,
      disruptionType: "cancelled",
      reasonCategory: "fog_weather",
      reasonText: "low visibility / fog",
      noticeTiming: "under_24h",
      blockTimeHours: 2.2,
      delayHours: null,
      checkedIn: null,
      contactProvided: true,
      bookingChannel: "airline_direct",
      paymentMethod: "credit_card",
      fareInr: 4500,
    };
    const checked = (await dispatchAction(Actions, context, "checkRights", {
      ...facts,
      evidenceText: sample,
      pnr: extracted.pnr,
    })) as any;
    assert.match(checked.verdict.headline, /compensation/i);
    assert.equal(checked.verdict.extraordinary, true);

    const created = (await dispatchAction(Actions, context, "createCase", {
      ...facts,
      evidenceText: sample,
      pnr: extracted.pnr,
      passengerName: "Test Passenger",
      contactEmail: "test@example.com",
    })) as any;
    assert.equal(typeof created.id, "number");

    const listed = (await dispatchAction(Actions, context, "listCases", { accessTokens: [created.accessToken] })) as any;
    assert.equal(listed.cases.length, 1);
    assert.match(listed.cases[0].pnrMasked, /^X7/);
    assert.doesNotMatch(listed.cases[0].pnrMasked, /K2PQ/);

    const detail = (await dispatchAction(Actions, context, "getCase", { id: created.id, accessToken: created.accessToken })) as any;
    assert.doesNotMatch(detail.pnrMasked, /K2PQ/);
    await assert.rejects(() => dispatchAction(Actions, context, "getCase", { id: created.id, accessToken: "wrong-token" }));
    assert.match(detail.claimLetter, /DGCA|CAR Part IV/);

    const analysis = (await dispatchAction(Actions, context, "analyseReply", {
      id: created.id,
      accessToken: created.accessToken,
      replyText: "We regret the inconvenience. As per policy, no refund will be provided for weather disruption.",
    })) as any;
    assert.equal(analysis.assessment, "rejected");
    assert.ok(analysis.gaps.length > 0);
    assert.match(analysis.followUpDraft, /extraordinary circumstance/);

    const pack = (await dispatchAction(Actions, context, "airSewaPack", { id: created.id, accessToken: created.accessToken })) as any;
    assert.match(pack.filename, /airsewa-pack/);
    assert.match(pack.content, /AirSewa/);

    const deleted = (await dispatchAction(Actions, context, "deleteCase", { id: created.id, accessToken: created.accessToken })) as any;
    assert.deepEqual(deleted, { ok: true });
    const afterDelete = (await dispatchAction(Actions, context, "listCases", { accessTokens: [created.accessToken] })) as any;
    assert.equal(afterDelete.cases.length, 0);
  } finally {
    database.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("standalone HTTP server exposes health and actions", async () => {
  const dir = mkdtempSync(join(tmpdir(), "fogrescue-http-test-"));
  const database = createDatabase(join(dir, "test.db"));
  const server = createFogRescueServer(database);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const base = `http://127.0.0.1:${address.port}`;
    const health = await fetch(`${base}/healthz`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true });

    const response = await fetch(`${base}/actions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "listCases", args: {} }),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { result: { cases: [] } });
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    rmSync(dir, { recursive: true, force: true });
  }
});
