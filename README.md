# FogRescue

<p align="center">
  <strong>Know your rights when fog disrupts your flight.</strong><br />
  A passenger-first flight disruption assistant built for India.
</p>

<p align="center">
  <a href="https://fogrescue-akshat.centralindia.cloudapp.azure.com">Live application</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/Akshat187/fogrescue">Source code</a>
  &nbsp;·&nbsp;
  <a href="DEPLOY.md">Deployment guide</a>
</p>

---

## What is FogRescue?

FogRescue helps Indian air passengers understand their rights when a flight is delayed or cancelled. Paste an airline SMS or enter the disruption details; FogRescue extracts the relevant facts, checks them against the applicable **DGCA Civil Aviation Requirements (CAR)** rules, and explains the next steps.

It can help you understand whether you may be entitled to an alternate flight, a refund, meals, or hotel accommodation, and prepare documents for an airline follow-up or an AirSewa grievance.

**Important:** FogRescue provides information and prepares drafts. It does not submit claims or contact an airline on your behalf. The airline's confirmed reason for disruption matters: fog is an extraordinary circumstance when it is the proven cause, so cash compensation may not be payable. FogRescue does not assume fog was the cause just because weather conditions are poor. Unclear cases are flagged for human review.

<p align="center">
  <a href="https://fogrescue-akshat.centralindia.cloudapp.azure.com"><strong>Open FogRescue →</strong></a>
</p>

## How it works

1. **Share the disruption details** — paste a cancellation or delay message.
2. **Extract flight information** — identify the flight facts and the airline-stated reason.
3. **Check DGCA rules** — evaluate the facts against the deterministic passenger-rights rules table.
4. **Understand the result** — see the applicable entitlement, supporting rule clauses, uncertainty, and any need for human review.
5. **Take the next step** — save the case, track deadlines, and prepare a follow-up or grievance pack.

## Features

### Passenger rights and case management
- Extracts useful details from airline cancellation and delay messages.
- Provides a clause-cited DGCA entitlement explanation.
- Shows uncertainty, the airline's stated reason, and a human-review outcome when the rules table cannot decide.
- Saves cases for signed-in users, with claim-letter drafts and a seven-step progress tracker.
- Tracks refund deadlines and suggested next actions using **Indian Standard Time (IST)**.
- Checks airline replies for missing information and prepares follow-up drafts.
- Creates an AirSewa-ready grievance pack and a shareable rights report.
- WhatsApp sharing and copyable reports are built from flight facts only; they cannot include the passenger's PNR, name, or contact details.

### Fog and flight information
- Airport weather page covering 20 Indian airports.
- Observed METAR data with an Open-Meteo forecast fallback.
- Visibility, temperature, wind, source, observation time, and data freshness labels.
- A schematic airport map with fog-risk filters.
- Optional IMD provider integration, disabled unless fully configured.
- Optional FlightAware flight-status integration, enabled only when the required provider configuration is present.

**Weather is context, not proof.** The FogRescue fog-risk indicator is not an official IMD, DGCA, or airport warning. Weather data never proves why a flight was disrupted and never determines passenger entitlements.

### Accounts, privacy, and security
- Guest access to passenger-rights checks; account registration/login for saved cases.
- Passwords stored as scrypt hashes and sessions managed with HttpOnly, SameSite=Lax cookies.
- PNR encryption at rest using AES-256-GCM. If a valid encryption key is not configured, PNRs are not stored.
- PNRs are masked in views and exports.
- Case access keys are stored as SHA-256 hashes; repeated incorrect attempts trigger a temporary lock.
- AI usage limits and abuse protections, with optional Cloudflare Turnstile verification.
- Account data export and account deletion.
- Configurable case retention, scheduled cleanup, and encrypted off-site backups when fully configured.
- Owner-only operational metrics that expose counts and configuration status, not secrets or personal data.

## Technology

| Layer | Technology |
| --- | --- |
| Frontend | React 19, TypeScript, Vite |
| Server | Node.js HTTP server, TypeScript |
| Validation | Zod |
| Database | SQLite, Drizzle ORM, Node.js `node:sqlite` |
| UI icons | Lucide |
| Optional text inference | OpenAI-compatible API |
| Weather sources | AviationWeather METAR, Open-Meteo, optional IMD |
| Optional flight status | FlightAware AeroAPI |

The project uses public npm dependencies and does not require a hosted-runtime SDK.

## Run locally

### Requirements

- Node.js **22.12 or newer**
- npm **10 or newer**

### 1. Clone the repository

```bash
git clone https://github.com/Akshat187/fogrescue.git
cd fogrescue
```

### 2. Install dependencies

```bash
npm ci
```

### 3. Build the application

```bash
npm run build
```

### 4. Start the server

```bash
npm start
```

Open [http://localhost:8787](http://localhost:8787).

### Development mode

Start the backend and frontend in separate terminals:

**Terminal 1 — API/server**
```bash
npm run dev
```

**Terminal 2 — Vite client**
```bash
npm run dev:client
```

The client is available at [http://127.0.0.1:5173](http://127.0.0.1:5173) and proxies `/actions` to the Node server on port `8787`.

## Useful commands

| Command | Description |
| --- | --- |
| `npm run dev` | Start the server in development mode |
| `npm run dev:client` | Start the Vite development server |
| `npm run build` | Build client and server |
| `npm start` | Start the built server |
| `npm run typecheck` | Run TypeScript checks for client and server |
| `npm test` | Run the test suite |
| `npm run test:browser` | Run Playwright browser tests |
| `npm run purge` | Run the retention cleanup command |
| `npm run backup` | Create a database backup |
| `npm run loadtest` | Run the load-test script |

Run the main checks before submitting changes:

```bash
npm run typecheck
npm test
npm run build
```

## Configuration

FogRescue reads configuration from environment variables; it **does not load a `.env` file automatically**. Use [`.env.example`](.env.example) as the reference for all available settings.

Common settings:

| Variable | Purpose |
| --- | --- |
| `PORT` | HTTP server port (default: `8787`) |
| `HOST` | Bind address (default: `0.0.0.0`) |
| `FOGRESCUE_DB_PATH` | SQLite database path |
| `FOGRESCUE_PNR_KEY` | Base64-encoded 32-byte AES-256-GCM key for PNR encryption |
| `FOGRESCUE_ADMIN_TOKEN` | Enables owner-only site-health and maintenance actions |
| `FOGRESCUE_OWNER_ID` | Stable owner identity used for owner-bound cases |
| `INFERENCE_API_KEY` | Optional OpenAI-compatible inference API key |
| `INFERENCE_MODEL` | Optional inference model name |
| `INFERENCE_BASE_URL` | Optional inference API base URL |

Generate a PNR encryption key with:

```bash
openssl rand -base64 32
```

Keep encryption and admin keys secret. Do not commit real credentials, API keys, database files, or production environment values to Git.

Without inference configuration, FogRescue uses deterministic fallbacks for message extraction and airline-reply analysis. **Passenger entitlements are always determined by the deterministic DGCA rules table, never by an AI model.**

Optional integrations for backups, email, Turnstile, IMD weather, and FlightAware are documented in [`.env.example`](.env.example) and [`DEPLOY.md`](DEPLOY.md). Optional integrations are designed to fail closed when required configuration is incomplete.

## Data, migrations, and deployment

- SQLite migrations in `drizzle/` are applied automatically when the server starts.
- Back up the database before upgrading a deployment with saved cases.
- Use persistent storage for `FOGRESCUE_DB_PATH`.
- Deploy behind HTTPS before making the application publicly available.
- Review [`DEPLOY.md`](DEPLOY.md) for production setup, secrets, backups, retention, and the launch checklist.

## Project documentation

- [Deployment and production runbook](DEPLOY.md)
- [Weather methodology and provider notes](docs/WEATHER.md)
- [Environment variable reference](.env.example)

## Responsible use

FogRescue is an informational tool, not legal advice and not a guarantee that an airline will grant a particular claim. Outcomes depend on the actual circumstances, airline communications, applicable DGCA rules, and supporting evidence. Verify important decisions with the airline or the appropriate authority. Review every generated draft before sending it.

## Contributing

Contributions, bug reports, and suggestions are welcome. Please open an issue describing the problem or proposed improvement. For code changes, include the steps to reproduce the issue and run the relevant checks before opening a pull request.

## License

No license is currently specified in this repository. Contact the repository owner before redistributing or reusing the code.
