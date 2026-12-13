# FogRescue Security
Auth: scrypt password hashes, HttpOnly session cookies (hashed at rest), single-use hashed reset tokens, atomic rate limits (login/register/forgot/reset), owner mode only via FOGRESCUE_ADMIN_TOKEN header (timing-safe compare, fail-closed).
Cases: unguessable access tokens stored as SHA-256 hashes, wrong-token lockout, ownership checked on every case/document action, other users' cases indistinguishable from missing.
PNR: AES-256-GCM with env key (never in DB), fail-closed without a valid key, masked in lists/exports, scrubbed from evidence/letters/events/notifications/document text and logs.
AI abuse: per-device/feature/daily caps (atomic), arithmetic human-check at burst, optional Cloudflare Turnstile (both keys or neither; partial config refuses AI actions; siteverify failure/timeout fails closed). PII masked before any model call; model output strictly sanitised; prompt-injection framing (message = data).
Documents: magic-byte type validation (name/MIME untrusted), 1.5 MB cap, SHA-256 duplicate guard (unique index), bytes discarded, metadata + masked text only, no public URL/path, delete supported, cascades on case/account deletion and retention purge.
Transport/headers: CSP (self + jsDelivr OCR + Turnstile frames), nosniff, frame DENY, referrer-policy, permissions-policy. Structured logs scrub PII/secrets recursively. Backups encrypted before any off-site upload; plaintext never persists on failure paths. Secrets only via env; never commit .env.
Report issues via the in-app "Report a wrong rule" form or to the site operator.
