import { useEffect, useState, type FormEvent } from "react";
import { isDesktop } from "./api";
import { Mark, Problem } from "./parts";

function GoogleIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.8-6.8C35.6 2.4 30.2 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.2 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.1 5.3-4.6 7l7.1 5.5c4.2-3.9 6.6-9.6 6.6-16z" />
      <path fill="#FBBC05" d="M10.5 28.3a14.8 14.8 0 0 1 0-8.6l-7.9-6.1a24 24 0 0 0 0 20.8l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.2 0 11.5-2 15.3-5.5l-7.1-5.5c-2 1.4-4.6 2.2-8.2 2.2-6.3 0-11.6-3.7-13.5-9l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
    </svg>
  );
}
function GitHubIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="#121214" aria-hidden>
      <path d="M12 .5C5.7.5.5 5.7.5 12c0 5.1 3.3 9.4 7.9 10.9.6.1.8-.3.8-.6v-2c-3.2.7-3.9-1.5-3.9-1.5-.5-1.3-1.3-1.7-1.3-1.7-1-.7.1-.7.1-.7 1.2.1 1.8 1.2 1.8 1.2 1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.7-1.6-2.6-.3-5.3-1.3-5.3-5.7 0-1.3.5-2.3 1.2-3.1-.1-.3-.5-1.5.1-3.1 0 0 1-.3 3.3 1.2a11.5 11.5 0 0 1 6 0C17.3 4.7 18.3 5 18.3 5c.6 1.6.2 2.8.1 3.1.8.8 1.2 1.8 1.2 3.1 0 4.4-2.7 5.4-5.3 5.7.4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6 4.6-1.5 7.9-5.8 7.9-10.9C23.5 5.7 18.3.5 12 .5z" />
    </svg>
  );
}

export function Auth({ onDone }: { onDone: () => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [providers, setProviders] = useState({ google: false, github: false });
  useEffect(() => { fetch("/api/auth/config").then((r) => r.json()).then((c) => setProviders({ google: !!c.google, github: !!c.github })).catch(() => {}); }, []);
  const anyProvider = providers.google || providers.github;

  // Desktop provider sign-in happens in the system browser; we poll until the loopback lands.
  const [waiting, setWaiting] = useState<null | "google" | "github">(null);
  useEffect(() => {
    if (!waiting) return;
    const started = Date.now();
    const iv = setInterval(async () => {
      if (Date.now() - started > 180_000) { clearInterval(iv); setWaiting(null); setError("Sign-in timed out. Try again."); return; }
      try { if ((await fetch("/api/me")).ok) { clearInterval(iv); onDone(); } } catch { /* keep polling */ }
    }, 1500);
    return () => clearInterval(iv);
  }, [waiting, onDone]);

  function startOAuth(provider: "google" | "github") {
    setError(undefined);
    // Desktop: hand off to the Electron bridge (opens the system browser), then poll for sign-in.
    // Web: navigate to the backend's OAuth route as usual.
    if (window.replay?.oauth) { window.replay.oauth(provider); setWaiting(provider); }
    else { location.href = `/api/auth/${provider}`; }
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError(undefined);
    try {
      const res = await fetch(`/api/${mode}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: String(f.get("email")), password: String(f.get("password")) }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error || "Something went wrong");
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const login = mode === "login";
  return (
    <div className="relative mx-auto max-w-sm">
      {/* gradient glow behind the card */}
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-visible" style={{ zIndex: 0 }}>
        <div className="absolute left-1/2 top-4 size-72 -translate-x-1/2 rounded-full" style={{ background: "radial-gradient(circle, rgba(16,160,90,.28), transparent 70%)", filter: "blur(44px)" }} />
        <div className="absolute -right-10 bottom-0 size-60 rounded-full" style={{ background: "radial-gradient(circle, rgba(240,180,41,.22), transparent 70%)", filter: "blur(48px)" }} />
        <div className="absolute -left-12 bottom-16 size-52 rounded-full" style={{ background: "radial-gradient(circle, rgba(16,160,90,.16), transparent 70%)", filter: "blur(48px)" }} />
      </div>

      <div className="relative" style={{ zIndex: 1 }}>
        <a href={isDesktop() ? "#/app" : "#/"} className="flex items-center justify-center gap-2.5">
          <Mark size={10} /><span className="text-2xl font-bold tracking-tight">Replay</span>
        </a>
        <div className="panel mt-8 overflow-hidden p-7" style={{ backgroundImage: "linear-gradient(160deg, rgba(16,160,90,.06), rgba(255,255,255,0) 45%)" }}>
          <h1 className="text-2xl font-bold tracking-tight">{login ? "Welcome back" : "Create your account"}</h1>
          <p className="mt-1 text-soft">{login ? "Sign in to your sites and their runs." : "Start testing your apps in minutes."}</p>

          {waiting ? (
            <div className="mt-6 rounded-[10px] border border-edge2 bg-panel/80 px-4 py-5 text-center">
              <p className="font-semibold">Finish signing in in your browser</p>
              <p className="mt-1 text-sm text-soft">A {waiting === "google" ? "Google" : "GitHub"} sign-in page opened. Come back here when you're done.</p>
              <button type="button" className="link mt-3 text-sm" onClick={() => setWaiting(null)}>Cancel</button>
            </div>
          ) : anyProvider && (
            <div className="mt-6 space-y-2.5">
              {providers.google && (
                <button type="button" onClick={() => startOAuth("google")} className="flex w-full items-center justify-center gap-2.5 rounded-[10px] border border-edge2 bg-panel/80 px-4 py-2.5 font-semibold transition-colors hover:border-ink">
                  <GoogleIcon /> Continue with Google
                </button>
              )}
              {providers.github && (
                <button type="button" onClick={() => startOAuth("github")} className="flex w-full items-center justify-center gap-2.5 rounded-[10px] border border-edge2 bg-panel/80 px-4 py-2.5 font-semibold transition-colors hover:border-ink">
                  <GitHubIcon /> Continue with GitHub
                </button>
              )}
            </div>
          )}
          {anyProvider && !waiting && (
            <div className="my-5 flex items-center gap-3 text-xs text-faint">
              <span className="h-px flex-1 bg-edge" /> or <span className="h-px flex-1 bg-edge" />
            </div>
          )}

          {!waiting && <form onSubmit={submit} className={`${anyProvider ? "" : "mt-6"} space-y-4 font-medium`}>
            <label className="block text-sm">Email
              <input name="email" type="email" required autoFocus autoComplete="email" className="field" />
            </label>
            <label className="block text-sm">Password
              <input name="password" type="password" required minLength={8} autoComplete={login ? "current-password" : "new-password"}
                placeholder={login ? "" : "At least 8 characters"} className="field" />
            </label>
            {error && <Problem>{error}</Problem>}
            <button className="primary w-full" disabled={busy}>{busy ? "…" : login ? "Sign in" : "Create account"}</button>
          </form>}
        </div>
        <p className="mt-4 text-center text-sm text-soft">
          {login ? <>New here? <button type="button" className="link" onClick={() => { setMode("signup"); setError(undefined); }}>Create an account</button></>
                 : <>Already have an account? <button type="button" className="link" onClick={() => { setMode("login"); setError(undefined); }}>Sign in</button></>}
        </p>
      </div>
    </div>
  );
}
