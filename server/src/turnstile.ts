// Cloudflare Turnstile server verification (13 Dec 2026).
// All-or-none env, fail closed — same pattern as the Resend mailer:
//   neither FOGRESCUE_TURNSTILE_SITE_KEY nor FOGRESCUE_TURNSTILE_SECRET_KEY
//     -> "disabled": the built-in arithmetic human-check gate applies.
//   exactly one set -> "misconfigured": protected (AI) actions REFUSE to
//     run rather than silently running without the configured check.
//   both set -> "enabled": every protected action must present a fresh
//     Turnstile token, verified server-side against siteverify; any
//     network error, timeout, or non-success response fails closed.
// The secret key never leaves the server; the site key is public by
// design and is the only value exposed to the client.
export type TurnstileStatus = "disabled" | "misconfigured" | "enabled";

export function turnstileStatus(env: NodeJS.ProcessEnv = process.env): TurnstileStatus {
  const site = Boolean(env.FOGRESCUE_TURNSTILE_SITE_KEY?.trim());
  const secret = Boolean(env.FOGRESCUE_TURNSTILE_SECRET_KEY?.trim());
  if (site && secret) return "enabled";
  if (site || secret) return "misconfigured";
  return "disabled";
}

/** Public site key for the client widget, or null when not fully configured. */
export function turnstileSiteKey(env: NodeJS.ProcessEnv = process.env): string | null {
  return turnstileStatus(env) === "enabled" ? env.FOGRESCUE_TURNSTILE_SITE_KEY!.trim() : null;
}

export type TurnstileFetch = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * Verifies one Turnstile token. Returns true only on an explicit
 * siteverify success. Throws with a user-safe message on misconfiguration
 * or a missing token; returns false for a rejected/expired token and for
 * any transport failure (fail closed, never fail open).
 */
export async function verifyTurnstile(
  token: string | undefined,
  opts: { env?: NodeJS.ProcessEnv; fetchFn?: TurnstileFetch; remoteIp?: string } = {},
): Promise<boolean> {
  const env = opts.env ?? process.env;
  const status = turnstileStatus(env);
  if (status === "disabled") return true; // arithmetic gate handles it
  if (status === "misconfigured")
    throw new Error(
      "Human check is misconfigured on this deployment (Turnstile needs both FOGRESCUE_TURNSTILE_SITE_KEY and FOGRESCUE_TURNSTILE_SECRET_KEY), so the AI reader is paused. You can still enter the details manually — the rights check itself is free and unlimited.",
    );
  if (!token || token.length < 10 || token.length > 4096) return false;
  const fetchFn: TurnstileFetch =
    opts.fetchFn ?? ((url, init) => fetch(url, init) as ReturnType<TurnstileFetch>);
  try {
    const body = new URLSearchParams({
      secret: env.FOGRESCUE_TURNSTILE_SECRET_KEY!.trim(),
      response: token,
      ...(opts.remoteIp ? { remoteip: opts.remoteIp } : {}),
    }).toString();
    const res = await fetchFn(SITEVERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return false;
    const payload = (await res.json()) as { success?: unknown };
    return payload?.success === true;
  } catch {
    return false; // transport failure: fail closed
  }
}

/** Gate used by protected actions: throws a user-safe error unless verified. */
export async function requireTurnstile(
  token: string | undefined,
  opts: { env?: NodeJS.ProcessEnv; fetchFn?: TurnstileFetch } = {},
): Promise<void> {
  const ok = await verifyTurnstile(token, opts);
  if (!ok)
    throw new Error(
      "Human check needed: please complete the verification box and try again. (This keeps automated abuse from running up costs for everyone.)",
    );
}
