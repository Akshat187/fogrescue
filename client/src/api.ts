import type { Actions } from "../../server/src/actions";
import type { ActionDefinition } from "../../server/src/runtime";

export type ApiRequest<TActions, TName extends keyof TActions> =
  TActions[TName] extends ActionDefinition<infer Request, any>
    ? Request
    : TActions[TName] extends (args: infer Request) => Promise<unknown>
      ? Request
      : never;
export type ApiResponse<TActions, TName extends keyof TActions> =
  TActions[TName] extends { handler: (...args: any[]) => Promise<infer Response> }
    ? Response
    : TActions[TName] extends (...args: any[]) => Promise<infer Response>
      ? Response
      : never;

type ActionClient<TActions> = {
  [TName in keyof TActions]: TActions[TName] extends {
    handler: (ctx: any, args: infer Request) => Promise<infer Response>;
  }
    ? (args: Request) => Promise<Response>
    : never;
};

// Owner mode (standalone): the site operator can paste the deployment's
// admin token on the Cases page; it is kept in sessionStorage only (gone
// when the tab closes) and sent as a header the server verifies against
// FOGRESCUE_ADMIN_TOKEN. Passengers never need it — their cases use
// per-case access tokens. There is no user-account login to fake here.
const ADMIN_TOKEN_KEY = "fogrescue.adminToken";

export function setAdminToken(token: string | null): void {
  try {
    if (token) sessionStorage.setItem(ADMIN_TOKEN_KEY, token);
    else sessionStorage.removeItem(ADMIN_TOKEN_KEY);
  } catch {
    // sessionStorage unavailable (private mode): owner mode just won't stick.
  }
}

function adminToken(): string | null {
  try {
    return sessionStorage.getItem(ADMIN_TOKEN_KEY);
  } catch {
    return null;
  }
}

async function callAction(action: string, args: unknown): Promise<unknown> {
  const token = adminToken();
  const response = await fetch("/actions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { "x-fogrescue-admin-token": token } : {}),
    },
    body: JSON.stringify({ action, args }),
  });
  const payload = (await response.json().catch(() => ({}))) as { result?: unknown; error?: string };
  if (!response.ok) throw new Error(payload.error ?? `Request failed with HTTP ${response.status}.`);
  return payload.result;
}

export const api = new Proxy(
  {},
  {
    get: (_target, property) => {
      if (typeof property !== "string") return undefined;
      return (args: unknown) => callAction(property, args);
    },
  },
) as ActionClient<typeof Actions>;

