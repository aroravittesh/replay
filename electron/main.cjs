// Replay desktop shell (Electron). Starts an embedded Postgres, launches the Replay server, and
// shows it in an app window. No Docker, no terminal, no Node install needed by the user.
//   • Packaged  : runs the prebuilt bundle (build/server.mjs) with Electron's own Node.
//   • Dev        : runs the TypeScript straight from source with tsx (npm run desktop).
const { app, BrowserWindow, ipcMain, shell, dialog } = require("electron");
const { spawn } = require("node:child_process");
const { join } = require("node:path");
const { mkdirSync } = require("node:fs");
const http = require("node:http");
const { startPostgres, stopPostgres } = require("./pg.cjs");

app.setName("Replay"); // so menus / About say "Replay", not "Electron" (dev)

const isDev = !app.isPackaged;
const PORT = Number(process.env.REPLAY_PORT || 4000);
const BACKEND = process.env.REPLAY_CLOUD_URL || "https://replay-gjt6.onrender.com";
const ROOT = join(__dirname, "..");
let server;

// Provider sign-in opens in the real system browser (Google blocks OAuth in embedded windows). The
// backend sends the browser back to our loopback (/api/desktop-auth on this local server), which
// stores the session; the login screen polls /api/me and continues once it lands.
ipcMain.handle("replay:oauth", (_e, provider) => {
  if (provider !== "google" && provider !== "github") return;
  return shell.openExternal(`${BACKEND}/api/auth/${provider}?desktop=${PORT}`);
});

async function startServer() {
  const runCwd = join(app.getPath("userData"), "work"); // screenshots & run output land here
  mkdirSync(runCwd, { recursive: true });

  const databaseUrl = await startPostgres((line) => console.log("[postgres]", line));

  const env = { ...process.env, REPLAY_DESKTOP: "1", REPLAY_PORT: String(PORT), DATABASE_URL: databaseUrl, REPLAY_CLOUD_URL: BACKEND, REPLAY_ENV_FILE: join(ROOT, ".env") };

  if (isDev) {
    server = spawn(process.platform === "win32" ? "npx.cmd" : "npx", ["tsx", "server/start.ts"], {
      cwd: ROOT, env, stdio: "inherit", shell: process.platform === "win32",
    });
  } else {
    // Point the bundle at the packaged assets, and tell Playwright its browser lives in node_modules
    // (installed there during the build with PLAYWRIGHT_BROWSERS_PATH=0).
    Object.assign(env, {
      ELECTRON_RUN_AS_NODE: "1",
      REPLAY_SCHEMA: join(ROOT, "build", "schema.sql"),
      REPLAY_WEB_DIR: join(ROOT, "web", "dist"),
      PLAYWRIGHT_BROWSERS_PATH: "0",
    });
    server = spawn(process.execPath, [join(ROOT, "build", "server.mjs")], { cwd: runCwd, env, stdio: "inherit" });
  }
  server.on("exit", (code) => code && console.error("Replay server exited with", code));
}

function waitForServer(timeoutMs = 45000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const tick = () => http
      .get({ host: "127.0.0.1", port: PORT, path: "/api/health" }, (res) => { res.resume(); resolve(); })
      .on("error", () => (Date.now() - started > timeoutMs ? reject(new Error("server did not start")) : setTimeout(tick, 500)));
    tick();
  });
}

async function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 860, minWidth: 900, minHeight: 600,
    title: "Replay", backgroundColor: "#f1f1ee", autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, preload: join(__dirname, "preload.cjs") },
  });
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: "deny" }; });
  await win.loadURL(`http://127.0.0.1:${PORT}/#/app`);
}

app.whenReady().then(async () => {
  // Dev run shows the Electron dock icon otherwise; packaged builds use the bundled icon.
  if (isDev && process.platform === "darwin" && app.dock) {
    try { app.dock.setIcon(join(__dirname, "icon.png")); } catch { /* ignore */ }
  }
  try {
    await startServer();
    await waitForServer();
  } catch (err) {
    console.error(err);
    dialog.showErrorBox("Replay couldn't start", String((err && err.message) || err));
    app.quit();
    return;
  }
  await createWindow();
  app.on("activate", () => BrowserWindow.getAllWindows().length === 0 && createWindow());
});

async function shutdown() {
  if (server) { server.kill(); server = undefined; }
  await stopPostgres();
}
app.on("window-all-closed", async () => { await shutdown(); app.quit(); });
app.on("before-quit", (e) => { if (server) { e.preventDefault(); shutdown().finally(() => app.exit(0)); } });
