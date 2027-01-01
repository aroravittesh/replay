# Deploying Replay

Two pieces: the **landing page** (static → Vercel) and the **full app** (API + worker + Postgres + a headless browser → Railway). Deploy the app first, then point the landing at it.

---

## 1. The app → Railway

Railway builds straight from the `Dockerfile` (already in the repo) and gives you a managed Postgres in one click.

1. Push the repo to GitHub (done): `github.com/aroravittesh/replay`.
2. On **railway.app** → **New Project** → **Deploy from GitHub repo** → pick `replay`. Railway detects the Dockerfile and builds it.
3. In the project, **+ New** → **Database** → **Add PostgreSQL**.
4. Open the app service → **Variables** and set:
   - `DATABASE_URL` = `${{Postgres.DATABASE_URL}}`  (references the Postgres you just added)
   - `OPENAI_API_KEY` = your key  (needed to *learn* a site; *checking* needs no AI)
   - You do **not** set `PORT` — Railway injects it, and the server already reads it and binds `0.0.0.0`.
5. Deploy. The schema is created automatically on first boot. Under **Settings → Networking**, **Generate Domain** → you get a URL like `https://replay-production.up.railway.app`.

That URL is the full working app (landing + dashboard). Visitors create an account (signup/login); each person sees only their own sites and runs.

**Security note:** accounts keep the app from being wide open, but any signed-up user can still run browser tests against arbitrary URLs (which costs OpenAI credits). For a public demo that's usually fine; if you want tighter control, limit who can sign up.

---

## 1b. Google sign-in (optional)

Users can sign up with email/password out of the box. To also offer "Continue with Google":

1. At **console.cloud.google.com** → APIs & Services → Credentials → **Create OAuth client ID** → type **Web application**.
2. Under **Authorized redirect URIs** add: `https://<your-railway-domain>/api/auth/google/callback`
3. Copy the Client ID and Client secret into Railway **Variables**:
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
4. Redeploy. The login screen shows the Google button automatically once both are set (it checks `/api/auth/config`).

## 1c. GitHub sign-in (optional)

1. **github.com/settings/developers** → **New OAuth App**.
2. **Authorization callback URL**: `https://<your-railway-domain>/api/auth/github/callback`
3. Copy the Client ID, generate a Client secret, and set both in Railway **Variables**:
   - `GITHUB_CLIENT_ID`
   - `GITHUB_CLIENT_SECRET`
4. Redeploy. The "Continue with GitHub" button appears automatically once both are set.

> Apple sign-in needs a paid Apple Developer account ($99/yr) plus a Services ID and a signing key. Not set up yet — ask when you have the account and it can be added.

---

## 2. The landing → Vercel

1. On **vercel.com** → **Add New → Project** → import `aroravittesh/replay`.
2. Framework preset: **Other** (the repo's `vercel.json` already sets the build command `npx vite build` and output `web/dist`).
3. Add an **Environment Variable**:
   - `VITE_APP_URL` = `https://<your-railway-domain>/#/app`  (so every "Try Replay" button jumps to the deployed app)
4. Deploy. You get a URL like `https://replay-xxxx.vercel.app` — the landing page, with "Try Replay" pointing at the Railway app.

Add a custom domain on either side from each dashboard (e.g. `replay.vittesharora.com` → Vercel landing).

---

## How it fits together

```
Vercel (static landing)  ──"Try Replay"──►  Railway (app + API + worker)
                                                    │
                                                    └── Railway Postgres
```

- The Railway app also serves its own copy of the landing at `/`, so it works standalone too.
- Locally nothing changes: `npm start` still runs everything on `localhost:4000` with no password and the local-only guard.

## What it can test once deployed

The hosted worker can only reach **publicly accessible** URLs — so it can test live/staging sites, not something on your laptop's `localhost`. For the Aurex demo, either deploy Aurex somewhere public or keep that demo local.
