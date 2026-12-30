// Starts everything: npx tsx --env-file=.env server/start.ts
import { app } from "./api.ts";
import { setUpDatabase } from "./db.ts";
import { startWorker } from "./worker.ts";

const port = Number(process.env.REPLAY_PORT ?? 4000);

// Stop at once on Ctrl+C. Otherwise the browser closes first, and the run carries on without it
// and records failures that aren't real. The next start marks that run as stopped
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => process.exit(0));

await setUpDatabase();

// Claim the port first: a second copy started by accident must stop here,
// before its worker touches the first copy's runs
await new Promise<void>((resolve) => {
  app.listen(port, "127.0.0.1", (err) => {
    if (!err) return resolve();
    console.error((err as { code?: string }).code === "EADDRINUSE"
      ? `Port ${port} is taken. Replay is probably already running in another terminal.`
      : `Can't start on port ${port}: ${err.message}`);
    process.exit(1);
  });
});
console.log(`Replay is running at http://localhost:${port}/api/projects  (Ctrl+C to stop)`);
await startWorker();
