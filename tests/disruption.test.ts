import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { familyEtaMessage, rebookingOptions, scrubShareText, whatsappShareUrl } from "../server/src/disruption.ts";

test("rebooking: official links only, availability unknown, no price", () => {
  const { options, disclaimer } = rebookingOptions("IndiGo");
  assert.ok(options.length >= 2);
  for (const o of options) {
    assert.equal(o.seatAvailability, "unknown");
    assert.equal(o.priceInr, null);
    assert.match(o.url, /^https:\/\/(www\.)?goindigo\.in/);
  }
  assert.match(disclaimer, /cannot see live seat inventory/);
  const unknown = rebookingOptions("Some Unknown Airline");
  assert.ok(!unknown.options.some((o) => /goindigo|airindia\.com/.test(o.url)), "no invented airline link");
});

test("family ETA: no PNR ever, honest unavailable ETA, user-send WhatsApp link", () => {
  const { message, etaAvailable } = familyEtaMessage({
    familyName: "Maa PNR X7K2PQ", airline: "IndiGo", flightNumber: "6E2134",
    origin: "DEL", destination: "HYD", etaText: null, statusText: "Delayed",
  });
  assert.equal(etaAvailable, false);
  assert.doesNotMatch(message, /X7K2PQ/);
  assert.match(message, /not confirmed yet/);
  const withEta = familyEtaMessage({ flightNumber: "6E2134", origin: "DEL", destination: "HYD", etaText: "1:05 PM today" });
  assert.equal(withEta.etaAvailable, true);
  assert.match(withEta.message, /1:05 PM/);
  assert.match(whatsappShareUrl(withEta.message), /^https:\/\/wa\.me\/\?text=/);
  assert.doesNotMatch(scrubShareText("my pnr: ABC123 ok"), /ABC123/);
});

test("delayed page wired: route, nav, dashboard priority, no PNR field", () => {
  const app = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
  const page = readFileSync(new URL("../client/src/Delayed.tsx", import.meta.url), "utf8");
  assert.match(app, /"delayed"/);
  assert.match(app, /My flight is delayed/);
  assert.match(app, /Urgent travel first/);
  assert.match(page, /Seat availability/);
  assert.match(page, /unknown/);
  assert.match(page, /Tell my family my ETA/);
  assert.doesNotMatch(page, /aria-label="PNR"/);
  const actions = readFileSync(new URL("../server/src/actions.ts", import.meta.url), "utf8");
  const block = actions.slice(actions.indexOf("winterDisruption"), actions.indexOf("listNotifications"));
  assert.doesNotMatch(block, /pnr:/i);
  assert.match(block, /decide\(facts\)/);
});
