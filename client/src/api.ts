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

async function callAction(action: string, args: unknown): Promise<unknown> {
  const response = await fetch("/actions", {
    method: "POST",
    headers: { "content-type": "application/json" },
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

