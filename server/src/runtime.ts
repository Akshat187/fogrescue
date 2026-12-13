import { timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { drizzle, type SqliteRemoteDatabase } from "drizzle-orm/sqlite-proxy";
import { z } from "zod";
import { logger } from "./logger.js";

export { z };

export interface InferenceOptions<T> {
  schema: z.ZodType<T>;
  fallback?: () => T | Promise<T>;
}

export interface ActionContext {
  /**
   * Owner mode: true only when the request presented the correct
   * FOGRESCUE_ADMIN_TOKEN (see resolveAdminAuth). Unlocks site health,
   * the retention sweeper, and owner-bound cases. There are no user
   * accounts in standalone FogRescue — passengers use per-case access
   * tokens. AUTH SLOT: a real session layer (magic-link/OIDC) would set
   * these two fields from the verified session instead.
   */
  isAdmin: boolean;
  ownerId: string | null;
  user: { id: number; email: string; name: string } | null;
  db<TSchema extends Record<string, unknown> = Record<string, never>>(): SqliteRemoteDatabase<TSchema>;
  /** Injectable weather providers (tests stub these; production leaves unset
   * so the real METAR/Open-Meteo providers run — no fake weather in prod). */
  weatherProviders?: import("./intelligence.js").WeatherProvider[];
  /** Injectable flight provider (tests stub; undefined = env-configured
   * provider, null = explicitly not configured — never fake status). */
  flightProvider?: import("./intelligence.js").FlightProvider | null;
  /** Raw sync SQLite handle for atomic check-and-record operations
   * (AI rate-limit guard). Synchronous = no await between check and
   * insert, so concurrent requests cannot race past a cap. */
  sqlite?: DatabaseSync;
  inference: {
    complete<T>(prompt: string, options: InferenceOptions<T>): Promise<T>;
  };
  invalidateQueries(): void;
}

export interface ActionDefinition<Request, Response> {
  description: string;
  request: z.ZodType<Request>;
  response: z.ZodType<Response>;
  handler(ctx: ActionContext, args: Request): Promise<Response>;
}

export type ActionsModule = Record<string, ActionDefinition<any, any>>;

export function defineAction<Request, Response>(
  definition: ActionDefinition<Request, Response>,
): ActionDefinition<Request, Response> {
  return definition;
}

type SqlParam = null | number | bigint | string | Uint8Array;

function sqlParams(params: unknown[]): SqlParam[] {
  return params.map((value) => {
    if (value === undefined) return null;
    if (value == null || typeof value === "number" || typeof value === "bigint" || typeof value === "string") {
      return value;
    }
    if (value instanceof Uint8Array) return value;
    if (value instanceof Date) return value.getTime();
    if (typeof value === "boolean") return value ? 1 : 0;
    return JSON.stringify(value);
  });
}

function findMigrationsDir(): string {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    process.env.FOGRESCUE_MIGRATIONS_DIR,
    resolve(here, "../../drizzle"),
    resolve(process.cwd(), "drizzle"),
  ].filter((value): value is string => Boolean(value));
  const found = candidates.find((candidate) => existsSync(candidate));
  if (!found) throw new Error("Could not find the drizzle migrations directory.");
  return found;
}

function applyMigrations(sqlite: DatabaseSync): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS _fogrescue_migrations (
      name TEXT PRIMARY KEY,
      applied_at INTEGER NOT NULL
    );
  `);

  const applied = new Set(
    (sqlite.prepare("SELECT name FROM _fogrescue_migrations").all() as Array<{ name: string }>).map((row) => row.name),
  );
  const migrationsDir = findMigrationsDir();
  const files = readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql"))
    .sort();

  // Databases created by the original hosted runtime already have a cases
  // table but no standalone migration ledger. Pre-mark ONLY the migrations
  // whose schema is verifiably already present (0001/0002 always, since
  // replaying 0002 would try to recreate `cases`), then fall through so
  // any later migration — Phase 1 0003, Phase 2 0004, round-3 0005 — still applies.
  // Pre-marked names must also enter `applied`, or the loop below would
  // replay them (the Phase 1 reconciliation bug).
  const hasCases = Boolean(
    sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'cases'").get(),
  );
  if (hasCases && applied.size === 0) {
    const columns = new Set(
      (sqlite.prepare("PRAGMA table_info(cases)").all() as Array<{ name: string }>).map((row) => row.name),
    );
    const tables = new Set(
      (sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{ name: string }>).map(
        (row) => row.name,
      ),
    );
    const alreadyPresent = new Set<string>(["0001_initial.sql", "0002_fogrescue_cases.sql"]);
    if (columns.has("access_token") && tables.has("ai_calls"))
      alreadyPresent.add("0003_phase1_ownership_and_ai_usage.sql");
    if (
      columns.has("owner_id") &&
      columns.has("pnr_enc") &&
      tables.has("app_config") &&
      tables.has("app_events") &&
      tables.has("challenges")
    )
      alreadyPresent.add("0004_phase2_accounts_encryption_retention.sql");
    const aiCallColumns = tables.has("ai_calls")
      ? new Set(
          (sqlite.prepare("PRAGMA table_info(ai_calls)").all() as Array<{ name: string }>).map((row) => row.name),
        )
      : new Set<string>();
    if (columns.has("access_token_hash") && aiCallColumns.has("client_id") && tables.has("access_attempts"))
      alreadyPresent.add("0005_hashed_tokens_per_device_ai_limits_attempt_lockout.sql");
    const insert = sqlite.prepare("INSERT OR IGNORE INTO _fogrescue_migrations (name, applied_at) VALUES (?, ?)");
    for (const file of files) {
      if (!alreadyPresent.has(file)) continue;
      insert.run(file, Date.now());
      applied.add(file);
    }
  }

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = readFileSync(join(migrationsDir, file), "utf8");
    sqlite.exec("BEGIN");
    try {
      for (const statement of sql.split("--> statement-breakpoint")) {
        const trimmed = statement.trim();
        if (trimmed) sqlite.exec(trimmed);
      }
      sqlite.prepare("INSERT INTO _fogrescue_migrations (name, applied_at) VALUES (?, ?)").run(file, Date.now());
      sqlite.exec("COMMIT");
    } catch (error) {
      sqlite.exec("ROLLBACK");
      throw error;
    }
  }
}

export interface StandaloneDatabase {
  sqlite: DatabaseSync;
  db<TSchema extends Record<string, unknown> = Record<string, never>>(): SqliteRemoteDatabase<TSchema>;
  /** Round 4 monitoring probe: live SELECT + journal mode, no personal data. */
  health(): { ok: boolean; journalMode: string; cases: number };
  close(): void;
}

export function createDatabase(path = process.env.FOGRESCUE_DB_PATH ?? "data/fogrescue.db"): StandaloneDatabase {
  if (path !== ":memory:") mkdirSync(dirname(resolve(path)), { recursive: true });
  const sqlite = new DatabaseSync(path);
  sqlite.exec(
    "PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; " +
      "PRAGMA busy_timeout = 5000; PRAGMA wal_autocheckpoint = 1000; PRAGMA cache_size = -8000; PRAGMA temp_store = MEMORY;",
  );
  applyMigrations(sqlite);

  const execute = async (sql: string, params: unknown[], method: "run" | "all" | "values" | "get") => {
    const statement = sqlite.prepare(sql);
    statement.setReturnArrays(true);
    const bound = sqlParams(params);
    if (method === "run") {
      statement.run(...bound);
      return { rows: [] };
    }
    if (method === "get") {
      const row = statement.get(...bound) as unknown[] | undefined;
      return { rows: row ?? [] };
    }
    return { rows: statement.all(...bound) as unknown as unknown[][] };
  };

  const database = drizzle(execute, async (batch) => {
    sqlite.exec("BEGIN");
    try {
      const results = [];
      for (const query of batch) results.push(await execute(query.sql, query.params, query.method));
      sqlite.exec("COMMIT");
      return results;
    } catch (error) {
      sqlite.exec("ROLLBACK");
      throw error;
    }
  });

  return {
    sqlite,
    db: <TSchema extends Record<string, unknown> = Record<string, never>>() =>
      database as unknown as SqliteRemoteDatabase<TSchema>,
    health: () => {
      const row = sqlite.prepare("SELECT COUNT(*) AS n FROM cases").get() as { n: number };
      const jm = sqlite.prepare("PRAGMA journal_mode").get() as { journal_mode: string };
      return { ok: true, journalMode: jm.journal_mode, cases: row.n };
    },
    close: () => sqlite.close(),
  };
}

async function inferenceComplete<T>(prompt: string, options: InferenceOptions<T>): Promise<T> {
  const apiKey = process.env.INFERENCE_API_KEY;
  const model = process.env.INFERENCE_MODEL;
  if (!apiKey || !model) {
    if (options.fallback) return options.fallback();
    throw new Error("Inference is not configured. Set INFERENCE_API_KEY and INFERENCE_MODEL.");
  }

  const baseUrl = (process.env.INFERENCE_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
  try {
    const response = await fetch(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "Return only one JSON object matching the supplied JSON Schema. Do not add markdown or commentary.",
          },
          {
            role: "user",
            content: `${prompt}\n\nJSON Schema:\n${JSON.stringify(z.toJSONSchema(options.schema))}`,
          },
        ],
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) throw new Error(`Inference provider returned HTTP ${response.status}.`);
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    if (!content) throw new Error("Inference provider returned no content.");
    return options.schema.parse(JSON.parse(content));
  } catch (error) {
    if (options.fallback) {
      logger.error("inference_failed_fallback", { error });
      return options.fallback();
    }
    throw error;
  }
}

export interface AdminAuth {
  isAdmin: boolean;
  ownerId: string | null;
  user?: { id: number; email: string; name: string } | null;
}

export const GUEST_AUTH: AdminAuth = { isAdmin: false, ownerId: null };

/** The owner identity bound to cases created/opened in owner mode. */
export function ownerIdentity(): string {
  return `owner:${process.env.FOGRESCUE_OWNER_ID?.trim() || "owner"}`;
}

/**
 * Verifies the x-fogrescue-admin-token header against
 * FOGRESCUE_ADMIN_TOKEN. Fail closed: no token configured (or none
 * presented) means guest mode, never admin. Comparison is timing-safe.
 */
export function resolveAdminAuth(presented: string | string[] | undefined): AdminAuth {
  const expected = process.env.FOGRESCUE_ADMIN_TOKEN;
  if (!expected || typeof presented !== "string" || !presented) return GUEST_AUTH;
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return GUEST_AUTH;
  return { isAdmin: true, ownerId: ownerIdentity() };
}

export function createActionContext(
  database: StandaloneDatabase,
  auth: AdminAuth = GUEST_AUTH,
  opts: { weatherProviders?: ActionContext["weatherProviders"]; flightProvider?: ActionContext["flightProvider"] } = {},
): ActionContext {
  return {
    isAdmin: auth.isAdmin,
    ownerId: auth.user ? `user:${auth.user.id}` : auth.ownerId,
    user: auth.user ?? null,
    weatherProviders: opts.weatherProviders,
    flightProvider: opts.flightProvider,
    sqlite: database.sqlite,
    db: database.db,
    inference: { complete: inferenceComplete },
    // The standalone client owns React Query invalidation after mutations.
    invalidateQueries: () => undefined,
  };
}

export async function dispatchAction(
  actions: ActionsModule,
  context: ActionContext,
  name: string,
  args: unknown,
): Promise<unknown> {
  const action = actions[name];
  if (!action) throw new Error(`Unknown action: ${name}`);
  const request = action.request.parse(args ?? {});
  const response = await action.handler(context, request);
  return action.response.parse(response);
}
