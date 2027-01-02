import { fileURLToPath } from "node:url";
import { resolve, sep } from "node:path";
import express, { type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { renderReport, type Bug } from "../engine/report.ts";
import type { Result } from "../engine/run.ts";
import { ResetName, Step } from "../engine/steps.ts";
import { appAuthRoutes, activeUserId } from "./appauth.ts";
import { authRoutes, requireAuth, uid } from "./auth.ts";
import { backupRoutes } from "./backup.ts";
import { query } from "./db.ts";
import { aiProxy, aiUsage } from "./proxy.ts";
import { settingsRoutes } from "./settings.ts";
import { scheduleBackup } from "./sync.ts";

const DESKTOP = !!process.env.REPLAY_DESKTOP;

export const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1); // behind Railway/Vercel's proxy, so req.protocol is https for OAuth redirects

app.use(express.json({ limit: "200kb" }));

// AI proxy (Bearer-token auth, own rate limit) — lets desktop apps borrow the server's OpenAI key.
app.use("/ai/v1", aiProxy);
// Monthly AI usage for the signed-in token — the desktop Settings screen reads this (Bearer auth,
// so it's open here rather than behind the cookie guard below).
app.get("/api/usage", aiUsage);

if (process.env.REPLAY_DESKTOP) {
  // Desktop app: the person signs in to their account (brokered to the backend). appAuthRoutes is
  // open (login / signup / me / logout / oauth loopback); settingsRoutes handles the own-key
  // override; every other /api route needs an active signed-in user.
  app.use(appAuthRoutes);
  app.use(settingsRoutes);
  app.use("/api", async (req, res, next) => {
    if (req.path === "/health") return next();
    const id = await activeUserId();
    if (!id) { res.status(401).json({ error: "Not signed in" }); return; }
    (req as Request & { userId: number }).userId = id;
    next();
  });
} else {
  // Hosted: signup / login / logout / me are open; /api/health is open (for uptime pings);
  // every other /api route needs a valid session (requireAuth sets req.userId).
  app.use(authRoutes);
  app.use("/api", (req, res, next) => {
    if (req.path === "/health") return next();
    requireAuth(req, res, next);
  });
  // Per-account backup store the desktop app pushes to and restores from (behind the auth guard above).
  app.use(backupRoutes);
}

class NotFound extends Error {}

const Url = z.url({ protocol: /^https?$/ });
const Id = z.coerce.number().int().positive().max(2_147_483_647);

const NewProject = z.strictObject({
  name: z.string().trim().min(1).max(100).optional(),
  url: Url,
  clicks: z.boolean().default(false),
  allow: z.array(z.string().max(80)).max(20).default([]),
  login: z.array(Step).min(1).max(20).optional(),
  // Login values the user typed in the app, keyed by the $NAMEs used in the login steps. Stored
  // with the project (local) and injected into the run's vars; never returned to the browser.
  secrets: z.record(z.string().regex(/^[A-Z][A-Z0-9_]*$/), z.string().max(300)).optional(),
  reset: ResetName.optional(),
});

const NewRun = z.strictObject({
  url: Url.optional(),     // check another copy of the site, such as a new release
  vars: z.record(z.string().regex(/^[A-Z][A-Z0-9_]*$/), z.string().max(200))
    .refine((v) => !Object.keys(v).some((k) => /PASS|SECRET|TOKEN|KEY/.test(k)),
      "Keep passwords and keys in .env, because vars are saved in the database")
    .default({}),
}).prefault({});

const project = async (id: unknown, userId: number) => {
  const [row] = await query("SELECT * FROM projects WHERE id = $1 AND owner_id = $2", [Id.parse(id), userId]);
  if (!row) throw new NotFound("No such project");
  delete (row as { secrets?: unknown }).secrets; // login values never go back to the browser
  return row;
};
const run = async (id: unknown, userId: number) => {
  const [row] = await query(
    `SELECT r.id, r.project_id, r.kind, r.status, r.target_url, r.vars, r.log, r.error, r.created_at, r.started_at, r.finished_at,
            coalesce(r.exploration->'suspects', '[]') AS suspects
     FROM runs r JOIN projects p ON p.id = r.project_id
     WHERE r.id = $1 AND p.owner_id = $2`,
    [Id.parse(id), userId]);
  if (!row) throw new NotFound("No such run");
  return row;
};

app.get("/api/health", async (_req, res) => {
  await query("SELECT 1");
  res.json({ ok: true });
});

app.post("/api/projects", async (req, res) => {
  const p = NewProject.parse(req.body);
  const [row] = await query(
    `INSERT INTO projects (owner_id, name, url, clicks, allow, login, secrets, reset)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
    [uid(req), p.name ?? new URL(p.url).host, p.url, p.clicks, p.allow,
     p.login ? JSON.stringify(p.login) : null, p.secrets ? JSON.stringify(p.secrets) : null, p.reset ?? null]);
  delete (row as { secrets?: unknown }).secrets; // login values never go back to the browser
  if (DESKTOP) scheduleBackup(uid(req)); // mirror the new project to the account (no secrets)
  res.status(201).json(row);
});

app.get("/api/projects", async (req, res) => {
  res.json(await query(`
    SELECT p.id, p.name, p.url, p.created_at,
      (SELECT count(*)::int FROM tests t WHERE t.project_id = p.id AND t.active) AS tests,
      (SELECT to_jsonb(r) FROM (
        SELECT id, kind, status, created_at,
          (SELECT count(*)::int FROM bugs WHERE run_id = runs.id) AS bugs
        FROM runs WHERE project_id = p.id ORDER BY id DESC LIMIT 1) r) AS last_run
    FROM projects p WHERE p.owner_id = $1 ORDER BY p.id`, [uid(req)]));
});

app.get("/api/projects/:id", async (req, res) => {
  const p = await project(req.params.id, uid(req));
  const tests = await query("SELECT id, name, source, steps FROM tests WHERE project_id = $1 AND active ORDER BY id", [p.id]);
  const runs = await query(`
    SELECT r.id, r.kind, r.status, r.target_url, r.vars, r.error, r.created_at, r.finished_at,
      coalesce(json_agg(json_build_object('name', x.name, 'status', x.status) ORDER BY x.position)
        FILTER (WHERE x.id IS NOT NULL), '[]') AS results,
      (SELECT count(*)::int FROM bugs WHERE run_id = r.id) AS bugs
    FROM runs r LEFT JOIN results x ON x.run_id = r.id
    WHERE r.project_id = $1 GROUP BY r.id ORDER BY r.id DESC LIMIT 50`, [p.id]);
  const [verdicts] = await query(`
    SELECT count(*) FILTER (WHERE verdict = 'real')::int AS real,
           count(*) FILTER (WHERE verdict = 'false_alarm')::int AS false_alarm
    FROM bugs JOIN runs ON runs.id = bugs.run_id WHERE runs.project_id = $1`, [p.id]);
  res.json({ ...p, tests, runs, verdicts });
});

for (const kind of ["learn", "check"] as const) {
  app.post(`/api/projects/:id/${kind}`, async (req, res) => {
    const p = await project(req.params.id, uid(req));
    const body = NewRun.parse(req.body);
    const [row] = await query(
      "INSERT INTO runs (project_id, kind, target_url, vars) VALUES ($1, $2, $3, $4) RETURNING id, kind, status, target_url",
      [p.id, kind, body.url ?? p.url, JSON.stringify(body.vars)]);
    res.status(202).json(row);     // 202: accepted, the worker will do it
  });
}

app.get("/api/runs/:id", async (req, res) => {
  const r = await run(req.params.id, uid(req));
  const results = await query("SELECT id, name, status, detail FROM results WHERE run_id = $1 ORDER BY position", [r.id]);
  const bugs = await query("SELECT id, title, severity, detail, verdict FROM bugs WHERE run_id = $1 ORDER BY id", [r.id]);
  res.json({ ...r, results, bugs });
});

app.get("/api/runs/:id/report", async (req, res) => {
  const r = await run(req.params.id, uid(req));
  if (r.status === "queued" || r.status === "running") throw new NotFound("This run hasn't finished yet");
  const results = await query<{ detail: Result }>("SELECT detail FROM results WHERE run_id = $1 ORDER BY position", [r.id]);
  if (results.length === 0) throw new NotFound("This run stopped before testing anything");
  const bugs = await query<{ title: string; severity: Bug["severity"]; detail: Omit<Bug, "title" | "severity"> }>(
    "SELECT title, severity, detail FROM bugs WHERE run_id = $1 ORDER BY id", [r.id]);
  const html = await renderReport(
    { baseUrl: r.target_url, startedAt: r.started_at.toISOString(), results: results.map((x) => x.detail) },
    bugs.map((b) => ({ title: b.title, severity: b.severity, ...b.detail })));
  res.set("Content-Security-Policy", "default-src 'none'; img-src data:; style-src 'unsafe-inline'").send(html);
});

const SCREENSHOTS = resolve("output/runs") + sep;
app.get("/api/results/:id/screenshot", async (req, res) => {
  const [row] = await query(
    `SELECT x.detail->>'screenshot' AS path FROM results x
     JOIN runs rn ON rn.id = x.run_id JOIN projects p ON p.id = rn.project_id
     WHERE x.id = $1 AND p.owner_id = $2`, [Id.parse(req.params.id), uid(req)]);
  const path = row?.path ? resolve(row.path) : "";
  if (!path.startsWith(SCREENSHOTS)) throw new NotFound("No screenshot");
  res.sendFile(path, (err) => { if (err && !res.headersSent) res.status(404).json({ error: "No screenshot" }); });
});

// Was Replay right? This is how we'll measure false alarms
app.patch("/api/bugs/:id", async (req, res) => {
  const { verdict } = z.strictObject({ verdict: z.enum(["real", "false_alarm"]).nullable() }).parse(req.body);
  const [row] = await query(
    `UPDATE bugs SET verdict = $2 WHERE id = $1 AND run_id IN (
       SELECT rn.id FROM runs rn JOIN projects p ON p.id = rn.project_id WHERE p.owner_id = $3
     ) RETURNING id, title, verdict`, [Id.parse(req.params.id), verdict, uid(req)]);
  if (!row) throw new NotFound("No such bug");
  res.json(row);
});

// The dashboard, once "vite build" has made it. Packaged desktop build points REPLAY_WEB_DIR at
// the bundled web assets; in dev it's ../web/dist next to this source.
const webDir = process.env.REPLAY_WEB_DIR ?? fileURLToPath(new URL("../web/dist", import.meta.url));
app.use(express.static(webDir));

app.use((_req, res) => { res.status(404).json({ error: "Not found" }); });

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof z.ZodError) {
    res.status(400).json({ error: "Invalid request", details: err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`) });
  } else if (err instanceof NotFound) {
    res.status(404).json({ error: err.message });
  } else if (err instanceof Error && "status" in err && typeof err.status === "number" && err.status < 500) {
    res.status(err.status).json({ error: err.message });     // for example, broken JSON
  } else {
    console.error(err);
    res.status(500).json({ error: "Something went wrong. See the server's terminal." });
  }
});
