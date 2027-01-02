// Accounts: email + password, sessions in Postgres, one httpOnly cookie. No external auth deps.
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { query } from "./db.ts";

const COOKIE = "replay_session";
const THIRTY_DAYS = 30 * 24 * 60 * 60;
const secure = Boolean(process.env.PORT); // deployed (host sets PORT) → Secure cookie over HTTPS

export function hashPassword(pw: string): string {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${scryptSync(pw, salt, 64).toString("hex")}`;
}
function verifyPassword(pw: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const a = scryptSync(pw, salt, 64);
  const b = Buffer.from(hash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

function readCookie(req: Request, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
}
const setCookie = (res: Response, token: string) =>
  res.append("Set-Cookie", `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${THIRTY_DAYS}${secure ? "; Secure" : ""}`);
const clearCookie = (res: Response) =>
  res.append("Set-Cookie", `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure ? "; Secure" : ""}`);

async function createSession(userId: number): Promise<string> {
  const token = randomBytes(32).toString("hex");
  await query("INSERT INTO sessions (token, user_id) VALUES ($1, $2)", [token, userId]);
  return token;
}

async function userIdFromReq(req: Request): Promise<number | null> {
  // Web app sends the session in an httpOnly cookie; the desktop app has no cookies and presents the
  // same session token as a Bearer header (its stored backend_token), so accept either.
  let token = readCookie(req, COOKIE);
  if (!token) {
    const [scheme, bearer] = (req.get("authorization") ?? "").split(" ");
    if (scheme === "Bearer" && bearer) token = bearer;
  }
  if (!token) return null;
  const [row] = await query<{ user_id: number }>("SELECT user_id FROM sessions WHERE token = $1", [token]);
  return row?.user_id ?? null;
}

// Sets req.userId for protected routes
export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const id = await userIdFromReq(req);
  if (!id) { res.status(401).json({ error: "Please sign in" }); return; }
  (req as Request & { userId: number }).userId = id;
  next();
}
export const uid = (req: Request) => (req as Request & { userId: number }).userId;

const Creds = z.strictObject({
  email: z.email().max(200),
  password: z.string().min(8, "Use at least 8 characters").max(200),
});

export const authRoutes = Router();

// The desktop app has no cookies; it sends this header and gets the session token in the body,
// which it then presents to the AI proxy as a Bearer key. The web app never asks, so its token
// stays httpOnly-only (safe from page JavaScript).
const wantsToken = (req: Request) => req.get("x-replay-client") === "desktop";

authRoutes.post("/api/signup", async (req, res) => {
  const parsed = Creds.parse(req.body);
  const email = parsed.email.trim().toLowerCase();
  if ((await query("SELECT 1 FROM users WHERE email = $1", [email])).length) {
    res.status(409).json({ error: "An account with that email already exists" }); return;
  }
  const [user] = await query<{ id: number }>(
    "INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id", [email, hashPassword(parsed.password)]);
  const token = await createSession(user.id);
  setCookie(res, token);
  res.status(201).json({ email, ...(wantsToken(req) && { token }) });
});

authRoutes.post("/api/login", async (req, res) => {
  const parsed = Creds.parse(req.body);
  const email = parsed.email.trim().toLowerCase();
  const [user] = await query<{ id: number; password_hash: string | null }>(
    "SELECT id, password_hash FROM users WHERE email = $1", [email]);
  if (!user?.password_hash || !verifyPassword(parsed.password, user.password_hash)) {
    res.status(401).json({ error: "Wrong email or password" }); return;
  }
  const token = await createSession(user.id);
  setCookie(res, token);
  res.json({ email, ...(wantsToken(req) && { token }) });
});

authRoutes.post("/api/logout", async (req, res) => {
  const token = readCookie(req, COOKIE);
  if (token) await query("DELETE FROM sessions WHERE token = $1", [token]);
  clearCookie(res);
  res.json({ ok: true });
});

authRoutes.get("/api/me", async (req, res) => {
  const id = await userIdFromReq(req);
  if (!id) { res.status(401).json({ error: "Not signed in" }); return; }
  const [u] = await query<{ email: string }>("SELECT email FROM users WHERE id = $1", [id]);
  res.json({ email: u?.email });
});

// Identify the holder of a Bearer session token. The desktop app calls this (server-side, from its
// own local broker) to confirm who just signed in via OAuth loopback or email/password.
authRoutes.get("/api/whoami", async (req, res) => {
  const [scheme, token] = (req.get("authorization") ?? "").split(" ");
  if (scheme !== "Bearer" || !token) { res.status(401).json({ error: "No token" }); return; }
  const [row] = await query<{ email: string }>(
    "SELECT u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = $1", [token]);
  if (!row) { res.status(401).json({ error: "Invalid token" }); return; }
  res.json({ email: row.email });
});

// Desktop OAuth uses the system browser (provider-approved) and comes back to the app's local
// loopback server. We smuggle the loopback port through the OAuth `state`, then the callback
// redirects the browser to http://127.0.0.1:<port>/api/desktop-auth?token=… instead of the app.
const desktopPortFromState = (state: string): string | null => {
  const port = state.split(".")[1];
  return /^\d{2,5}$/.test(port ?? "") ? port : null;
};
const afterOAuth = (res: Response, token: string, state: string, failed = false) => {
  const port = desktopPortFromState(state);
  if (port) {
    res.redirect(failed ? `http://127.0.0.1:${port}/api/desktop-auth?error=1`
                        : `http://127.0.0.1:${port}/api/desktop-auth?token=${token}`);
  } else {
    res.redirect(failed ? "/#/app?auth=failed" : "/#/app");
  }
};

// ---- Google sign-in (OAuth 2.0 / OpenID Connect) ----
const GOOGLE_ID = process.env.GOOGLE_CLIENT_ID;
const GOOGLE_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const googleEnabled = Boolean(GOOGLE_ID && GOOGLE_SECRET);
const redirectUri = (req: Request) => `${req.protocol}://${req.get("host")}/api/auth/google/callback`;

const GH_ID = process.env.GITHUB_CLIENT_ID;
const GH_SECRET = process.env.GITHUB_CLIENT_SECRET;
const githubEnabled = Boolean(GH_ID && GH_SECRET);
const ghRedirect = (req: Request) => `${req.protocol}://${req.get("host")}/api/auth/github/callback`;

// The login screen asks this so it only shows a provider's button when it's set up.
authRoutes.get("/api/auth/config", (_req, res) => res.json({ google: googleEnabled, github: githubEnabled }));

authRoutes.get("/api/auth/google", (req, res) => {
  if (!googleEnabled) { res.status(404).send("Google sign-in is not configured"); return; }
  const dp = String(req.query.desktop ?? "").replace(/\D/g, "").slice(0, 5); // desktop loopback port
  const state = randomBytes(16).toString("hex") + (dp ? `.${dp}` : "");
  res.append("Set-Cookie", `g_state=${state}; HttpOnly; SameSite=Lax; Path=/; Max-Age=600${secure ? "; Secure" : ""}`);
  const params = new URLSearchParams({
    client_id: GOOGLE_ID!, redirect_uri: redirectUri(req), response_type: "code",
    scope: "openid email", state, access_type: "online", prompt: "select_account",
  });
  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
});

authRoutes.get("/api/auth/google/callback", async (req, res) => {
  try {
    if (!googleEnabled) throw new Error("not configured");
    const code = String(req.query.code ?? "");
    const state = String(req.query.state ?? "");
    if (!code || !state || state !== readCookie(req, "g_state")) throw new Error("bad state");

    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code, client_id: GOOGLE_ID!, client_secret: GOOGLE_SECRET!,
        redirect_uri: redirectUri(req), grant_type: "authorization_code",
      }),
    });
    if (!tokenRes.ok) throw new Error("token exchange failed");

    // id_token comes straight from Google's token endpoint over TLS, so we can trust its payload.
    const { id_token } = (await tokenRes.json()) as { id_token?: string };
    const payload = JSON.parse(Buffer.from((id_token ?? "").split(".")[1] ?? "", "base64url").toString());
    const email = String(payload.email ?? "").toLowerCase();
    if (!email || payload.email_verified === false) throw new Error("no verified email");

    let [user] = await query<{ id: number }>("SELECT id FROM users WHERE email = $1", [email]);
    if (!user) [user] = await query<{ id: number }>("INSERT INTO users (email) VALUES ($1) RETURNING id", [email]);
    const token = await createSession(user.id);
    setCookie(res, token);
    afterOAuth(res, token, state);
  } catch {
    afterOAuth(res, "", String(req.query.state ?? ""), true);
  }
});

// ---- GitHub sign-in (OAuth 2.0) ----
authRoutes.get("/api/auth/github", (req, res) => {
  if (!githubEnabled) { res.status(404).send("GitHub sign-in is not configured"); return; }
  const dp = String(req.query.desktop ?? "").replace(/\D/g, "").slice(0, 5); // desktop loopback port
  const state = randomBytes(16).toString("hex") + (dp ? `.${dp}` : "");
  res.append("Set-Cookie", `gh_state=${state}; HttpOnly; SameSite=Lax; Path=/; Max-Age=600${secure ? "; Secure" : ""}`);
  const params = new URLSearchParams({
    client_id: GH_ID!, redirect_uri: ghRedirect(req), scope: "read:user user:email", state, allow_signup: "true",
  });
  res.redirect(`https://github.com/login/oauth/authorize?${params}`);
});

authRoutes.get("/api/auth/github/callback", async (req, res) => {
  try {
    if (!githubEnabled) throw new Error("not configured");
    const code = String(req.query.code ?? "");
    const state = String(req.query.state ?? "");
    if (!code || !state || state !== readCookie(req, "gh_state")) throw new Error("bad state");

    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body: new URLSearchParams({ client_id: GH_ID!, client_secret: GH_SECRET!, code, redirect_uri: ghRedirect(req) }),
    });
    if (!tokenRes.ok) throw new Error("token exchange failed");
    const { access_token } = (await tokenRes.json()) as { access_token?: string };
    if (!access_token) throw new Error("no token");

    // GitHub hides the public email by default, so ask for the verified primary one.
    const emailsRes = await fetch("https://api.github.com/user/emails", {
      headers: { authorization: `Bearer ${access_token}`, "user-agent": "Replay", accept: "application/vnd.github+json" },
    });
    if (!emailsRes.ok) throw new Error("emails fetch failed");
    const emails = (await emailsRes.json()) as { email: string; primary: boolean; verified: boolean }[];
    const picked = emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified);
    const email = picked?.email?.toLowerCase();
    if (!email) throw new Error("no verified email");

    let [user] = await query<{ id: number }>("SELECT id FROM users WHERE email = $1", [email]);
    if (!user) [user] = await query<{ id: number }>("INSERT INTO users (email) VALUES ($1) RETURNING id", [email]);
    const token = await createSession(user.id);
    setCookie(res, token);
    afterOAuth(res, token, state);
  } catch {
    afterOAuth(res, "", String(req.query.state ?? ""), true);
  }
});
