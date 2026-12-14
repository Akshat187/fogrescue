import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

test("warm alabaster: no blue background, warm obsidian rail, amber accent", () => {
  const css = read("../client/src/theme.css");
  const warm = css.slice(css.indexOf("Warm Alabaster round"));
  assert.match(warm, /--bg:#f6f5f1/);
  assert.match(warm, /--midnight:#1c1b18/);
  assert.match(warm, /--text:#1c1917/);
  assert.match(warm, /\.desktop-rail\{background:linear-gradient\(180deg,#1c1b18,#26221d\)/);
  assert.doesNotMatch(warm, /#050d1d|#0a1f3d|#22d3ee/);
  const app = read("../client/src/App.tsx");
  assert.doesNotMatch(app, /\b(slate|cyan|sky|blue)-\d+/);
  const hero = read("../client/src/assets/fog-runway-hero.svg");
  assert.doesNotMatch(hero, /#0a1a30|#27435f|#7fa8cc/);
});

test("review fixes: scenario not preselected, route titles, identity prefill", () => {
  const app = read("../client/src/App.tsx");
  assert.match(app, /value=\{scenarioChosen \? facts\.disruptionType : null\}/);
  assert.match(app, /document\.title = titles\[view\]/);
  assert.match(app, /setName\(\(n\) => n \|\| u\.name/);
  assert.match(app, /saved case/);
  assert.doesNotMatch(app, /<BackBar label=\{view\}/);
});
