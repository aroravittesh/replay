import { useEffect, useState, type FormEvent } from "react";
import { api } from "./api";
import { Problem, TopBar } from "./parts";

type Settings = {
  mode: "none" | "cloud" | "own";
  cloud: { connected: boolean; email: string | null; url: string; usage: { calls: number; limit: number } | null };
  ownKey: { set: boolean; hint: string | null };
};

function Badge({ on, children }: { on: boolean; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
      on ? "bg-pass/10 text-pass" : "bg-raised text-soft"}`}>
      <span className={`size-1.5 rounded-full ${on ? "bg-pass" : "bg-faint"}`} />{children}
    </span>
  );
}

export function Settings() {
  const [s, setS] = useState<Settings>();
  const [err, setErr] = useState<string>();
  const load = () => api<Settings>("/settings").then(setS).catch((e) => setErr((e as Error).message));
  useEffect(() => { load(); }, []);

  // --- cloud sign-in ---
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [busyCloud, setBusyCloud] = useState(false);
  const [cloudErr, setCloudErr] = useState<string>();
  async function connect(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusyCloud(true); setCloudErr(undefined);
    try {
      await api("/settings/connect", "POST", { email: String(f.get("email")), password: String(f.get("password")), action: authMode });
      await load();
    } catch (e) { setCloudErr((e as Error).message); }
    finally { setBusyCloud(false); }
  }
  async function disconnect() { try { await api("/settings/disconnect", "POST"); await load(); } catch (e) { setCloudErr((e as Error).message); } }

  // --- own key ---
  const [busyKey, setBusyKey] = useState(false);
  const [keyErr, setKeyErr] = useState<string>();
  async function saveKey(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusyKey(true); setKeyErr(undefined);
    try { await api("/settings/key", "POST", { key: String(f.get("key")) }); (e.target as HTMLFormElement).reset(); await load(); }
    catch (e) { setKeyErr((e as Error).message); }
    finally { setBusyKey(false); }
  }
  async function removeKey() { try { await api("/settings/key", "DELETE"); await load(); } catch (e) { setKeyErr((e as Error).message); } }
  async function use(mode: "cloud" | "own") { try { await api("/settings/mode", "POST", { mode }); await load(); } catch (e) { setErr((e as Error).message); } }

  if (err) return <div><TopBar back={{ href: "#/app", label: "Back" }} /><div className="mt-10"><Problem>{err}</Problem></div></div>;
  if (!s) return <div><TopBar back={{ href: "#/app", label: "Back" }} /><div className="mt-10 h-40" /></div>;

  const active = s.mode;
  const over = s.cloud.usage && s.cloud.usage.calls >= s.cloud.usage.limit;

  return (
    <div>
      <TopBar back={{ href: "#/app", label: "Back to Replay" }} />

      <div className="relative mt-10">
        <div aria-hidden className="pointer-events-none absolute inset-0 overflow-visible">
          <div className="absolute left-10 top-0 size-64 rounded-full" style={{ background: "radial-gradient(circle, rgba(16,160,90,.16), transparent 70%)", filter: "blur(48px)" }} />
        </div>

        <div className="relative">
          <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
          <p className="mt-1 text-soft">Replay runs tests on your machine. It only needs an AI to write the tests and explain failures — choose how to connect one.</p>

          {active === "none" && (
            <div className="mt-5 rounded-[12px] border border-flaky/40 bg-flaky/10 px-4 py-3 text-sm font-medium text-flaky">
              No AI connected yet. Pick one of the options below before running a site.
            </div>
          )}

          {/* ---- Replay AI (cloud) ---- */}
          <section className="panel mt-6 p-6" style={{ backgroundImage: "linear-gradient(160deg, rgba(16,160,90,.06), rgba(255,255,255,0) 45%)" }}>
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="text-lg font-bold tracking-tight">Replay AI</h2>
                  {s.cloud.connected && <Badge on={active === "cloud"}>{active === "cloud" ? "In use" : "Connected"}</Badge>}
                </div>
                <p className="mt-1 text-sm text-soft">Sign in and use Replay's shared AI. Easiest to start — no key needed. Fair monthly limit.</p>
              </div>
            </div>

            {s.cloud.connected ? (
              <div className="mt-4 space-y-3">
                <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
                  <span className="font-medium">{s.cloud.email}</span>
                  {s.cloud.usage && (
                    <span className={over ? "font-semibold text-fail" : "text-soft"}>
                      {s.cloud.usage.calls} / {s.cloud.usage.limit} AI runs this month
                    </span>
                  )}
                </div>
                {over && <Problem>You've hit this month's limit. Add your own OpenAI key below to keep going.</Problem>}
                <div className="flex items-center gap-3">
                  {active !== "cloud" && <button className="primary" onClick={() => use("cloud")}>Use Replay AI</button>}
                  <button className="text-sm font-medium text-soft hover:text-ink" onClick={disconnect}>Sign out</button>
                </div>
              </div>
            ) : (
              <form onSubmit={connect} className="mt-4 space-y-3 font-medium">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="block text-sm">Email
                    <input name="email" type="email" required autoComplete="email" className="field" />
                  </label>
                  <label className="block text-sm">Password
                    <input name="password" type="password" required minLength={8} autoComplete={authMode === "login" ? "current-password" : "new-password"} className="field" />
                  </label>
                </div>
                {cloudErr && <Problem>{cloudErr}</Problem>}
                <div className="flex items-center gap-4">
                  <button className="primary" disabled={busyCloud}>{busyCloud ? "…" : authMode === "login" ? "Sign in" : "Create account"}</button>
                  <button type="button" className="link text-sm" onClick={() => { setAuthMode(authMode === "login" ? "signup" : "login"); setCloudErr(undefined); }}>
                    {authMode === "login" ? "Create an account" : "I already have an account"}
                  </button>
                </div>
              </form>
            )}
          </section>

          {/* ---- Own OpenAI key ---- */}
          <section className="panel mt-5 p-6">
            <div className="flex items-center gap-2.5">
              <h2 className="text-lg font-bold tracking-tight">Your own OpenAI key</h2>
              {s.ownKey.set && <Badge on={active === "own"}>{active === "own" ? "In use" : "Saved"}</Badge>}
            </div>
            <p className="mt-1 text-sm text-soft">Use your own key for unlimited runs, billed to your OpenAI account. It's stored only on this machine and never leaves it except to call OpenAI.</p>

            {s.ownKey.set ? (
              <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3">
                <span className="rounded-md bg-raised px-2.5 py-1 font-mono text-sm">sk-{s.ownKey.hint}</span>
                {active !== "own" && <button className="primary" onClick={() => use("own")}>Use my key</button>}
                <button className="text-sm font-medium text-soft hover:text-ink" onClick={removeKey}>Remove</button>
              </div>
            ) : (
              <form onSubmit={saveKey} className="mt-4 space-y-3 font-medium">
                <label className="block text-sm">API key
                  <input name="key" type="password" required placeholder="sk-…" autoComplete="off" className="field font-mono" />
                </label>
                {keyErr && <Problem>{keyErr}</Problem>}
                <button className="primary" disabled={busyKey}>{busyKey ? "…" : "Save key"}</button>
              </form>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
