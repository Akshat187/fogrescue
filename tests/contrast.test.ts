import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
test("contrast: light dashboard forces dark text tokens in both OS modes", () => {
  const css = readFileSync(new URL("../client/src/theme.css", import.meta.url), "utf8");
  const tail = css.slice(css.indexOf("Premium light dashboard"));
  assert.match(tail, /color-scheme:light/);
  assert.match(tail, /--text:#20110b/);
  assert.match(tail, /--bg:#faf6f4/);
  assert.doesNotMatch(tail, /--text:#f8f1ee/);
  const app = readFileSync(new URL("../client/src/App.tsx", import.meta.url), "utf8");
  assert.match(app, /mode === "login" \? "Log in"/);
  assert.doesNotMatch(app, /has no user accounts/);
  assert.ok(app.indexOf("<BackBar") < app.indexOf('view === "check"'), "back bar renders before check view (top)");
});
