# FogRescue development notes

FogRescue is a standalone React/Vite client plus a Node.js action server.
It must remain buildable from a fresh clone with public npm dependencies only.

- Client: `client/src/`, built by Vite into `client/dist/`.
- Server actions: `server/src/actions.ts`.
- Local action runtime: `server/src/runtime.ts`.
- HTTP/static server: `server/src/index.ts`.
- Database schema and migrations: `server/src/schema.ts` and `drizzle/`.
- Deterministic DGCA rules: `server/src/rules.ts`. A model may extract facts
  or classify a reply, but it must never decide entitlements.
- Fog/weather is an extraordinary circumstance: never claim cash compensation
  is owed for a fog cancellation.
- Do not add local filesystem dependency paths or required binary assets.
- Before handing off changes, run `npm run typecheck`, `npm test`, and
  `npm run build`.
