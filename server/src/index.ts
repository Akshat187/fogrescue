import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ZodError } from "zod";
import { Actions, aiLimits, pnrKeyStatus } from "./actions.js";
import { collectMetrics, logAdminAccess } from "./observability.js";
import { BACKUP_RETENTION_CAVEAT, deleteMyAccount, exportMyData } from "./privacy.js";
import type { WeatherProvider } from "./intelligence.js";
import { clearCookie, createSession, destroySession, forgotResponseMessage, loginUser, REGISTRATION_UNAVAILABLE_MESSAGE, registerUser, requestReset, resetPassword, sessionCookie, userFromCookie } from "./auth.js";
import { mailConfigured } from "./mailer.js";
import { runBackup } from "./backup.js";
import { allowAttempt, AUTH_LIMITS } from "./ratelimit.js";
import { logger } from "./logger.js";
import { turnstileStatus } from "./turnstile.js";
import { startScheduler, type SchedulerStatus } from "./scheduler.js";
import { OG_IMAGE_PATH, OG_IMAGE_PNG } from "./ogImage.js";
import {
  createActionContext,
  createDatabase,
  dispatchAction,
  resolveAdminAuth,
  type StandaloneDatabase,
} from "./runtime.js";

// 2.2 MB ceiling exists only so one evidence document (<=1.5 MB file,
// base64) fits; every other action is zod-capped far below this.
const MAX_BODY_BYTES = 2_200_000;
const MIME: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

function clientDistDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.FOGRESCUE_CLIENT_DIST,
    resolve(here, "../../client/dist"),
    resolve(process.cwd(), "client/dist"),
  ].filter((value): value is string => Boolean(value));
  return candidates.find((candidate) => existsSync(join(candidate, "index.html"))) ?? candidates[1]!;
}

// SentinelTrace origin is env-driven (SENTINELTRACE_ORIGIN) and shared by
// the injected script URL and the CSP below, so the two can never drift.
// HTTPS origin only: no credentials, path, query, or fragment. The
// original string is validated, not just the parsed URL: JS URL gives
// empty search/hash for "https://host?" and "https://host#", and
// normalises "https://host//" / "https://host/." to pathname "/".
// So: no ? or # delimiters at all, and at most one trailing slash.
// Absent or invalid = null = no script and no CSP entry (fail closed).
export function sentinelOrigin(): string | null {
  const raw = (process.env.SENTINELTRACE_ORIGIN ?? "").trim();
  if (!raw || /\s/.test(raw)) return null;
  const authority = raw.endsWith("/") ? raw.slice(0, -1) : raw;
  if (!/^https:\/\/[^/?#@\\]+$/i.test(authority)) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username || url.password) return null;
  if (url.pathname !== "/" && url.pathname !== "") return null;
  if (url.search || url.hash) return null;
  if (!url.hostname) return null;
  return url.origin;
}

function securityHeaders(): Record<string, string> {
  const sentinel = sentinelOrigin();
  const sentinelSrc = sentinel ? ` ${sentinel}` : "";
  return {
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "camera=(), microphone=(), geolocation=()",
    "content-security-policy": `default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self' https://cdn.jsdelivr.net https://challenges.cloudflare.com${sentinelSrc} 'wasm-unsafe-eval'; worker-src 'self' blob: https://cdn.jsdelivr.net; connect-src 'self' https://cdn.jsdelivr.net https://challenges.cloudflare.com${sentinelSrc}; frame-src https://challenges.cloudflare.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'`,
  };
}
function sendJson(response: ServerResponse, status: number, payload: unknown, extra: Record<string,string> = {}): void {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...securityHeaders(), ...extra,
  });
  response.end(JSON.stringify(payload));
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) throw new Error("Request body is too large.");
    chunks.push(buffer);
  }
  if (size === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

const KNOWN_ROUTES = new Set(["/", "/dashboard", "/delayed", "/family", "/check", "/cases", "/weather", "/rights", "/privacy", "/terms", "/disclaimer", "/login", "/register", "/forgot", "/reset", "/account"]);

// SentinelTrace (owner's own traffic-detection site): env-driven so no
// origin / site id / verification token is hard-coded. Set
// SENTINELTRACE_ORIGIN (HTTPS origin only), SENTINELTRACE_SITE_ID and
// SENTINELTRACE_VERIFICATION_TOKEN in the deployment environment to
// enable. Absent/invalid origin or site id = no config injected.
// P0-5 consent gate: the server NEVER injects the external sentinel.js
// script tag (that fetched it before any consent choice). It only
// injects public origin/site-id/integrity meta config; client/src/
// sentinelConsent.tsx loads the script once, only after explicit
// opt-in, and never for undecided/rejected/revoked visitors.
function sentinelSiteId(): string | null {
  const v = (process.env.SENTINELTRACE_SITE_ID ?? "").trim();
  return /^[A-Za-z0-9_-]{3,80}$/.test(v) ? v : null;
}
// SRI pin for the verified live SDK (v1.4.6, 50,610 bytes, sha256
// 49eef020c5b8f9d1514b0e24c46ccade9a15b10b18ccb4434073af3d30eacb18,
// re-fetched 1 Jan 2027; SentinelTrace serves this SDK with exact-origin CORS for the
// FogRescue production origin, so crossOrigin="anonymous" SRI is enforceable). The pin is emitted ONLY for the exact production
// origin and cannot be overridden by env. A non-production origin
// (Playwright fixture) may inject a test hash via
// SENTINELTRACE_TEST_SCRIPT_INTEGRITY; absent/invalid = no integrity
// meta, and the client loader fails closed (loads nothing).
export const SENTINEL_PROD_ORIGIN = "https://sentineltrace.4.188.117.135.sslip.io";
export const SENTINEL_PROD_INTEGRITY = "sha256-Se7wIMW4+dFRSw4kxGzK3poVsQsYzLRDQHOvPTDqyxg=";
export function sentinelIntegrity(origin: string | null): string | null {
  if (!origin) return null;
  if (origin === SENTINEL_PROD_ORIGIN) return SENTINEL_PROD_INTEGRITY;
  const testHash = (process.env.SENTINELTRACE_TEST_SCRIPT_INTEGRITY ?? "").trim();
  return /^sha256-[A-Za-z0-9+/]{43}=$/.test(testHash) ? testHash : null;
}
function sentinelToken(): string | null {
  const v = (process.env.SENTINELTRACE_VERIFICATION_TOKEN ?? "").trim();
  return /^[A-Za-z0-9_-]{8,200}$/.test(v) ? v : null;
}
export function injectSentinel(html: string): string {
  const token = sentinelToken();
  const siteId = sentinelSiteId();
  const origin = sentinelOrigin();
  let out = html;
  if (token) out = out.replace("</head>", `<meta name="sentineltrace-site-verification" content="${token}" /></head>`);
  const integrity = sentinelIntegrity(origin);
  if (siteId && origin && integrity) out = out.replace("</head>", `<meta name="fogrescue-sentinel-origin" content="${origin}" /><meta name="fogrescue-sentinel-site-id" content="${siteId}" /><meta name="fogrescue-sentinel-integrity" content="${integrity}" /></head>`);
  return out;
}

// Deployed build identity for /healthz: FOGRESCUE_BUILD_SHA must be
// derived from the same checkout that was built and started, i.e.
// `git rev-parse HEAD` in that checkout at deploy time — never typed
// from memory or copied from another branch/PR. Hex only;
// absent/invalid = omitted, never an error.
export function buildSha(): string | null {
  const v = (process.env.FOGRESCUE_BUILD_SHA ?? "").trim().toLowerCase();
  return /^[0-9a-f]{7,40}$/.test(v) ? v : null;
}
function serveStatic(response: ServerResponse, pathname: string): void {
  const dist = clientDistDir();
  const requested = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const candidate = normalize(join(dist, requested));
  const insideDist = candidate === dist || candidate.startsWith(`${dist}/`);
  const isFile = insideDist && existsSync(candidate) && statSync(candidate).isFile();
  const known = KNOWN_ROUTES.has(pathname);
  // Soft-404 fix (live audit): unknown routes serve the SPA shell (which
  // renders a real "page not found") with a 404 status; missing asset
  // files are a plain 404, never the home page.
  if (!isFile && !known && extname(pathname)) {
    sendJson(response, 404, { error: "Not found." });
    return;
  }
  const file = isFile ? candidate : join(dist, "index.html");

  if (!existsSync(file)) {
    sendJson(response, 503, { error: "Client build not found. Run npm run build first." });
    return;
  }
  response.writeHead(known || isFile ? 200 : 404, {
    "content-type": MIME[extname(file)] ?? "application/octet-stream",
    "cache-control": file.endsWith("index.html") || file.endsWith("sw.js") || file.endsWith("manifest.webmanifest") || file.endsWith("offline.html") ? "no-cache" : "public, max-age=31536000, immutable",
    ...securityHeaders(),
  });
  const body = readFileSync(file);
  response.end(file.endsWith("index.html") ? injectSentinel(body.toString("utf8")) : body);
}

export function createFogRescueServer(
  database: StandaloneDatabase = createDatabase(),
  schedulerStatus?: () => SchedulerStatus,
  opts: { weatherProviders?: WeatherProvider[] } = {},
) {
  const server = createServer(async (request, response) => {
    const startedAt = Date.now();
    let actionName: string | undefined;
    response.on("finish", () => {
      // Structured, PII-scrubbed: method, path template, status, timing,
      // action NAME only — never bodies, headers, cookies, or query strings.
      const path = (request.url ?? "/").split("?")[0] ?? "/";
      logger.info("http_request", {
        method: request.method, path: path === "/actions" || path.startsWith("/auth/") || path.startsWith("/account/") || path === "/healthz" || path === "/readyz" || path === "/metrics" ? path : "static",
        action: actionName, status: response.statusCode, ms: Date.now() - startedAt,
      });
    });
    try {
      const url = new URL(request.url ?? "/", "http://localhost");
      if (url.pathname === OG_IMAGE_PATH) {
        // Social preview image (og:image / twitter:image). Public,
        // static, no PII; long cache but revalidatable (not immutable,
        // the filename is stable across redesigns).
        if (request.method !== "GET" && request.method !== "HEAD") { sendJson(response, 405, { error: "Use GET." }); return; }
        response.writeHead(200, {
          "content-type": "image/png",
          "content-length": OG_IMAGE_PNG.length,
          "cache-control": "public, max-age=86400",
          ...securityHeaders(),
        });
        response.end(request.method === "HEAD" ? undefined : OG_IMAGE_PNG);
        return;
      }
      if (url.pathname === "/.well-known/sentineltrace-verification.txt") {
        const token = sentinelToken();
        if (!token) { sendJson(response, 404, { error: "Not found." }); return; }
        response.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", ...securityHeaders() });
        response.end(`sentineltrace-site-verification=${token}\n`);
        return;
      }
      if (url.pathname === "/healthz") {
        // Monitoring probe (UptimeRobot/BetterStack): proves the process
        // AND the database answer. No personal data, no case contents.
        const build = buildSha();
        try { database.health(); sendJson(response, 200, build ? { ok: true, build } : { ok: true }); } catch {
          sendJson(response, 503, { ok: false, db: "error" });
        }
        return;
      }
      if (url.pathname === "/readyz") {
        // Readiness probe: DB must answer. Minimal body, no counts/PII.
        try { database.health(); sendJson(response, 200, { ok: true, ready: true }); } catch {
          sendJson(response, 503, { ok: false, ready: false });
        }
        return;
      }
      if (url.pathname === "/metrics") {
        // Owner-only observability: admin-token header only, fail-closed
        // (no token configured = denied for everyone). Counts + config
        // booleans only — no secrets, no PII (see observability.ts).
        if (request.method !== "GET") { sendJson(response, 405, { error: "Use GET." }); return; }
        const admin = resolveAdminAuth(request.headers["x-fogrescue-admin-token"]);
        if (!admin.isAdmin) {
          sendJson(response, 403, { error: "Metrics are for the site owner only (admin token required)." });
          return;
        }
        const metrics = collectMetrics(database.sqlite, {
          schedulerStatus: schedulerStatus ? schedulerStatus() : null,
          aiCaps: aiLimits(),
          pnrEncryption: pnrKeyStatus(),
        });
        sendJson(response, 200, metrics);
        logAdminAccess(database.sqlite, "admin_metrics_access");
        return;
      }
      const secure = request.headers["x-forwarded-proto"] === "https";
      if (url.pathname.startsWith("/auth/")) {
        const cookie = request.headers.cookie;
        if (url.pathname === "/auth/me" && request.method === "GET") {
          sendJson(response, 200, { user: userFromCookie(database.sqlite, cookie) }); return;
        }
        if (request.method !== "POST") { sendJson(response, 405, { error: "Use POST." }); return; }
        const body = await readJsonBody(request) as any;
        // Atomic rate limits (ratelimit.ts). IP = first XFF hop (Railway
        // proxy) else socket address. Forgot stays enumeration-safe:
        // limited requests get the same generic 200, just no token/email.
        const ip = String(request.headers["x-forwarded-for"] ?? "").split(",")[0]!.trim() || request.socket.remoteAddress || "unknown";
        const email = String(body?.email ?? "").trim().toLowerCase();
        const tooMany = () => sendJson(response, 429, { error: "Too many attempts. Please wait a few minutes and try again." });
        try {
          if (url.pathname === "/auth/register") {
            // Rate limit first: mail-unavailable 503s must still consume
            // the register_ip budget, never bypass it.
            if (!allowAttempt(database.sqlite, "register_ip", ip, AUTH_LIMITS.registerPerIp.limit, AUTH_LIMITS.registerPerIp.windowMs)) { tooMany(); return; }
            // Fail closed in production when reset email cannot be sent:
            // never create an account the owner could not recover.
            // Login and public rights checks are unaffected.
            if (process.env.NODE_ENV === "production" && !mailConfigured()) {
              sendJson(response, 503, { error: REGISTRATION_UNAVAILABLE_MESSAGE }); return;
            }
            const user = registerUser(database.sqlite, body);
            sendJson(response, 200, { user }, { "set-cookie": sessionCookie(createSession(database.sqlite, user.id), secure) });
          } else if (url.pathname === "/auth/login") {
            const okIp = allowAttempt(database.sqlite, "login_ip", ip, AUTH_LIMITS.loginPerIp.limit, AUTH_LIMITS.loginPerIp.windowMs);
            const okPair = allowAttempt(database.sqlite, "login_email_ip", `${email}|${ip}`, AUTH_LIMITS.loginPerEmailIp.limit, AUTH_LIMITS.loginPerEmailIp.windowMs);
            if (!okIp || !okPair) { tooMany(); return; }
            const user = loginUser(database.sqlite, body);
            sendJson(response, 200, { user }, { "set-cookie": sessionCookie(createSession(database.sqlite, user.id), secure) });
          } else if (url.pathname === "/auth/logout") {
            destroySession(database.sqlite, cookie);
            sendJson(response, 200, { ok: true }, { "set-cookie": clearCookie(secure) });
          } else if (url.pathname === "/auth/forgot") {
            const okEmail = allowAttempt(database.sqlite, "forgot_email", email, AUTH_LIMITS.forgotPerEmail.limit, AUTH_LIMITS.forgotPerEmail.windowMs);
            const okIp = allowAttempt(database.sqlite, "forgot_ip", ip, AUTH_LIMITS.forgotPerIp.limit, AUTH_LIMITS.forgotPerIp.windowMs);
            if (!okEmail || !okIp) {
              sendJson(response, 200, { message: forgotResponseMessage() });
              return;
            }
            sendJson(response, 200, await requestReset(database.sqlite, body));
          } else if (url.pathname === "/auth/reset") {
            if (!allowAttempt(database.sqlite, "reset_ip", ip, AUTH_LIMITS.resetPerIp.limit, AUTH_LIMITS.resetPerIp.windowMs)) { tooMany(); return; }
            resetPassword(database.sqlite, body); sendJson(response, 200, { ok: true });
          } else sendJson(response, 404, { error: "Unknown auth route." });
        } catch (e) { sendJson(response, 400, { error: e instanceof Error ? e.message : "Auth failed." }); }
        return;
      }
      if (url.pathname === "/account/export" || url.pathname === "/account/delete") {
        // Privacy self-service, signed-in users only; guests are denied.
        const user = userFromCookie(database.sqlite, request.headers.cookie);
        if (!user) { sendJson(response, 401, { error: "Please log in to export or delete your account data." }); return; }
        if (url.pathname === "/account/export") {
          if (request.method !== "GET") { sendJson(response, 405, { error: "Use GET." }); return; }
          sendJson(response, 200, exportMyData(database.sqlite, user), {
            "content-disposition": 'attachment; filename="fogrescue-my-data.json"',
          });
          return;
        }
        if (request.method !== "POST") { sendJson(response, 405, { error: "Use POST." }); return; }
        const body = (await readJsonBody(request)) as { password?: unknown; confirm?: unknown };
        try {
          const result = deleteMyAccount(database.sqlite, user, body);
          sendJson(response, 200, { ok: true, ...result, note: BACKUP_RETENTION_CAVEAT }, { "set-cookie": clearCookie(secure) });
        } catch (e) {
          sendJson(response, 400, { error: e instanceof Error ? e.message : "Account deletion failed." });
        }
        return;
      }
      if (url.pathname === "/actions") {
        if (request.method !== "POST") {
          sendJson(response, 405, { error: "Use POST for actions." });
          return;
        }
        const body = (await readJsonBody(request)) as { action?: unknown; args?: unknown };
        if (typeof body.action === "string") actionName = body.action.slice(0, 60);
        if (typeof body.action !== "string") {
          sendJson(response, 400, { error: "Missing action name." });
          return;
        }
        // Owner mode is per-request: only a correct admin-token header
        // unlocks it; everyone else is a guest with per-case tokens.
        const admin = resolveAdminAuth(request.headers["x-fogrescue-admin-token"]);
        const context = createActionContext(database, { ...admin, user: userFromCookie(database.sqlite, request.headers.cookie) }, { weatherProviders: opts.weatherProviders });
        const result = await dispatchAction(Actions, context, body.action, body.args ?? {});
        sendJson(response, 200, { result });
        return;
      }
      if (request.method !== "GET" && request.method !== "HEAD") {
        sendJson(response, 405, { error: "Method not allowed." });
        return;
      }
      serveStatic(response, decodeURIComponent(url.pathname));
    } catch (error) {
      if (error instanceof ZodError) {
        sendJson(response, 400, { error: "Invalid request.", issues: error.issues });
        return;
      }
      const message = error instanceof Error ? error.message : "Unexpected server error.";
      const status = message.startsWith("Unknown action")
        ? 404
        : message.includes("too large")
          ? 413
          : message.includes("site owner only")
            ? 403
            : 500;
      if (status === 500) logger.error("http_error", { error, action: actionName });
      sendJson(response, status, { error: message });
    }
  });
  server.on("close", () => database.close());
  return server;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const port = Number(process.env.PORT ?? 8787);
  const host = process.env.HOST ?? "0.0.0.0";
  const pnrStatus = pnrKeyStatus();
  if (pnrStatus !== "enabled")
    logger.warn("pnr_key_not_enabled", { status: pnrStatus, hint: "PNRs will NOT be stored; see DEPLOY.md" });
  if (!process.env.FOGRESCUE_ADMIN_TOKEN)
    logger.warn("admin_token_not_set", { hint: "owner mode / site health disabled (guest token model only)" });
  if (turnstileStatus() === "misconfigured")
    logger.warn("turnstile_misconfigured", { hint: "set BOTH FOGRESCUE_TURNSTILE_SITE_KEY and FOGRESCUE_TURNSTILE_SECRET_KEY or neither; AI actions fail closed until fixed" });
  const database = createDatabase();
  const scheduler = startScheduler({
    runBackup: () => runBackup(),
    runPurge: async () => {
      const context = createActionContext(database, { isAdmin: true, ownerId: null });
      return dispatchAction(Actions, context, "purgeOldCases", {});
    },
  });
  const server = createFogRescueServer(database, scheduler.status).listen(port, host, () => {
    logger.info("listening", { host, port });
  });
  // Graceful shutdown: stop scheduler timers (incl. first-run timeouts)
  // and close HTTP + DB so Railway deploys never kill a backup mid-write
  // via a timer firing during teardown.
  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info("shutdown", { signal });
    scheduler.stop();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10_000).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}
