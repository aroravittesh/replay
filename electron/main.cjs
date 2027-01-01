// Replay desktop shell (Electron). Launches the local server and shows it in an app window.
// Stage 1 (dev): needs a local Postgres (docker compose up -d db) and `npm install` done.
const { app, BrowserWindow, shell } = require("electron");
const { spawn } = require("node:child_process");
const { join } = require("node:path");
const http = require("node:http");

const PORT = process.env.REPLAY_PORT || "4000";
const ROOT = join(__dirname, "..");
let server;

function startServer() {
  server = spawn(process.platform === "win32" ? "npx.cmd" : "npx", ["tsx", "server/start.ts"], {
    cwd: ROOT,
    env: { ...process.env, REPLAY_DESKTOP: "1", REPLAY_PORT: PORT },
    stdio: "inherit",
    shell: process.platform === "win32",
  });
  server.on("exit", (code) => code && console.error("Replay server exited with", code));
}

function waitForServer(timeoutMs = 30000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => http
      .get({ host: "127.0.0.1", port: PORT, path: "/api/health" }, (res) => { res.resume(); resolve(); })
      .on("error", () => (Date.now() - started > timeoutMs ? reject(new Error("server did not start")) : setTimeout(tick, 400)));
    tick();
  });
}

async function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 900, minHeight: 600,
    title: "Replay", backgroundColor: "#f1f1ee", autoHideMenuBar: true,
    webPreferences: { contextIsolation: true },
  });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: "deny" }; });
  await win.loadURL(`http://127.0.0.1:${PORT}/#/app`);
}

app.whenReady().then(async () => {
  startServer();
  try { await waitForServer(); } catch (err) { console.error(err); }
  await createWindow();
  app.on("activate", () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});
app.on("window-all-closed", () => { server && server.kill(); app.quit(); });
app.on("before-quit", () => server && server.kill());
