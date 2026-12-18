import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// P1/P2 error-state fixes (18 Dec 2026, external review audit): the
// review was partly stale, but notifications had no error state at all
// (a failed load falsely showed "No notifications yet"), several errors
// had no retry, long fields had no character counts, and mark-read /
// note-add waited on the server with no rollback story.
const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const app = read("../client/src/App.tsx");
const dashboard = read("../client/src/Dashboard.tsx");

test("notifications: skeleton loading, error+retry, never false empty", () => {
  const panel = app.slice(app.indexOf("function NotificationsPanel"), app.indexOf("function WeatherPage"));
  assert.match(panel, /aria-label="Loading notifications"/);
  assert.match(panel, /className="skeleton h-14"/);
  assert.match(panel, /Could not load notifications\. This does not mean you have none/);
  assert.match(panel, /role="alert"/);
  // Empty state is reachable only after the error branch.
  assert.ok(panel.indexOf("q.isError&&!q.data") < panel.indexOf("No notifications yet"));
  assert.doesNotMatch(panel, />Loading…</);
});

test("notifications: mark-all-read is optimistic with rollback + error", () => {
  const panel = app.slice(app.indexOf("function NotificationsPanel"), app.indexOf("function WeatherPage"));
  assert.match(panel, /onMutate:async\(\)=>\{/);
  assert.match(panel, /cancelQueries\(\{queryKey:\["notifications"\]\}\)/);
  assert.match(panel, /unread:0,notifications:previous\.notifications\.map\(n=>\(\{\.\.\.n,read:true\}\)\)/);
  assert.match(panel, /if\(ctx\?\.previous\)qc\.setQueryData\(\["notifications"\],ctx\.previous\)/);
  assert.match(panel, /Could not mark notifications read/);
});

test("retry buttons: account cases, cases list, dashboard errors keep role=alert", () => {
  assert.match(app, /Could not load your cases\. Nothing was changed/);
  assert.match(app, /onClick=\{\(\)=>void cases\.refetch\(\)\}/);
  assert.match(app, /Your saved cases are not deleted — please try again/);
  assert.match(app, /onClick=\{\(\) => void q\.refetch\(\)\}/);
  // Cases list must not show the empty state when the load failed.
  assert.match(app, /!q\.isPending && !q\.error && cases\.length === 0/);
  assert.match(dashboard, /Dashboard could not be loaded\. Your cases are safe/);
  assert.match(dashboard, /onClick=\{\(\) => void q\.refetch\(\)\}/);
  assert.match(dashboard, /role="alert"/);
});

test("case tokens memoized once per mount, not re-read per query/render", () => {
  const memo = app.match(/useMemo\(\(\) ?=> ?Object\.values\(loadCaseTokens\(\)\), ?\[\]\)/g) ?? [];
  assert.equal(memo.length, 4); // account, app root, cases list, case view
  assert.doesNotMatch(app, /accessTokens: Object\.values\(loadCaseTokens\(\)\)/);
  assert.doesNotMatch(app, /accessTokens=\{Object\.values\(loadCaseTokens\(\)\)\}/);
});

test("character counts on evidence 4000, letter 12000, reply 3000", () => {
  assert.match(app, /<CharCount value=\{evidence\} max=\{4000\} \/>/);
  assert.match(app, /<CharCount value=\{letterText\} max=\{12000\} \/>/);
  assert.match(app, /<CharCount value=\{reply\} max=\{3000\} \/>/);
  assert.match(app, /characters used/);
});

test("delete-account success banner with backup caveat, dismissible", () => {
  assert.match(app, /accountDeleted/);
  assert.match(app, /Your FogRescue account and its saved cases have been deleted from the live database/);
  assert.match(app, /Encrypted backups taken earlier may retain a copy until they rotate or expire/);
  assert.match(app, /Dismiss account deleted message/);
  assert.match(app, /setAccountDeleted\(true\)/);
});

test("note-add optimistic with rollback, typed note kept on failure", () => {
  const note = app.slice(app.indexOf("const addNote"), app.indexOf("const pack"));
  assert.match(note, /onMutate: async \(\) => \{/);
  assert.match(note, /cancelQueries\(\{ queryKey: \["case", id\] \}\)/);
  assert.match(note, /events: \[\.\.\.previous\.events/);
  assert.match(note, /if \(ctx\?\.previous\) qc\.setQueryData\(\["case", id\], ctx\.previous\)/);
  // Form clears only on success, so a failed note is never lost.
  assert.ok(note.indexOf("onSuccess") < note.indexOf('setNoteTitle("")'));
});
