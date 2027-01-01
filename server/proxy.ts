// AI proxy: lets the desktop app use the server's OpenAI key WITHOUT ever shipping the key.
// The desktop app authenticates with its Replay session token (sent as the Bearer key); this
// proxy validates it, enforces a monthly per-user cap, then forwards to OpenAI with the real key.
import type { Request, Response } from "express";
import { query } from "./db.ts";

const LIMIT = Number(process.env.REPLAY_FREE_LIMIT ?? 50); // AI calls per user per month
const UPSTREAM = process.env.OPENAI_UPSTREAM ?? "https://api.openai.com/v1";

export async function aiProxy(req: Request, res: Response) {
  const key = process.env.OPENAI_API_KEY;
  if (!key) { res.status(503).json({ error: "AI is not configured on this server" }); return; }

  const [scheme, token] = (req.get("authorization") ?? "").split(" ");
  if (scheme !== "Bearer" || !token) { res.status(401).json({ error: "Sign in to use Replay AI" }); return; }
  const [session] = await query<{ user_id: number }>("SELECT user_id FROM sessions WHERE token = $1", [token]);
  if (!session) { res.status(401).json({ error: "Session expired — sign in again" }); return; }

  // Count this call for the month, and stop once over the cap.
  const month = new Date().toISOString().slice(0, 7);
  const [usage] = await query<{ calls: number }>(
    `INSERT INTO ai_usage (user_id, month, calls) VALUES ($1, $2, 1)
     ON CONFLICT (user_id, month) DO UPDATE SET calls = ai_usage.calls + 1 RETURNING calls`,
    [session.user_id, month]);
  if (usage.calls > LIMIT) {
    res.status(429).json({ error: `Monthly AI limit reached (${LIMIT}). Add your own OpenAI key in Settings to keep going.` });
    return;
  }

  // Forward the call to OpenAI with the real key swapped in.
  const upstream = await fetch(`${UPSTREAM}${req.path}`, {
    method: req.method,
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: req.method === "GET" || req.method === "HEAD" ? undefined : JSON.stringify(req.body ?? {}),
  });
  const text = await upstream.text();
  res.status(upstream.status).set("content-type", upstream.headers.get("content-type") ?? "application/json").send(text);
}

// How much of this month's AI allowance a signed-in user has used. The desktop Settings screen
// reads this (with its Bearer session token) to show "12 / 30 runs" and warn before the cap.
export async function aiUsage(req: Request, res: Response) {
  const [scheme, token] = (req.get("authorization") ?? "").split(" ");
  if (scheme !== "Bearer" || !token) { res.status(401).json({ error: "Sign in to see usage" }); return; }
  const [session] = await query<{ user_id: number }>("SELECT user_id FROM sessions WHERE token = $1", [token]);
  if (!session) { res.status(401).json({ error: "Session expired — sign in again" }); return; }
  const month = new Date().toISOString().slice(0, 7);
  const [u] = await query<{ calls: number }>("SELECT calls FROM ai_usage WHERE user_id = $1 AND month = $2", [session.user_id, month]);
  res.json({ calls: u?.calls ?? 0, limit: LIMIT });
}
