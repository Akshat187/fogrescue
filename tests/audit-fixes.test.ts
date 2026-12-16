import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sanitizeExtracted } from "../server/src/actions";

// Live-audit regressions (16 Dec 2026).
describe("live audit fixes", () => {
  it("impossible extracted date is dropped, never rolled over", () => {
    assert.equal(sanitizeExtracted({ flightDate: "2026-02-31" } as any).flightDate, null);
    assert.equal(sanitizeExtracted({ flightDate: "2026-02-28" } as any).flightDate, "2026-02-28");
    assert.equal(sanitizeExtracted({ flightDate: "2024-02-29" } as any).flightDate, "2024-02-29");
  });
  it("DGCA link points to dgca.gov.in, not an airline PDF", () => {
    const app = readFileSync("client/src/App.tsx", "utf8");
    assert.ok(app.includes("dgca.gov.in"), "dgca.gov.in");
    assert.ok(!app.includes("goindigo.in/content/dam"));
  });
  it("no env-var names in passenger-facing server messages", () => {
    for (const f of ["server/src/intelligence.ts", "server/src/turnstile.ts"]) {
      const src = readFileSync(f, "utf8");
      const messages = src.split("\n").filter((l) => /message:|note:|throw new Error/.test(l)).join("\n");
      assert.doesNotMatch(messages, /FOGRESCUE_[A-Z_]+/);
    }
  });
  it("unknown routes render a real 404 and server returns 404 status", () => {
    const app = readFileSync("client/src/App.tsx", "utf8");
    assert.ok(app.includes("This page was not found"), "This page was not found");
    const server = readFileSync("server/src/index.ts", "utf8");
    assert.ok(server.includes("KNOWN_ROUTES"), "KNOWN_ROUTES");
    assert.ok(server.includes("known || isFile ? 200 : 404"), "known || isFile ? 200 : 404");
  });
  it("WhatsApp share has a wa.me text fallback and honest cancel handling", () => {
    const app = readFileSync("client/src/App.tsx", "utf8");
    assert.ok(app.includes("https://wa.me/?text="));
    assert.ok(app.includes('e.name === "AbortError"'));
  });
  it("dashboard splits account vs guest case counts", () => {
    const actions = readFileSync("server/src/actions.ts", "utf8");
    assert.ok(actions.includes("accountCases"), "accountCases");
    assert.ok(actions.includes("guestCases"), "guestCases");
  });
});
