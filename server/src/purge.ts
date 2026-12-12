// Retention sweeper CLI (Phase 2 standalone).
//
// Deletes resolved/closed cases untouched for over 180 days (with their
// timelines), expired human-check challenges, and AI-usage rows older
// than 90 days — the same purgeOldCases action the owner can call with
// the admin token. Local shell access is the credential here, so no
// token is needed; schedule it daily from cron/systemd (see DEPLOY.md):
//
//   npm run build   # once, and after every upgrade
//   npm run purge
//
// It opens the same SQLite database as the server (FOGRESCUE_DB_PATH);
// SQLite WAL + busy_timeout make a brief overlap with the running
// server safe, but do not run two sweepers at once.
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Actions } from "./actions.js";
import { createActionContext, createDatabase, dispatchAction, ownerIdentity } from "./runtime.js";

export async function runPurge(): Promise<{ deletedCases: number; deletedEvents: number; ok: true }> {
  const database = createDatabase();
  try {
    const context = createActionContext(database, { isAdmin: true, ownerId: ownerIdentity() });
    return (await dispatchAction(Actions, context, "purgeOldCases", {})) as {
      deletedCases: number;
      deletedEvents: number;
      ok: true;
    };
  } finally {
    database.close();
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runPurge()
    .then((result) => {
      console.log(
        `FogRescue retention sweep complete: deleted ${result.deletedCases} case(s), ${result.deletedEvents} timeline event(s).`,
      );
    })
    .catch((error) => {
      console.error("FogRescue retention sweep failed.", error);
      process.exitCode = 1;
    });
}
