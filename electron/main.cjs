// Replay desktop shell (Electron). Starts an embedded Postgres, launches the Replay server, and
// shows it in an app window. No Docker, no terminal, no Node install needed by the user.
//   • Packaged  : runs the prebuilt bundle (build/server.mjs) with Electron's own Node.
//   • Dev        : runs the TypeScript straight from source with tsx (npm run desktop).
const { app, BrowserWindow, ipcMain, shell, dialog } = require("electron");
const { spawn } = require("node:child_process");
const { join } = require("node:path");
const { mkdirSync } = require("node:fs");
const { existsSync, readdirSync } = require("node:fs");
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

// Playwright's Chromium lives in the app's data folder, not inside the installer. Bundling the
// macOS Chromium .app breaks electron-builder (it can't recreate the framework symlinks), and it
// keeps the download ~150 MB lighter. We fetch it once, on first launch.
function browsersPath() {
  return join(app.getPath("userData"), "pw-browsers");
}

function hasChromium(dir) {
  try { return existsSync(dir) && readdirSync(dir).some((n) => n.startsWith("chromium")); }
  catch { return false; }
}

async function ensureChromium() {
  const dir = browsersPath();
  if (hasChromium(dir)) return;

  // First run only: branded splash with a live progress bar + log while the test browser downloads.
  const splash = new BrowserWindow({
    width: 480, height: 430, resizable: false, frame: false, center: true,
    backgroundColor: "#f1f1ee", title: "Replay",
  });
  await splash.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(SPLASH_HTML));

  try {
    await new Promise((resolve, reject) => {
      const cli = join(ROOT, "node_modules", "playwright", "cli.js");
      const p = spawn(process.execPath, [cli, "install", "chromium"], {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", PLAYWRIGHT_BROWSERS_PATH: dir },
        stdio: ["ignore", "pipe", "pipe"],
      });
      // Playwright streams a progress line like "|████| 42% of 150.5 MiB" — pull the percent out for
      // the bar, and mirror the raw output into the on-screen log.
      const push = (buf) => {
        const text = buf.toString();
        const m = text.match(/(\d{1,3})\s*%/);
        const pct = m ? Math.min(100, parseInt(m[1], 10)) : -1;
        if (!splash.isDestroyed()) {
          splash.webContents
            .executeJavaScript("window.__update(" + pct + "," + JSON.stringify(text) + ")")
            .catch(() => {});
        }
      };
      p.stdout.on("data", push);
      p.stderr.on("data", push);
      p.on("exit", (code) => (code === 0 ? resolve() : reject(new Error("browser download failed (exit " + code + ")"))));
      p.on("error", reject);
    });
  } finally {
    if (!splash.isDestroyed()) splash.close();
  }
}

// Splash markup: brand tile (matches the website mark), progress bar, and a live log tail.
const SPLASH_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
  :root{--ink:#121214;--green:#10a05a;--paper:#f1f1ee}
  *{box-sizing:border-box}
  body{margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;
       gap:12px;padding:26px;font:14px -apple-system,Segoe UI,system-ui,sans-serif;background:var(--paper);color:var(--ink)}
  .tile{width:62px;height:62px;border-radius:18px;background:var(--ink);display:flex;align-items:center;justify-content:center}
  .name{font-size:22px;font-weight:700;letter-spacing:-0.4px}
  .status{color:#3a3a3a}
  .sub{font-size:12px;color:#6b6b6b;margin-top:-4px}
  .barwrap{width:100%;height:8px;border-radius:99px;background:#e2dfd6;overflow:hidden;position:relative}
  #bar{height:100%;width:0;background:var(--green);border-radius:99px;transition:width .2s ease}
  #bar.indet{position:absolute;width:35%;animation:slide 1.1s ease-in-out infinite}
  @keyframes slide{0%{left:-35%}100%{left:100%}}
  #pct{font-size:12px;color:#6b6b6b;font-variant-numeric:tabular-nums}
  #log{width:100%;height:92px;overflow:hidden;background:#151517;color:#c9cdd2;border-radius:10px;
       padding:10px 12px;font:11px ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;line-height:1.5}
</style></head><body>
  <div class="tile"><svg width="34" height="27" viewBox="0 0 28 22" fill="none" stroke="#10a05a" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5 L6 11 L12 17"/><path d="M21 5 L15 11 L21 17"/></svg></div>
  <div class="name">Replay</div>
  <div class="status">Setting things up for the first time…</div>
  <div class="sub">Downloading the test browser (about 150 MB)</div>
  <div class="barwrap"><div id="bar" class="indet"></div></div>
  <div id="pct">Starting…</div>
  <pre id="log"></pre>
  <script>
    window.__update = (pct, line) => {
      const bar = document.getElementById('bar');
      if (typeof pct === 'number' && pct >= 0) {
        bar.classList.remove('indet');
        bar.style.width = pct + '%';
        document.getElementById('pct').textContent = pct + '%';
      }
      if (line) {
        const log = document.getElementById('log');
        const text = (log.textContent + String(line).replace(/\\r/g, '\\n'))
          .split('\\n').map(s => s.replace(/\\s+$/, '')).filter(Boolean);
        log.textContent = text.slice(-5).join('\\n');
      }
    };
  </script>
</body></html>`;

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
    // Point the bundle at the packaged assets, and at the Chromium we fetched into the data folder.
    Object.assign(env, {
      ELECTRON_RUN_AS_NODE: "1",
      REPLAY_SCHEMA: join(ROOT, "build", "schema.sql"),
      REPLAY_WEB_DIR: join(ROOT, "web", "dist"),
      PLAYWRIGHT_BROWSERS_PATH: browsersPath(),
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
    if (!isDev) await ensureChromium();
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
