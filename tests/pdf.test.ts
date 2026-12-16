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

test("downloads are PDF, WhatsApp PDF share with wa.me text fallback (live audit)", () => {
  const app = read("../client/src/App.tsx");
  assert.match(app, /wa\.me\/\?text=/); // explicit fallback when file sharing is unavailable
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

test("cursor: pointer on all clickables, not-allowed disabled, text in inputs", () => {
  const css = read("../client/src/theme.css");
  assert.match(css, /button:not\(:disabled\),a\[href\]/);
  assert.match(css, /\[role="button"\]:not\(\[aria-disabled="true"\]\),summary,select/);
  assert.match(css, /button:disabled,\[aria-disabled="true"\]\{cursor:not-allowed\}/);
  assert.match(css, /textarea\{cursor:text\}/);
  assert.match(css, /@media\(hover:hover\)/);
});


test("3D fog map: pillar heights, label offsets avoid BOM/PNQ and BLR overlap, list fallback stays", async () => {
  const { fogPillarHeight, mapLabelOffset, projectIndia } = await import("../client/src/weather.ts");
  assert.ok(fogPillarHeight("severe") > fogPillarHeight("high"));
  assert.ok(fogPillarHeight("high") > fogPillarHeight("low"));
  const bom = projectIndia(19.0896, 72.8656), pnq = projectIndia(18.5822, 73.9197);
  const bl = mapLabelOffset("BOM"), pl = mapLabelOffset("PNQ");
  assert.equal(bl.anchor, "end"); assert.equal(pl.anchor, "start");
  assert.ok(bom.x + bl.dx < pnq.x + pl.dx - 20, "BOM/PNQ labels separated");
  assert.equal(mapLabelOffset("BLR").anchor, "end");
  const app = read("../client/src/App.tsx");
  assert.match(app, /3D fog map/);
  assert.match(app, /Switch to 2D/);
  assert.match(app, /accessible list beside the map/);
  assert.match(app, /Fog list first/);
});

test("homepage background: premium fog runway, no cartoon plane silhouette", () => {
  const svg = read("../client/src/assets/fog-runway-hero.svg");
  assert.doesNotMatch(svg, /aircraft|aeroplane|silhouette|Parked/i);
  assert.match(svg, /runway/i);
  assert.match(svg, /fog/i);
});

test("live bugs: north map labels spread, tooltip, auth pending, hero top, nav pill", async () => {
  const { fogPillarHeight, mapLabelOffset, projectIndia } = await import("../client/src/weather.ts");
  const north: Record<string,[number,number]> = { SXR:[33.9871,74.7742], ATQ:[31.7096,74.7973], IXC:[30.6735,76.7885], DEL:[28.5562,77.1], JAI:[26.8242,75.8122] };
  const boxes = Object.entries(north).map(([code,[lat,lon]]) => {
    const pt = projectIndia(lat,lon), off = mapLabelOffset(code);
    const x = pt.x + off.dx, y = pt.y - fogPillarHeight("severe") + off.dy;
    const w = 20; // ~3 chars at 8.5px
    return { code, x1: off.anchor==="end"?x-w:off.anchor==="middle"?x-w/2:x, x2: off.anchor==="end"?x:off.anchor==="middle"?x+w/2:x+w, y };
  });
  for (let i=0;i<boxes.length;i++) for (let j=i+1;j<boxes.length;j++) {
    const a=boxes[i]!, b=boxes[j]!;
    const overlap = a.x1 < b.x2 && b.x1 < a.x2 && Math.abs(a.y-b.y) < 9;
    assert.equal(overlap, false, `${a.code}/${b.code} labels overlap ${JSON.stringify([a,b])}`);
  }
  assert.equal(mapLabelOffset("ATQ").anchor, "end");
  assert.equal(mapLabelOffset("IXC").anchor, "start");
  const app = read("../client/src/App.tsx"), css = read("../client/src/theme.css");
  assert.match(app, /map-tooltip/); assert.match(app, /onMouseEnter=\{\(\)=>setHoverCode/);
  assert.match(app, /data-iata=\{e\.airport\.iata\}/); assert.match(app, /className="map-hit"/);
  assert.match(app, /authPending \? <span className="auth-pending skeleton"/);
  assert.match(app, /editorial-split/); assert.match(app, /hero-frame/); assert.match(css, /\.hero-photo\{[^}]*object-fit:cover/);
  assert.match(css, /\.nav-pill:not\(\[aria-current="page"\]\):hover/);
  assert.match(css, /\.desktop-rail nav button:not\(\[aria-current="page"\]\):hover/);
  assert.match(css, /\.weather-map-dot text,\.weather-map-dot line,\.weather-map-dot ellipse\{pointer-events:none\}/);
});
