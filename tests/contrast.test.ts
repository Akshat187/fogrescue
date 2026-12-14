import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
test("contrast: light dashboard forces dark text tokens in both OS modes", () => {
  const css = readFileSync(new URL("../client/src/theme.css", import.meta.url), "utf8");
  const tail = css.slice(css.indexOf("Premium light dashboard"));
  assert.match(tail, /color-scheme:light/);
  assert.match(tail, /--text:#0b1220/);
  assert.match(tail, /--bg:#f4f6fa/);
  assert.doesNotMatch(tail, /--text:#eef3f8/);
  const app = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /mode === "login" \? "Log in"/);
  assert.doesNotMatch(app, /has no user accounts/);
  assert.ok(app.indexOf("<BackBar") < app.indexOf('view === "check"'), "back bar renders before check view (top)");
});
