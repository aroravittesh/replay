// Starts everything: npm start
import "./env.ts"; // must be first — loads .env before other modules read process.env
import { app } from "./api.ts";
import { setUpDatabase } from "./db.ts";
import { startWorker } from "./worker.ts";

// Deployed hosts (Railway, Render, Fly…) set PORT and need 0.0.0.0. Locally we stay on 127.0.0.1.
const port = Number(process.env.PORT ?? process.env.REPLAY_PORT ?? 4000);
const host = process.env.REPLAY_HOST ?? (process.env.PORT ? "0.0.0.0" : "127.0.0.1");

// Stop at once on Ctrl+C. Otherwise the browser closes first, and the run carries on without it
// and records failures that aren't real. The next start marks that run as stopped
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => process.exit(0));

await setUpDatabase();

// Claim the port first: a second copy started by accident must stop here,
// before its worker touches the first copy's runs
await new Promise<void>((resolve) => {
  app.listen(port, host, (err) => {
    if (!err) return resolve();
    console.error((err as { code?: string }).code === "EADDRINUSE"
      ? `Port ${port} is taken. Replay is probably already running in another terminal.`
      : `Can't start on port ${port}: ${err.message}`);
    process.exit(1);
  });
});
console.log(`Replay is running at http://localhost:${port}  (Ctrl+C to stop)`);

// The lightweight "cloud" (accounts + AI proxy) runs with REPLAY_NO_WORKER=1 — no browser needed.
if (!process.env.REPLAY_NO_WORKER) await startWorker();
