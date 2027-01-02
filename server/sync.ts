// Desktop ⇄ cloud sync. The app runs and stores data locally, but mirrors each account's projects,
// baselines and run history to the hosted server so a wiped or brand-new machine gets everything
// back on sign-in. Secrets (the login values the user typed) are NEVER included — they stay on the
// machine. Matching is by project uuid, and restore is non-destructive: it fills in what's missing
// and never clobbers data a machine already has.
import { query, transaction } from "./db.ts";
import { DEFAULT_CLOUD, getSetting } from "./settings.ts";

const SNAPSHOT_VERSION = 1;
const RUNS_PER_PROJECT = 20; // recent history worth carrying across machines

type Snapshot = { version: number; projects: SnapProject[] };
type SnapProject = {
  uuid: string; name: string; url: string; clicks: boolean; allow: string[];
  login: unknown; reset: string | null;
  tests: { name: string; source: string; steps: unknown; known_errors: unknown }[];
  runs: SnapRun[];
};
type SnapRun = {
  kind: string; status: string; target_url: string; vars: unknown; error: string | null;
  created_at: string; finished_at: string | null;
  results: { position: number; name: string; status: string; detail: unknown }[];
  bugs: { title: string; severity: string; detail: unknown; verdict: string | null }[];
};

const token = () => getSetting("backend_token");

// ---- Export: build the snapshot from the local DB (no secrets) ----
export async function exportSnapshot(userId: number): Promise<Snapshot> {
  const projects = await query<{
    id: number; uuid: string; name: string; url: string; clicks: boolean;
    allow: string[]; login: unknown; reset: string | null;
  }>("SELECT id, uuid, name, url, clicks, allow, login, reset FROM projects WHERE owner_id = $1 ORDER BY id", [userId]);

  const out: SnapProject[] = [];
  for (const p of projects) {
    const tests = await query<{ name: string; source: string; steps: unknown; known_errors: unknown }>(
      "SELECT name, source, steps, known_errors FROM tests WHERE project_id = $1 AND active ORDER BY id", [p.id]);
    const runRows = await query<{ id: number; kind: string; status: string; target_url: string; vars: unknown; error: string | null; created_at: Date; finished_at: Date | null }>(
      `SELECT id, kind, status, target_url, vars, error, created_at, finished_at
       FROM runs WHERE project_id = $1 ORDER BY id DESC LIMIT $2`, [p.id, RUNS_PER_PROJECT]);
    const runs: SnapRun[] = [];
    for (const r of runRows) {
      const results = await query<{ position: number; name: string; status: string; detail: unknown }>(
        "SELECT position, name, status, detail FROM results WHERE run_id = $1 ORDER BY position", [r.id]);
      const bugs = await query<{ title: string; severity: string; detail: unknown; verdict: string | null }>(
        "SELECT title, severity, detail, verdict FROM bugs WHERE run_id = $1 ORDER BY id", [r.id]);
      runs.push({
        kind: r.kind, status: r.status, target_url: r.target_url, vars: r.vars, error: r.error,
        created_at: r.created_at.toISOString(), finished_at: r.finished_at ? r.finished_at.toISOString() : null,
        results, bugs,
      });
    }
    out.push({
      uuid: p.uuid, name: p.name, url: p.url, clicks: p.clicks, allow: p.allow ?? [],
      login: p.login ?? null, reset: p.reset ?? null, tests, runs,
    });
  }
  return { version: SNAPSHOT_VERSION, projects: out };
}

// ---- Push: debounced best-effort upload after any change ----
let pushTimer: ReturnType<typeof setTimeout> | null = null;
export function scheduleBackup(userId: number): void {
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { void pushBackup(userId); }, 2500);
}

export async function pushBackup(userId: number): Promise<void> {
  const t = await token();
  if (!t) return;
  try {
    const snapshot = await exportSnapshot(userId);
    await fetch(`${DEFAULT_CLOUD}/api/backup`, {
      method: "PUT",
      headers: { "content-type": "application/json", authorization: `Bearer ${t}` },
      body: JSON.stringify(snapshot),
    });
  } catch { /* offline — next change (or next sign-in elsewhere) will carry it */ }
}

// ---- Restore: pull the snapshot on sign-in and fill in what's missing ----
export async function restoreFromCloud(userId: number): Promise<void> {
  const t = await token();
  if (!t) return;
  let snapshot: Snapshot | null = null;
  try {
    const r = await fetch(`${DEFAULT_CLOUD}/api/backup`, { headers: { authorization: `Bearer ${t}` } });
    if (!r.ok) return;
    const body = (await r.json()) as { data: Snapshot | null };
    snapshot = body.data;
  } catch { return; }
  if (!snapshot?.projects?.length) return;

  for (const p of snapshot.projects) {
    if (!p.uuid) continue;
    try { await restoreProject(userId, p); }
    catch (err) { console.error("[sync] restore skipped a project:", (err as Error).message); }
  }
}

async function restoreProject(userId: number, p: SnapProject): Promise<void> {
  const [existing] = await query<{ id: number; owner_id: number }>(
    "SELECT id, owner_id FROM projects WHERE uuid = $1", [p.uuid]);
  // uuid is globally unique; if this project somehow belongs to another local account, leave it be.
  if (existing && existing.owner_id !== userId) return;

  let projectId: number;
  if (existing) {
    projectId = existing.id;
    // Keep the definition current (never touches secrets).
    await query(
      "UPDATE projects SET name = $2, url = $3, clicks = $4, allow = $5, login = $6, reset = $7 WHERE id = $1",
      [projectId, p.name, p.url, !!p.clicks, p.allow ?? [], p.login ? JSON.stringify(p.login) : null, p.reset ?? null]);
  } else {
    const [ins] = await query<{ id: number }>(
      `INSERT INTO projects (owner_id, uuid, name, url, clicks, allow, login, reset)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [userId, p.uuid, p.name, p.url, !!p.clicks, p.allow ?? [],
       p.login ? JSON.stringify(p.login) : null, p.reset ?? null]);
    projectId = ins.id;
  }

  // Only seed history + baseline when the local project has none — never clobber local work.
  const [{ n: hasRuns }] = await query<{ n: number }>("SELECT count(*)::int AS n FROM runs WHERE project_id = $1", [projectId]);
  const [{ n: hasTests }] = await query<{ n: number }>("SELECT count(*)::int AS n FROM tests WHERE project_id = $1 AND active", [projectId]);
  if (hasRuns > 0 || hasTests > 0) return;

  await transaction(async (db) => {
    // Recreate run history oldest→newest (snapshot is newest-first) with its results and bugs.
    let anchorRunId: number | null = null;
    for (const r of [...p.runs].reverse()) {
      const [run] = (await db.query<{ id: number }>(
        `INSERT INTO runs (project_id, kind, status, target_url, vars, error, created_at, finished_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [projectId, r.kind, r.status, r.target_url, JSON.stringify(r.vars ?? {}), r.error,
         r.created_at, r.finished_at])).rows;
      for (const x of r.results ?? []) {
        await db.query(
          "INSERT INTO results (run_id, test_id, position, name, status, detail) VALUES ($1, NULL, $2, $3, $4, $5)",
          [run.id, x.position, x.name, x.status, JSON.stringify(x.detail)]);
      }
      for (const b of r.bugs ?? []) {
        await db.query(
          "INSERT INTO bugs (run_id, title, severity, detail, verdict) VALUES ($1, $2, $3, $4, $5)",
          [run.id, b.title, b.severity, JSON.stringify(b.detail), b.verdict]);
      }
      if (r.kind === "learn" && r.status === "done") anchorRunId = run.id;
    }

    // Recreate the active baseline. tests.learned_in needs a run to point at, so fall back to a
    // synthetic "restored baseline" run when no learn run came across.
    if (p.tests?.length) {
      if (anchorRunId == null) {
        const [synthetic] = (await db.query<{ id: number }>(
          `INSERT INTO runs (project_id, kind, status, target_url, finished_at)
           VALUES ($1, 'learn', 'done', $2, now()) RETURNING id`, [projectId, p.url])).rows;
        anchorRunId = synthetic.id;
      }
      for (const test of p.tests) {
        await db.query(
          "INSERT INTO tests (project_id, learned_in, name, source, steps, known_errors) VALUES ($1, $2, $3, $4, $5, $6)",
          [projectId, anchorRunId, test.name, test.source ?? "ai", JSON.stringify(test.steps), JSON.stringify(test.known_errors ?? [])]);
      }
    }
  });
}
