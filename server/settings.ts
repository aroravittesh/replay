// Desktop-only settings, stored in the local DB as a key/value table. Signing in (handled in
// appauth.ts) stores the account's `backend_token`, which is what the AI proxy uses by default.
// A user can override that with their own OpenAI key here. None of this exists on the hosted server.
import { Router } from "express";
import { z } from "zod";
import { query } from "./db.ts";

export const DEFAULT_CLOUD = process.env.REPLAY_CLOUD_URL ?? "https://replay-gjt6.onrender.com";

export async function getSetting(key: string): Promise<string | null> {
  const [row] = await query<{ value: string }>("SELECT value FROM app_settings WHERE key = $1", [key]);
  return row?.value ?? null;
}
export async function setSetting(key: string, value: string) {
  await query(
    "INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    [key, value]);
}
export async function delSetting(key: string) {
  await query("DELETE FROM app_settings WHERE key = $1", [key]);
}

// What the engine needs to reach an AI. Null means "not signed in and no key".
export type AiConfig =
  | { kind: "own"; apiKey: string }
  | { kind: "cloud"; token: string; baseURL: string }
  | null;

export async function aiConfig(): Promise<AiConfig> {
  const mode = await getSetting("ai_mode");
  const own = await getSetting("own_openai_key");
  if (mode === "own" && own) return { kind: "own", apiKey: own };
  const token = await getSetting("backend_token"); // set when the user signed in
  if (token) return { kind: "cloud", token, baseURL: `${DEFAULT_CLOUD}/ai/v1` };
  if (own) return { kind: "own", apiKey: own };
  return null;
}

export const settingsRoutes = Router();

// State for the Settings screen. Shows the signed-in account, this month's shared-key usage, and
// whether an own key is set. Never returns the raw token or key.
settingsRoutes.get("/api/settings", async (_req, res) => {
  const email = await getSetting("active_email");
  const token = await getSetting("backend_token");
  const own = await getSetting("own_openai_key");
  const mode = (await getSetting("ai_mode")) ?? (token ? "cloud" : own ? "own" : "none");

  let usage: { calls: number; limit: number } | null = null;
  if (token) {
    try {
      const r = await fetch(`${DEFAULT_CLOUD}/api/usage`, { headers: { authorization: `Bearer ${token}` } });
      if (r.ok) usage = (await r.json()) as { calls: number; limit: number };
    } catch { /* offline — the rest of Settings still works */ }
  }

  res.json({ email, aiMode: mode, usage, ownKey: { set: !!own, hint: own ? `…${own.slice(-4)}` : null } });
});

// Store the user's own OpenAI key and switch to using it instead of the shared key.
settingsRoutes.post("/api/settings/key", async (req, res) => {
  const { key } = z.strictObject({ key: z.string().trim().min(20, "That doesn't look like an OpenAI key").max(300) }).parse(req.body);
  await setSetting("own_openai_key", key);
  await setSetting("ai_mode", "own");
  res.json({ ok: true, hint: `…${key.slice(-4)}` });
});

settingsRoutes.delete("/api/settings/key", async (_req, res) => {
  await delSetting("own_openai_key");
  await setSetting("ai_mode", (await getSetting("backend_token")) ? "cloud" : "none");
  res.json({ ok: true });
});

// Switch the active AI source when both a sign-in and an own key are present.
settingsRoutes.post("/api/settings/mode", async (req, res) => {
  const { mode } = z.strictObject({ mode: z.enum(["cloud", "own"]) }).parse(req.body);
  if (mode === "cloud" && !(await getSetting("backend_token"))) { res.status(400).json({ error: "Sign in to use the shared key" }); return; }
  if (mode === "own" && !(await getSetting("own_openai_key"))) { res.status(400).json({ error: "Add your OpenAI key first" }); return; }
  await setSetting("ai_mode", mode);
  res.json({ ok: true });
});
