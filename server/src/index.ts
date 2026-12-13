import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ZodError } from "zod";
import { Actions, pnrKeyStatus } from "./actions.js";
import { runBackup } from "./backup.js";
import { startScheduler, type SchedulerStatus } from "./scheduler.js";
import {
  createActionContext,
  createDatabase,
  dispatchAction,
  resolveAdminAuth,
  type StandaloneDatabase,
} from "./runtime.js";

const MAX_BODY_BYTES = 64 * 1024;
const MIME: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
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

function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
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

function serveStatic(response: ServerResponse, pathname: string): void {
  const dist = clientDistDir();
  const requested = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const candidate = normalize(join(dist, requested));
  const insideDist = candidate === dist || candidate.startsWith(`${dist}/`);
  const file = insideDist && existsSync(candidate) && statSync(candidate).isFile() ? candidate : join(dist, "index.html");

  if (!existsSync(file)) {
    sendJson(response, 503, { error: "Client build not found. Run npm run build first." });
    return;
  }
  response.writeHead(200, {
    "content-type": MIME[extname(file)] ?? "application/octet-stream",
    "cache-control": file.endsWith("index.html") ? "no-cache" : "public, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
  });
  response.end(readFileSync(file));
}

export function createFogRescueServer(database: StandaloneDatabase = createDatabase(), schedulerStatus?: () => SchedulerStatus) {
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", "http://localhost");
      if (url.pathname === "/healthz") {
        // Monitoring probe (UptimeRobot/BetterStack): proves the process
        // AND the database answer. No personal data, no case contents.
        try {
          const h = database.health();
          sendJson(response, 200, {
            ok: h.ok,
            db: "ok",
            journalMode: h.journalMode,
            cases: h.cases,
            uptimeSeconds: Math.round(process.uptime()),
            time: new Date().toISOString(),
            // Phase 1: backup/purge scheduler state (no secrets, no paths).
            scheduler: schedulerStatus ? schedulerStatus() : null,
          });
        } catch {
          sendJson(response, 503, { ok: false, db: "error" });
        }
        return;
      }
      if (url.pathname === "/actions") {
        if (request.method !== "POST") {
          sendJson(response, 405, { error: "Use POST for actions." });
          return;
        }
        const body = (await readJsonBody(request)) as { action?: unknown; args?: unknown };
        if (typeof body.action !== "string") {
          sendJson(response, 400, { error: "Missing action name." });
          return;
        }
        // Owner mode is per-request: only a correct admin-token header
        // unlocks it; everyone else is a guest with per-case tokens.
        const context = createActionContext(database, resolveAdminAuth(request.headers["x-fogrescue-admin-token"]));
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
      if (status === 500) console.error(error);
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
  if (pnrStatus === "disabled")
    console.warn(
      "FOGRESCUE_PNR_KEY is not set: PNRs will NOT be stored (cases save without a PNR). Generate one with `openssl rand -base64 32` — see DEPLOY.md.",
    );
  else if (pnrStatus === "invalid")
    console.warn("FOGRESCUE_PNR_KEY is set but is not base64 for exactly 32 bytes: PNRs will NOT be stored.");
  if (!process.env.FOGRESCUE_ADMIN_TOKEN)
    console.warn("FOGRESCUE_ADMIN_TOKEN is not set: owner mode / site health is disabled (guest token model only).");
  const database = createDatabase();
  const scheduler = startScheduler({
    runBackup: () => runBackup(),
    runPurge: async () => {
      const context = createActionContext(database, { isAdmin: true, ownerId: null });
      return dispatchAction(Actions, context, "purgeOldCases", {});
    },
  });
  createFogRescueServer(database, scheduler.status).listen(port, host, () => {
    console.log(`FogRescue listening on http://${host}:${port}`);
  });
}
