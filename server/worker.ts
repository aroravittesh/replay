import { explore } from "../engine/explore.ts";
import { generateTests } from "../engine/generate.ts";
import { analyse } from "../engine/report.ts";
import { looksWrong, makeBaseline, runSuite, type RunOutput, type Suite } from "../engine/run.ts";
import type { Step } from "../engine/steps.ts";
import { query, transaction } from "./db.ts";
import { scheduleBackup } from "./sync.ts";

const DESKTOP = !!process.env.REPLAY_DESKTOP;

type Job = {
  id: number;
  project_id: number;
  kind: "learn" | "check";
  target_url: string;
  vars: Record<string, string>;
  clicks: boolean;
  allow: string[];
  login: Step[] | null;
  secrets: Record<string, string> | null; // login values entered in the app
  reset: string | null;
};

// Take the oldest waiting run. SKIP LOCKED means two workers can never take the same one,
// so Postgres is all the queue we need for now
async function nextJob(): Promise<Job | undefined> {
  const [job] = await query<Job>(`
    UPDATE runs SET status = 'running', started_at = now()
    FROM projects
    WHERE runs.id = (SELECT id FROM runs WHERE status = 'queued' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
      AND projects.id = runs.project_id
    RETURNING runs.id, project_id, kind, target_url, vars, clicks, allow, login, projects.secrets, reset`);
  return job;
}

async function work(job: Job, log: (line: string) => void): Promise<void> {
  const options = {
    // Login values entered in the app (job.secrets) resolve the $NAMEs in the login steps;
    // .env still works too, and a run's own vars win last.
    vars: { ...process.env, ...(job.secrets ?? {}), ...job.vars },
    outDir: `output/runs/${job.id}`,
    headless: true,
    log,
  };
  await (job.kind === "learn" ? learn(job, options) : check(job, options));
}

type Options = { vars: Record<string, string | undefined>; outDir: string; headless: boolean; log: (line: string) => void };

async function learn(job: Job, options: Options): Promise<void> {
  const exploration = await explore(job.target_url, {
    ...options, maxDepth: 4, maxPages: 20, maxPerPattern: 2,
    maxClicksPerPage: job.clicks ? 25 : 0, login: job.login ?? undefined, allow: job.allow,
    reset: job.reset ?? undefined,
  });
  await query("UPDATE runs SET exploration = $2 WHERE id = $1", [job.id, JSON.stringify(exploration)]);

  const suite = await generateTests(exploration, options.log);
  const output = await runSuite(suite, options);
  const baseline = makeBaseline(suite, output.results);
  if (baseline.tests.length === 0) {
    await saveResults(job.id, output, []);
    throw new Error("No test passed, so the old baseline was kept. Is the site working?");
  }

  await transaction(async (db) => {
    await db.query("UPDATE tests SET active = false WHERE project_id = $1", [job.project_id]);
    for (const t of baseline.tests) {
      await db.query(
        `INSERT INTO tests (project_id, learned_in, name, source, steps, known_errors) VALUES ($1, $2, $3, $4, $5, $6)`,
        [job.project_id, job.id, t.name, t.source ?? "ai", JSON.stringify(t.steps), JSON.stringify(t.knownErrors ?? [])],
      );
    }
  });
  await saveResults(job.id, output, []);
  options.log(`Baseline: saved ${baseline.tests.length} passing tests`);
}

async function check(job: Job, options: Options): Promise<void> {
  const tests = await query<{ id: number; name: string; source: "ai" | "observed"; steps: Step[]; known_errors: string[] }>(
    "SELECT id, name, source, steps, known_errors FROM tests WHERE project_id = $1 AND active ORDER BY id", [job.project_id]);
  if (tests.length === 0) throw new Error("This project has no baseline yet. Run learn first.");

  const suite: Suite = {
    baseUrl: new URL(job.target_url).origin,
    login: job.login ?? undefined,
    reset: job.reset ?? undefined,
    tests: tests.map((t) => ({ name: t.name, source: t.source, steps: t.steps, knownErrors: t.known_errors })),
  };
  const output = await runSuite(suite, options);
  await saveResults(job.id, output, tests.map((t) => t.id));
  if (looksWrong(output.results)) {
    options.log("WARNING: most tests failed. Check that the site is up, the login works, and this is the same app.");
  }

  const bugs = await analyse(output, options.log);
  for (const { title, severity, ...detail } of bugs) {
    await query("INSERT INTO bugs (run_id, title, severity, detail) VALUES ($1, $2, $3, $4)",
      [job.id, title, severity, JSON.stringify(detail)]);
  }
  options.log(`${bugs.length} likely bug${bugs.length === 1 ? "" : "s"} found`);
}

async function saveResults(runId: number, output: RunOutput, testIds: number[]): Promise<void> {
  await transaction(async (db) => {
    for (const [i, r] of output.results.entries()) {
      await db.query(
        "INSERT INTO results (run_id, test_id, position, name, status, detail) VALUES ($1, $2, $3, $4, $5, $6)",
        [runId, testIds[i] ?? null, i, r.name, r.status, JSON.stringify(r)],
      );
    }
  });
}

export async function startWorker(): Promise<void> {
  // Only one worker for now, so anything still "running" was cut off when it last stopped
  await query("UPDATE runs SET status = 'error', error = 'Replay was stopped during this run', finished_at = now() WHERE status = 'running'");

  for (;;) {
    const job = await nextJob().catch((err) => {
      console.error("Worker can't reach the database:", err.message);
      return undefined;
    });
    if (!job) {
      await new Promise((r) => setTimeout(r, 1000));
      continue;
    }

    // Save log lines one after another, so they stay in order
    let saving: Promise<unknown> = Promise.resolve();
    const log = (line: string) => {
      console.log(`[run ${job.id}] ${line}`);
      saving = saving.then(() => query("UPDATE runs SET log = log || $2::text WHERE id = $1", [job.id, line])).catch(() => {});
    };

    let error: string | null = null;
    try {
      log(`${job.kind} ${job.target_url}`);
      await work(job, log);
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      log(`ERROR: ${error}`);
    }
    await saving;
    await query("UPDATE runs SET status = $2, error = $3, finished_at = now() WHERE id = $1",
      [job.id, error ? "error" : "done", error]).catch((err) => console.error(err.message));

    // Mirror the finished run (and any new baseline) up to the account, so history follows the user.
    if (DESKTOP) {
      const [owner] = await query<{ owner_id: number }>("SELECT owner_id FROM projects WHERE id = $1", [job.project_id]).catch(() => []);
      if (owner) scheduleBackup(owner.owner_id);
    }
  }
}
