import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { buildSha, createFogRescueServer, injectSentinel, sentinelIntegrity, sentinelOrigin, SENTINEL_PROD_INTEGRITY, SENTINEL_PROD_ORIGIN } from "../server/src/index.js";
import { createDatabase } from "../server/src/runtime.js";

const HTML = "<html><head></head><body></body></html>";
const ENV_KEYS = [
  "SENTINELTRACE_ORIGIN",
  "SENTINELTRACE_SITE_ID",
  "SENTINELTRACE_VERIFICATION_TOKEN",
  "SENTINELTRACE_TEST_SCRIPT_INTEGRITY",
  "FOGRESCUE_BUILD_SHA",
] as const;

function clearEnv(): void {
  for (const key of ENV_KEYS) delete process.env[key];
}

test("SentinelTrace origin: absent or invalid fails closed, no script", () => {
  clearEnv();
  process.env.SENTINELTRACE_SITE_ID = "site_test123";
  try {
    // Absent origin: no script even with a site id.
    assert.equal(sentinelOrigin(), null);
    assert.ok(!injectSentinel(HTML).includes("sentinel.js"));

    const invalid = [
      "http://sentineltrace.example.com", // HTTP rejected
      "https://sentineltrace.example.com/some/path", // path rejected
      "https://sentineltrace.example.com/?x=1", // query rejected
      "https://sentineltrace.example.com/#frag", // fragment rejected
      "https://sentineltrace.example.com?", // empty query delimiter rejected
      "https://sentineltrace.example.com#", // empty fragment delimiter rejected
      "https://sentineltrace.example.com//", // more than one trailing slash rejected
      "https://sentineltrace.example.com/.", // dot path normalising to "/" rejected
      "https://user:pass@sentineltrace.example.com", // credentials rejected
      "not a url", // malformed
      "sentineltrace.example.com", // missing scheme
      "javascript:alert(1)", // wrong scheme
      "https://", // no host
    ];
    for (const value of invalid) {
      process.env.SENTINELTRACE_ORIGIN = value;
      assert.equal(sentinelOrigin(), null, `rejected: ${value}`);
      assert.ok(!injectSentinel(HTML).includes("sentinel.js"), `no script for: ${value}`);
    }
  } finally {
    clearEnv();
  }
});

test("SentinelTrace origin: valid HTTPS origin injects config only, no script fetch", () => {
  clearEnv();
  process.env.SENTINELTRACE_ORIGIN = "https://sentineltrace.example.com";
  process.env.SENTINELTRACE_SITE_ID = "site_test123";
  process.env.SENTINELTRACE_TEST_SCRIPT_INTEGRITY = "sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
  try {
    assert.equal(sentinelOrigin(), "https://sentineltrace.example.com");
    const html = injectSentinel(HTML);
    // P0-5: server HTML must never fetch sentinel.js before consent.
    assert.ok(!html.includes("sentinel.js"), "no sentinel.js URL in server HTML");
    assert.ok(!html.includes("<script"), "no script tag injected");
    assert.ok(
      html.includes('<meta name="fogrescue-sentinel-origin" content="https://sentineltrace.example.com" />'),
      "public origin config for the consent-gated client loader",
    );
    assert.ok(html.includes('<meta name="fogrescue-sentinel-site-id" content="site_test123" />'));

    // Trailing slash normalises to the bare origin.
    process.env.SENTINELTRACE_ORIGIN = "https://sentineltrace.example.com/";
    assert.equal(sentinelOrigin(), "https://sentineltrace.example.com");
  } finally {
    clearEnv();
  }
});

test("SentinelTrace well-known proof + CSP uses the same env origin", async () => {
  clearEnv();
  process.env.SENTINELTRACE_ORIGIN = "https://sentineltrace.example.com";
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
    // Same validated origin in script-src and connect-src.
    assert.ok(csp.includes("script-src 'self' https://cdn.jsdelivr.net https://challenges.cloudflare.com https://sentineltrace.example.com 'wasm-unsafe-eval'"), csp);
    assert.ok(csp.includes("connect-src 'self' https://cdn.jsdelivr.net https://challenges.cloudflare.com https://sentineltrace.example.com;"), csp);
    assert.ok(!csp.includes("railway.app"), "old Railway origin must not appear in CSP");
  } finally {
    server.close();
    clearEnv();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SentinelTrace absent origin: CSP has no SentinelTrace entry, site still serves", async () => {
  clearEnv();
  process.env.SENTINELTRACE_SITE_ID = "site_test123";
  const dir = mkdtempSync(join(process.cwd(), ".fogrescue-test-"));
  const server = createFogRescueServer(createDatabase(join(dir, "t.db")));
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as any).port;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/healthz`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
    const csp = res.headers.get("content-security-policy") ?? "";
    assert.ok(!csp.includes("sentineltrace"), csp);
    assert.ok(!csp.includes("railway.app"), csp);
  } finally {
    server.close();
    clearEnv();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("old hard-coded Railway SentinelTrace origin is gone from server source", () => {
  const source = readFileSync(join(process.cwd(), "server/src/index.ts"), "utf8");
  const oldOrigin = ["sentineltrace-api-production", "up", "railway", "app"].join(".");
  assert.ok(!source.includes(oldOrigin));
});

test("build SHA: /healthz exposes validated FOGRESCUE_BUILD_SHA only", async () => {
  clearEnv();
  assert.equal(buildSha(), null);
  process.env.FOGRESCUE_BUILD_SHA = "7F57F40FE3725620527A21607EDDF684EFCB3B12";
  assert.equal(buildSha(), "7f57f40fe3725620527a21607eddf684efcb3b12");
  process.env.FOGRESCUE_BUILD_SHA = "not-a-sha!";
  assert.equal(buildSha(), null);
  process.env.FOGRESCUE_BUILD_SHA = "7f57f40";

  const dir = mkdtempSync(join(process.cwd(), ".fogrescue-test-"));
  const server = createFogRescueServer(createDatabase(join(dir, "t.db")));
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as any).port;
  try {
    const res = await fetch(`http://127.0.0.1:${port}/healthz`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true, build: "7f57f40" });
  } finally {
    server.close();
    clearEnv();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("SentinelTrace SRI: exact prod origin pinned, test hash only off-prod", () => {
  clearEnv();
  process.env.SENTINELTRACE_SITE_ID = "site_test123";
  try {
    // Exact production origin always gets the verified pin, even if a
    // test-hash env tries to override it.
    process.env.SENTINELTRACE_ORIGIN = SENTINEL_PROD_ORIGIN;
    process.env.SENTINELTRACE_TEST_SCRIPT_INTEGRITY = "sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
    assert.equal(sentinelIntegrity(SENTINEL_PROD_ORIGIN), SENTINEL_PROD_INTEGRITY);
    assert.ok(injectSentinel(HTML).includes(`<meta name="fogrescue-sentinel-integrity" content="${SENTINEL_PROD_INTEGRITY}" />`));

    // Non-prod origin without injected test hash: no config at all
    // (client fails closed), never an unpinned load.
    process.env.SENTINELTRACE_ORIGIN = "https://sentinel.example.test";
    delete process.env.SENTINELTRACE_TEST_SCRIPT_INTEGRITY;
    assert.equal(sentinelIntegrity("https://sentinel.example.test"), null);
    assert.ok(!injectSentinel(HTML).includes("fogrescue-sentinel-origin"));

    // Injected valid test hash is honoured only off-prod.
    const testHash = "sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
    process.env.SENTINELTRACE_TEST_SCRIPT_INTEGRITY = testHash;
    assert.equal(sentinelIntegrity("https://sentinel.example.test"), testHash);
    assert.ok(injectSentinel(HTML).includes(`content="${testHash}"`));

    // Invalid test hash fails closed.
    process.env.SENTINELTRACE_TEST_SCRIPT_INTEGRITY = "sha256-not-valid";
    assert.equal(sentinelIntegrity("https://sentinel.example.test"), null);
    assert.ok(!injectSentinel(HTML).includes("fogrescue-sentinel-integrity"));
  } finally {
    clearEnv();
  }
});
