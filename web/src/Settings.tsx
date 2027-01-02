import { useEffect, useState, type FormEvent } from "react";
import { api } from "./api";
import { Problem, TopBar } from "./parts";

type Settings = {
  email: string | null;
  aiMode: "cloud" | "own" | "none";
  usage: { calls: number; limit: number } | null;
  ownKey: { set: boolean; hint: string | null };
};

function Badge({ on, children }: { on: boolean; children: React.ReactNode }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${on ? "bg-pass/10 text-pass" : "bg-raised text-soft"}`}>
      <span className={`size-1.5 rounded-full ${on ? "bg-pass" : "bg-faint"}`} />{children}
    </span>
  );
}

export function Settings() {
  const [s, setS] = useState<Settings>();
  const [err, setErr] = useState<string>();
  const load = () => api<Settings>("/settings").then(setS).catch((e) => setErr((e as Error).message));
  useEffect(() => { load(); }, []);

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
  async function signOut() { try { await api("/logout", "POST"); } catch { /* ignore */ } location.hash = "/app"; location.reload(); }

  if (err) return <div><TopBar back={{ href: "#/app", label: "Back" }} /><div className="mt-10"><Problem>{err}</Problem></div></div>;
  if (!s) return <div><TopBar back={{ href: "#/app", label: "Back" }} /><div className="mt-10 h-40" /></div>;

  const over = s.usage && s.usage.calls >= s.usage.limit;

  return (
    <div>
      <TopBar back={{ href: "#/app", label: "Back to Replay" }} />

      <div className="relative mt-10">
        <div aria-hidden className="pointer-events-none absolute inset-0 overflow-visible">
          <div className="absolute left-10 top-0 size-64 rounded-full" style={{ background: "radial-gradient(circle, rgba(16,160,90,.16), transparent 70%)", filter: "blur(48px)" }} />
        </div>

        <div className="relative">
          <h1 className="text-2xl font-bold tracking-tight">Settings</h1>

          {/* Account */}
          <section className="panel mt-6 flex items-center justify-between gap-4 p-6">
            <div>
              <h2 className="text-sm font-semibold text-soft">Signed in as</h2>
              <p className="mt-0.5 font-semibold">{s.email ?? "—"}</p>
            </div>
            <button className="text-sm font-medium text-soft hover:text-ink" onClick={signOut}>Sign out</button>
          </section>

          {/* Shared key */}
          <section className="panel mt-5 p-6" style={{ backgroundImage: "linear-gradient(160deg, rgba(16,160,90,.06), rgba(255,255,255,0) 45%)" }}>
            <div className="flex items-center gap-2.5">
              <h2 className="text-lg font-bold tracking-tight">Replay AI</h2>
              <Badge on={s.aiMode === "cloud"}>{s.aiMode === "cloud" ? "In use" : "Available"}</Badge>
            </div>
            <p className="mt-1 text-sm text-soft">Replay's shared AI writes your tests and explains failures. Included with your account, with a fair monthly limit.</p>
            <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3">
              {s.usage && <span className={over ? "text-sm font-semibold text-fail" : "text-sm text-soft"}>{s.usage.calls} / {s.usage.limit} AI runs this month</span>}
              {s.aiMode !== "cloud" && <button className="primary" onClick={() => use("cloud")}>Use Replay AI</button>}
            </div>
            {over && <div className="mt-3"><Problem>You've hit this month's limit. Add your own OpenAI key below to keep going.</Problem></div>}
          </section>

          {/* Own key */}
          <section className="panel mt-5 p-6">
            <div className="flex items-center gap-2.5">
              <h2 className="text-lg font-bold tracking-tight">Your own OpenAI key</h2>
              {s.ownKey.set && <Badge on={s.aiMode === "own"}>{s.aiMode === "own" ? "In use" : "Saved"}</Badge>}
            </div>
            <p className="mt-1 text-sm text-soft">Use your own key for unlimited runs, billed to your OpenAI account. Stored only on this machine.</p>
            {s.ownKey.set ? (
              <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-3">
                <span className="rounded-md bg-raised px-2.5 py-1 font-mono text-sm">sk-{s.ownKey.hint}</span>
                {s.aiMode !== "own" && <button className="primary" onClick={() => use("own")}>Use my key</button>}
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
