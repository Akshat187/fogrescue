import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildBrandedPdf, wrapLines } from "../client/src/pdf.ts";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("branded PDF: real PDF bytes, branding, multi-page, escaped text", () => {
  const body = Array.from({ length: 120 }, (_, i) => `Line ${i} refund Rs. 5,000 (clause 3.3.2) \\ test`).join("\n");
  const pdf = buildBrandedPdf("AirSewa grievance pack", body);
  const text = new TextDecoder().decode(pdf);
  assert.ok(text.startsWith("%PDF-1.4"));
  assert.match(text, /FogRescue/);
  assert.match(text, /CONTROL TOWER FOR PASSENGERS/);
  assert.match(text, /Page 1 of [2-9]/);
  assert.match(text, /%%EOF$/);
  assert.ok(!text.includes(".txt"));
});

test("wrapLines wraps long lines, keeps blanks", () => {
  const lines = wrapLines("word ".repeat(40) + "\n\nshort", 40);
  assert.ok(lines.every((l) => l.length <= 40));
  assert.ok(lines.includes(""));
  assert.equal(lines[lines.length - 1], "short");
});

test("downloads are PDF, WhatsApp shares PDF file only (no wa.me text link)", () => {
  const app = read("../client/src/App.tsx");
  assert.doesNotMatch(app, /wa\.me\/\?text=/);
  assert.match(app, /sharePdf\("fogrescue-rights-report\.pdf"/);
  assert.match(app, /Share PDF on WhatsApp/);
  assert.match(app, /downloadPdf\(r\.filename, "AirSewa grievance pack"/);
  assert.match(app, /Download letter PDF/);
  assert.doesNotMatch(app, /text\/plain;charset=utf-8/);
  const actions = read("../server/src/actions.ts");
  assert.match(actions, /fogrescue-airsewa-pack-case-\$\{row\.id\}\.pdf/);
});

test("screenshot bugs: clause chips wrap, rule trace detail not in node column, minmax grids", () => {
  const css = read("../client/src/theme.css");
  assert.match(css, /\.clause-badge\{white-space:normal/);
  assert.match(css, /\.rule-trace-step\{grid-template-columns:2\.2rem minmax\(0,1fr\)\}/);
  const app = read("../client/src/App.tsx");
  assert.match(app, /lg:grid-cols-\[minmax\(0,1fr\)_minmax\(0,1\.05fr\)\]/);
  assert.match(app, /<span className="min-w-0"><strong>\{s\.label\}<\/strong>/);
});

test("login page: visible details, show password, hints", () => {
  const app = read("../client/src/App.tsx");
  assert.match(app, /What an account gives you/);
  assert.match(app, /Saved cases/);
  assert.match(app, /showPw \? "Hide" : "Show"/);
  assert.match(app, /no account needed/);
});
