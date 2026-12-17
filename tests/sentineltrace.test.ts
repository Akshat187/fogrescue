import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { createFogRescueServer, injectSentinel } from "../server/src/index.js";
import { createDatabase } from "../server/src/runtime.js";

test("SentinelTrace well-known proof + CSP, env-driven", async () => {
  process.env.SENTINELTRACE_VERIFICATION_TOKEN = "testtoken123";
  process.env.SENTINELTRACE_SITE_ID = "site_test123";
  const dir = mkdtempSync(join(process.cwd(), ".fogrescue-test-"));
  const server = createFogRescueServer(createDatabase(join(dir, "t.db")));
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as any).port;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/.well-known/sentineltrace-verification.txt`);
    assert.equal(res.status, 200);
    assert.equal((await res.text()).trim(), "sentineltrace-site-verification=testtoken123");
    const csp = res.headers.get("content-security-policy") ?? "";
    assert.ok(csp.includes("script-src") && csp.includes("sentineltrace-api-production.up.railway.app"));
    assert.ok(csp.includes("connect-src"));
    // Direct injection check (no client dist needed in CI verify job).
    const html = injectSentinel("<html><head></head><body></body></html>");
    assert.ok(html.includes("/sentinel.js?v=1.4.1"), "versioned SDK URL cache-busts stale pre-banner SDK");
    assert.ok(html.includes('data-require-consent="true"'));
  } finally {
    server.close();
    delete process.env.SENTINELTRACE_VERIFICATION_TOKEN;
    delete process.env.SENTINELTRACE_SITE_ID;
    rmSync(dir, { recursive: true, force: true });
  }
});
