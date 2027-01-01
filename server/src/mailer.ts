// Password-reset email via Resend (https://resend.com), env-driven and
// fail-closed like the backup scheduler: mail is sent ONLY when all three
// of FOGRESCUE_RESEND_API_KEY, FOGRESCUE_MAIL_FROM and FOGRESCUE_PUBLIC_URL
// are set (and the public URL is a valid http(s) URL; https required in
// production). Partial/invalid config = no send + a warning that names the
// missing variables but never the token, the API key, or the recipient.
// The operator supplies their own Resend account and verified sending
// domain (SPF/DKIM); FogRescue ships no credentials. No new dependency:
// the Resend REST API is called with the built-in fetch.

export interface MailerConfig {
  apiKey: string;
  from: string;
  publicUrl: string;
}

export type MailerStatus =
  | { status: "configured"; config: MailerConfig }
  | { status: "unconfigured"; missing: string[] }
  | { status: "partial"; missing: string[] };

const MAIL_ENV = ["FOGRESCUE_RESEND_API_KEY", "FOGRESCUE_MAIL_FROM", "FOGRESCUE_PUBLIC_URL"] as const;

export function mailerConfigFromEnv(env: NodeJS.ProcessEnv = process.env): MailerStatus {
  const values: Record<(typeof MAIL_ENV)[number], string> = {
    FOGRESCUE_RESEND_API_KEY: env.FOGRESCUE_RESEND_API_KEY?.trim() ?? "",
    FOGRESCUE_MAIL_FROM: env.FOGRESCUE_MAIL_FROM?.trim() ?? "",
    FOGRESCUE_PUBLIC_URL: env.FOGRESCUE_PUBLIC_URL?.trim() ?? "",
  };
  const missing = MAIL_ENV.filter((name) => !values[name]);
  if (missing.length === MAIL_ENV.length) return { status: "unconfigured", missing: [...missing] };
  if (missing.length > 0) return { status: "partial", missing: [...missing] };

  let publicUrl: URL;
  try {
    publicUrl = new URL(values.FOGRESCUE_PUBLIC_URL);
  } catch {
    return { status: "partial", missing: ["FOGRESCUE_PUBLIC_URL (not a valid URL)"] };
  }
  const httpsRequired = env.NODE_ENV === "production";
  if (publicUrl.protocol !== "https:" && (httpsRequired || publicUrl.protocol !== "http:"))
    return { status: "partial", missing: ["FOGRESCUE_PUBLIC_URL (must be https in production)"] };
  if (!/^[^@\s<>]+@[^@\s<>]+\.[^@\s<>]+$/.test(values.FOGRESCUE_MAIL_FROM.replace(/^.*<([^<>]+)>$/, "$1")))
    return { status: "partial", missing: ["FOGRESCUE_MAIL_FROM (not a valid sender address)"] };

  return {
    status: "configured",
    config: {
      apiKey: values.FOGRESCUE_RESEND_API_KEY,
      from: values.FOGRESCUE_MAIL_FROM,
      publicUrl: publicUrl.toString().replace(/\/$/, ""),
    },
  };
}

/** Public-safe boolean only: true iff mail is fully configured. Never
 * expose which variables are missing, the sender, or any secret. */
export function mailConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return mailerConfigFromEnv(env).status === "configured";
}

export interface SendResetDeps {
  env?: NodeJS.ProcessEnv;
  fetchFn?: typeof fetch;
  warn?: (message: string) => void;
}

export type SendResetResult =
  | { sent: true }
  | { sent: false; reason: "unconfigured" | "partial" | "provider_error"; missing?: string[] };

/**
 * Sends the reset link. Never throws and never logs the token, API key, or
 * recipient: callers return the same generic response whether or not mail
 * was sent, so account existence and mailer state are not disclosed.
 */
export async function sendPasswordResetEmail(
  to: string,
  token: string,
  deps: SendResetDeps = {},
): Promise<SendResetResult> {
  const warn = deps.warn ?? ((message: string) => console.warn(message));
  const status = mailerConfigFromEnv(deps.env ?? process.env);
  if (status.status !== "configured") {
    warn(
      status.status === "partial"
        ? `Password reset email NOT sent: partial mail config, missing/invalid ${status.missing.join(", ")}. Set all of ${MAIL_ENV.join(", ")} or none (see DEPLOY.md).`
        : `Password reset email NOT sent: no mail provider configured. Set ${MAIL_ENV.join(", ")} to enable Resend delivery (see DEPLOY.md).`,
    );
    return { sent: false, reason: status.status, missing: status.missing };
  }

  const { config } = status;
  const link = `${config.publicUrl}/reset?token=${encodeURIComponent(token)}`;
  const text = [
    "Someone requested a password reset for your FogRescue account.",
    "",
    `Reset your password (link valid for 1 hour, single use): ${link}`,
    "",
    "If you did not request this, ignore this email — your password is unchanged.",
  ].join("\n");
  try {
    const response = await (deps.fetchFn ?? fetch)("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        from: config.from,
        to: [to],
        subject: "Reset your FogRescue password",
        text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      warn(`Password reset email NOT sent: Resend returned HTTP ${response.status}. Check the API key and verified sending domain.`);
      return { sent: false, reason: "provider_error" };
    }
    return { sent: true };
  } catch {
    warn("Password reset email NOT sent: Resend request failed (network/timeout).");
    return { sent: false, reason: "provider_error" };
  }
}
