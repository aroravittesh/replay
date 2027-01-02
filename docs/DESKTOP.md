# Replay Desktop (Mac & Windows)

Replay ships as a normal desktop app. The installer bundles **everything** — an embedded
PostgreSQL, the Replay server, and the Chromium that Playwright drives — so users need no Docker,
no terminal, and no Node install. On first launch the app does a one-time database setup in its
per-user data folder, then just works.

## How it's wired

- **`electron/main.cjs`** — starts an embedded Postgres, launches the server, opens the window.
- **`electron/pg.cjs`** — embedded Postgres lifecycle (data in the app's user-data folder, persisted).
- **`build/server.mjs`** — the server + engine, bundled by esbuild so no `tsx` is needed at runtime.
  Electron runs it with its own Node (`ELECTRON_RUN_AS_NODE`).
- **Chromium** — installed into `node_modules` at build time with `PLAYWRIGHT_BROWSERS_PATH=0`, so it
  travels inside the app; the app sets the same env at runtime to find it.

## Run it in development (no packaging)

```bash
npm install
npm run desktop
```

This builds the dashboard, then launches Electron, which runs the server from TypeScript source via
`tsx` and starts its own Postgres. (No `docker compose` needed anymore.)

## Build installers

```bash
npm install
PLAYWRIGHT_BROWSERS_PATH=0 npx playwright install chromium   # Chromium into node_modules
npm run dist                                                 # → release/*.dmg (mac) or *.exe (win)
```

Build the Mac `.dmg` on a Mac and the Windows `.exe` on Windows (electron-builder packages for the
OS it runs on). The GitHub Actions workflow `.github/workflows/desktop.yml` does both on a
`workflow_dispatch` or a `v*` tag, and uploads the installers as artifacts.

## Notes

- The Mac build is **unsigned** (no Apple Developer account). First open: right-click the app →
  **Open** to get past Gatekeeper. Signing/notarization can be added later.
- The app is large (~300 MB) because it carries Postgres + Chromium. That's the price of "no setup".
- AI is configured in-app under **Settings** — sign in to Replay's cloud or paste your own OpenAI
  key. Nothing AI-related is baked into the installer.
