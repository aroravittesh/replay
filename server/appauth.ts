// Desktop sign-in. Replay is an app; its accounts live on the backend. This local broker signs the
// user in against the backend and keeps one active user per machine (in app_settings). Three paths:
//   • email/password  → POST /api/login or /api/signup (brokered server-side, no CORS)
//   • Google/GitHub    → system browser → backend OAuth → loopback GET /api/desktop-auth?token=…
// After sign-in, local projects/runs are owned by a local user row mirrored from the account email,
// and the AI proxy uses the stored backend token.
import { Router } from "express";
import { z } from "zod";
import { query } from "./db.ts";
import { DEFAULT_CLOUD, getSetting, setSetting, delSetting } from "./settings.ts";
import { restoreFromCloud, scheduleBackup } from "./sync.ts";

const BACKEND = () => DEFAULT_CLOUD;

export async function activeUserId(): Promise<number | null> {
  const v = await getSetting("active_uid");
  return v ? Number(v) : null;
}

// Mirror the account into a local user row (so existing per-user data scoping works), and mark it
// active. The backend token drives the AI proxy.
async function signInLocally(email: string, backendToken: string) {
  const e = email.toLowerCase();
  let [u] = await query<{ id: number }>("SELECT id FROM users WHERE email = $1", [e]);
  if (!u) [u] = await query<{ id: number }>("INSERT INTO users (email) VALUES ($1) RETURNING id", [e]);
  await setSetting("active_uid", String(u.id));
  await setSetting("active_email", e);
  await setSetting("backend_token", backendToken);
  if ((await getSetting("ai_mode")) !== "own") await setSetting("ai_mode", "cloud"); // sign-in connects the shared key

  // Pull this account's projects, baselines and run history down (fills in a wiped/new machine),
  // then schedule a push so anything only present locally is mirrored back up.
  await restoreFromCloud(u.id).catch((err) => console.error("[sync] restore failed:", err.message));
  scheduleBackup(u.id);
  return { id: u.id, email: e };
}

async function backendWhoami(token: string): Promise<string | null> {
  try {
    const r = await fetch(`${BACKEND()}/api/whoami`, { headers: { authorization: `Bearer ${token}` } });
    if (!r.ok) return null;
    const d = (await r.json()) as { email?: string };
    return typeof d.email === "string" ? d.email : null;
  } catch { return null; }
}

function resultPage(title: string, body: string): string {
  return `<!doctype html><meta charset="utf-8"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;background:#f1f1ee;color:#141418;display:grid;place-items:center;height:100vh;margin:0}
.card{text-align:center;max-width:24rem;padding:2rem}h1{font-size:1.25rem;margin:0 0 .5rem}p{color:#555;margin:0}</style>
<div class="card"><h1>${title}</h1><p>${body}</p></div>`;
}

export const appAuthRoutes = Router();

// Desktop always offers both providers (handled via the system browser).
appAuthRoutes.get("/api/auth/config", (_req, res) => res.json({ google: true, github: true, desktop: true }));

appAuthRoutes.get("/api/me", async (_req, res) => {
  const email = await getSetting("active_email");
  if (!email) { res.status(401).json({ error: "Not signed in" }); return; }
  res.json({ email, desktop: true });
});

const Creds = z.strictObject({ email: z.email().max(200), password: z.string().min(8, "Use at least 8 characters").max(200) });

function broker(action: "login" | "signup") {
  return async (req: import("express").Request, res: import("express").Response) => {
    const { email, password } = Creds.parse(req.body);
    let r: Response;
    try {
      r = await fetch(`${BACKEND()}/api/${action}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-replay-client": "desktop" },
        body: JSON.stringify({ email, password }),
      });
    } catch { res.status(502).json({ error: "Can't reach Replay. Check your internet connection." }); return; }
    const data = (await r.json().catch(() => ({}))) as { token?: string; email?: string; error?: string };
    if (!r.ok) { res.status(r.status).json({ error: data.error ?? "Sign-in failed" }); return; }
    if (!data.token) { res.status(502).json({ error: "Replay didn't return a session. Try again." }); return; }
    const me = await signInLocally(data.email ?? email, data.token);
    res.json({ email: me.email });
  };
}
appAuthRoutes.post("/api/login", broker("login"));
appAuthRoutes.post("/api/signup", broker("signup"));

// Loopback landing for OAuth: the system browser arrives here after the backend callback.
appAuthRoutes.get("/api/desktop-auth", async (req, res) => {
  const token = String(req.query.token ?? "");
  const email = token ? await backendWhoami(token) : null;
  if (!email) { res.status(400).send(resultPage("Sign-in didn't work", "Close this tab and try again from the Replay app.")); return; }
  await signInLocally(email, token);
  res.send(resultPage("You're signed in", "You can close this tab and go back to Replay."));
});

appAuthRoutes.post("/api/logout", async (_req, res) => {
  await delSetting("active_uid");
  await delSetting("active_email");
  await delSetting("backend_token");
  await setSetting("ai_mode", (await getSetting("own_openai_key")) ? "own" : "none");
  res.json({ ok: true });
});
