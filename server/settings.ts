// Desktop-only settings: how this machine talks to an AI. Two choices, stored in the local DB:
//   • "cloud"  — sign in to Replay's hosted proxy and borrow the owner's OpenAI key (capped/month)
//   • "own"    — paste your own OpenAI key and go straight to OpenAI (uncapped)
// None of this exists on the hosted server; these routes are mounted only when REPLAY_DESKTOP is set.
import { Router } from "express";
import { z } from "zod";
import { query } from "./db.ts";

export const DEFAULT_CLOUD = process.env.REPLAY_CLOUD_URL ?? "https://replay-gjt6.onrender.com";

export async function getSetting(key: string): Promise<string | null> {
  const [row] = await query<{ value: string }>("SELECT value FROM app_settings WHERE key = $1", [key]);
  return row?.value ?? null;
}
async function setSetting(key: string, value: string) {
  await query(
    "INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    [key, value]);
}
async function delSetting(key: string) {
  await query("DELETE FROM app_settings WHERE key = $1", [key]);
}

// What the engine needs to reach an AI. Null means "nothing connected yet".
export type AiConfig =
  | { kind: "own"; apiKey: string }
  | { kind: "cloud"; token: string; baseURL: string }
  | null;

export async function aiConfig(): Promise<AiConfig> {
  const mode = await getSetting("ai_mode");
  if (mode === "own") {
    const apiKey = await getSetting("own_openai_key");
    if (apiKey) return { kind: "own", apiKey };
  }
  if (mode === "cloud") {
    const token = await getSetting("cloud_token");
    if (token) return { kind: "cloud", token, baseURL: `${(await getSetting("cloud_url")) ?? DEFAULT_CLOUD}/ai/v1` };
  }
  return null;
}

export const settingsRoutes = Router();

// Current state for the Settings screen. Never returns the raw token or key — only whether they're
// set and a harmless last-4 hint.
settingsRoutes.get("/api/settings", async (_req, res) => {
  const mode = (await getSetting("ai_mode")) ?? "none";
  const url = (await getSetting("cloud_url")) ?? DEFAULT_CLOUD;
  const token = await getSetting("cloud_token");
  const email = await getSetting("cloud_email");
  const ownKey = await getSetting("own_openai_key");

  // Ask the cloud how much of this month's allowance is left. If we're offline, just omit it.
  let usage: { calls: number; limit: number } | null = null;
  if (token) {
    try {
      const r = await fetch(`${url}/api/usage`, { headers: { authorization: `Bearer ${token}` } });
      if (r.ok) usage = (await r.json()) as { calls: number; limit: number };
    } catch { /* offline — the rest of Settings still works */ }
  }

  res.json({
    mode,
    cloud: { connected: !!token, email, url, usage },
    ownKey: { set: !!ownKey, hint: ownKey ? `…${ownKey.slice(-4)}` : null },
  });
});

// Sign in to the cloud proxy (server-side, so the password never crosses origins in the browser
// and we can read the token out of the response body).
settingsRoutes.post("/api/settings/connect", async (req, res) => {
  const { email, password, action } = z.strictObject({
    email: z.email().max(200),
    password: z.string().min(8, "Use at least 8 characters").max(200),
    action: z.enum(["login", "signup"]).default("login"),
  }).parse(req.body);

  const url = (await getSetting("cloud_url")) ?? DEFAULT_CLOUD;
  let r: Response;
  try {
    r = await fetch(`${url}/api/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-replay-client": "desktop" },
      body: JSON.stringify({ email, password }),
    });
  } catch {
    res.status(502).json({ error: "Can't reach Replay cloud. Check your internet connection." }); return;
  }
  const data = (await r.json().catch(() => ({}))) as { token?: string; email?: string; error?: string };
  if (!r.ok) { res.status(r.status).json({ error: data.error ?? "Sign-in failed" }); return; }
  if (!data.token) { res.status(502).json({ error: "Replay cloud didn't return a session. Try again." }); return; }

  await setSetting("cloud_token", data.token);
  await setSetting("cloud_email", data.email ?? email.toLowerCase());
  await setSetting("cloud_url", url);
  await setSetting("ai_mode", "cloud");
  res.json({ email: data.email ?? email.toLowerCase() });
});

settingsRoutes.post("/api/settings/disconnect", async (_req, res) => {
  await delSetting("cloud_token");
  await delSetting("cloud_email");
  await setSetting("ai_mode", (await getSetting("own_openai_key")) ? "own" : "none");
  res.json({ ok: true });
});

// Store the user's own OpenAI key and switch to using it.
settingsRoutes.post("/api/settings/key", async (req, res) => {
  const { key } = z.strictObject({ key: z.string().trim().min(20, "That doesn't look like an OpenAI key").max(300) }).parse(req.body);
  await setSetting("own_openai_key", key);
  await setSetting("ai_mode", "own");
  res.json({ ok: true, hint: `…${key.slice(-4)}` });
});

settingsRoutes.delete("/api/settings/key", async (_req, res) => {
  await delSetting("own_openai_key");
  await setSetting("ai_mode", (await getSetting("cloud_token")) ? "cloud" : "none");
  res.json({ ok: true });
});

// Flip the active source when both a cloud sign-in and an own key are set up.
settingsRoutes.post("/api/settings/mode", async (req, res) => {
  const { mode } = z.strictObject({ mode: z.enum(["cloud", "own"]) }).parse(req.body);
  if (mode === "cloud" && !(await getSetting("cloud_token"))) { res.status(400).json({ error: "Sign in to Replay cloud first" }); return; }
  if (mode === "own" && !(await getSetting("own_openai_key"))) { res.status(400).json({ error: "Add your OpenAI key first" }); return; }
  await setSetting("ai_mode", mode);
  res.json({ ok: true });
});
