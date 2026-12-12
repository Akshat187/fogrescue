# FogRescue

India's fog-disruption passenger caseworker.

Paste an airline cancellation or delay SMS and FogRescue extracts the flight
details, checks the official DGCA passenger-rights rules (CAR Section 3,
Series M, Part IV) clause by clause, and tells you exactly what you are
entitled to — alternate flight or full refund, meals, hotel, and refund
deadlines. Fog is an extraordinary circumstance, so there is no cash
compensation for fog cancellations; FogRescue states that honestly instead
of promising money that is not owed.

Features:

- Evidence extraction from cancellation/delay messages
- Clause-cited DGCA entitlement verdict with uncertainty shown
- Saved cases with claim-letter drafts and refund-deadline tracking
- Airline-reply gap check with follow-up drafts
- AirSewa-ready grievance pack
- DGCA rights guide and FAQ

FogRescue prepares drafts and packs; sending stays in the passenger's hands,
so you always know what went out in your name.

## Standalone stack

- React 19 + TypeScript + Vite client
- Node.js HTTP server with typed, Zod-validated actions
- SQLite database through Drizzle ORM and Node's built-in `node:sqlite`
- Public npm dependencies only; no hosted-runtime SDK or local file paths
- Text SVG hero asset, so the repository contains no required binary image

## Requirements

- Node.js 22.12 or newer
- npm 10 or newer

## Install and run

```bash
npm ci
npm run build
npm start
```

Then open <http://localhost:8787>.

For development, run the API/server and Vite client in two terminals:

```bash
npm run dev
npm run dev:client
```

The Vite client is at <http://127.0.0.1:5173> and proxies `/actions` to the
Node server on port 8787.

## Checks

```bash
npm run typecheck
npm test
npm run build
```

## Configuration

Copy `.env.example` values into your shell or deployment environment. The app
does not load a `.env` file itself.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8787` | HTTP port |
| `HOST` | `0.0.0.0` | HTTP bind address |
| `FOGRESCUE_DB_PATH` | `data/fogrescue.db` | SQLite database path |
| `INFERENCE_API_KEY` | unset | Optional OpenAI-compatible API key |
| `INFERENCE_MODEL` | unset | Optional inference model name |
| `INFERENCE_BASE_URL` | `https://api.openai.com/v1` | Optional compatible API base URL |

Without inference configuration, FogRescue uses conservative deterministic
fallbacks for message extraction and airline-reply analysis. Entitlements are
always decided by the deterministic DGCA rules table, never by a model.

The SQLite migrations in `drizzle/` are applied automatically on server
startup. Back up the database file before upgrading a deployment with saved
cases.

## Deployment note

This is currently a single-user application with no built-in authentication.
Do not expose a deployment containing real passenger cases to the public
internet without adding authentication or placing it behind an authenticated
reverse proxy. Use persistent storage for `FOGRESCUE_DB_PATH`.
