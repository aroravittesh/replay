// Embedded Postgres for the desktop app — no Docker, no system Postgres. The database lives in the
// app's per-user data folder and persists across launches. First run does a one-time initdb.
const { app } = require("electron");
const { join } = require("node:path");
const { existsSync } = require("node:fs");

const PORT = Number(process.env.REPLAY_PG_PORT || 54329); // uncommon port, unlikely to clash
let instance;

async function startPostgres(onLog = () => {}) {
  const { default: EmbeddedPostgres } = await import("embedded-postgres");
  const databaseDir = join(app.getPath("userData"), "pgdata");
  const firstRun = !existsSync(join(databaseDir, "PG_VERSION"));

  instance = new EmbeddedPostgres({
    databaseDir,
    user: "replay",
    password: "replay",
    port: PORT,
    persistent: true,
    // The binaries ship as symlinks; recreate them if packaging/copying broke them.
    autoRehydrateSymlinks: true,
    onLog,
    onError: (e) => console.error("[postgres]", e),
  });

  if (firstRun) {
    onLog("Setting up the database for the first time…");
    await instance.initialise();
    await instance.start();
    try { await instance.createDatabase("replay"); }
    catch (e) { console.error("[postgres] createDatabase:", e); } // harmless if it already exists
  } else {
    await instance.start();
  }
  return `postgres://replay:replay@127.0.0.1:${PORT}/replay`;
}

async function stopPostgres() {
  if (!instance) return;
  try { await instance.stop(); } catch (e) { console.error("[postgres] stop:", e); }
  instance = undefined;
}

module.exports = { startPostgres, stopPostgres };
