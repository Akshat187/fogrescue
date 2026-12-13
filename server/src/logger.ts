// Structured JSON logging with mandatory PII scrubbing (13 Dec 2026).
// Every log line is one JSON object: {ts, level, event, ...fields}.
// Scrubbing is defence-in-depth, not a licence to log personal data:
// callers log counts, ids of *kinds*, statuses and timings only. Any
// string value still passes through maskPii(), and any field whose key
// looks like a secret/identifier is replaced wholesale, recursively.
import { maskPii } from "./pii.js";

const SENSITIVE_KEY = /(password|passwd|secret|token|api[_-]?key|authorization|cookie|pnr|email|phone|name|address|session|credential)/i;
const MAX_STRING = 500;

export function scrubLogValue(value: unknown, key = ""): unknown {
  if (key && SENSITIVE_KEY.test(key)) return "[redacted]";
  if (typeof value === "string") {
    // maskPii handles emails, phones, labelled PNRs, names, ticket numbers.
    const masked = maskPii(value).masked;
    return masked.length > MAX_STRING ? `${masked.slice(0, MAX_STRING)}…[truncated]` : masked;
  }
  if (typeof value === "number" || typeof value === "boolean" || value == null) return value;
  if (value instanceof Error) {
    return { name: value.name, message: scrubLogValue(value.message) };
  }
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => scrubLogValue(v));
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 30)) {
      out[k] = scrubLogValue(v, k);
    }
    return out;
  }
  return String(value).slice(0, MAX_STRING);
}

export type LogLevel = "info" | "warn" | "error";
export type LogSink = (line: string) => void;

const defaultSink: LogSink = (line) => {
  // Single write per line so concurrent requests cannot interleave.
  process.stdout.write(`${line}\n`);
};

export function logEvent(
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {},
  sink: LogSink = defaultSink,
): void {
  try {
    const record = {
      ts: new Date().toISOString(),
      level,
      event: String(event).slice(0, 80),
      ...(scrubLogValue(fields) as Record<string, unknown>),
    };
    sink(JSON.stringify(record));
  } catch {
    // Logging must never break the request path.
  }
}

export const logger = {
  info: (event: string, fields?: Record<string, unknown>) => logEvent("info", event, fields),
  warn: (event: string, fields?: Record<string, unknown>) => logEvent("warn", event, fields),
  error: (event: string, fields?: Record<string, unknown>) => logEvent("error", event, fields),
};
