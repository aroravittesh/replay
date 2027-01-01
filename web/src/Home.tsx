import { useEffect, useState, type FormEvent } from "react";
import { api, isActive, isDesktop, useLive, type ProjectSummary } from "./api";
import { HeroAmbient, outcome, Problem, stateDot, TopBar } from "./parts";

// Desktop only: nudge to Settings until an AI (cloud sign-in or own key) is connected.
function AiNotice() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    if (!isDesktop()) return;
    api<{ mode: string }>("/settings").then((s) => setShow(s.mode === "none")).catch(() => {});
  }, []);
  if (!show) return null;
  return (
    <a href="#/settings" className="mt-6 flex items-center justify-between gap-4 rounded-[12px] border border-flaky/40 bg-flaky/10 px-4 py-3 text-sm font-medium text-flaky transition hover:border-flaky">
      <span>Connect an AI to let Replay write tests — sign in or add your OpenAI key.</span>
      <span className="shrink-0 font-semibold">Open Settings ›</span>
    </a>
  );
}

function Stat({ value, label }: { value: number | string; label: string }) {
  return (
    <div className="panel p-4">
      <p className="text-2xl font-bold tabular-nums">{value}</p>
      <p className="mt-0.5 text-sm text-soft">{label}</p>
    </div>
  );
}

export function Home() {
  const { data: projects, error, reload } = useLive<ProjectSummary[]>("/projects", (d) => d.some((p) => isActive(p.last_run?.status)));
  const [busy, setBusy] = useState(false);
  const [addError, setAddError] = useState<string>();

  async function quickAdd(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const url = String(form.get("url") ?? "").trim();
    if (!url) return;
    setBusy(true); setAddError(undefined);
    try {
      const p = await api<{ id: number }>("/projects", "POST", { url });
      location.hash = `/projects/${p.id}`;
    } catch (err) {
      setAddError((err as Error).message);
      setBusy(false);
      reload();
    }
  }

  const has = projects && projects.length > 0;
  const checks = projects?.reduce((n, p) => n + p.tests, 0) ?? 0;
  const attention = projects?.filter((p) => p.last_run && p.last_run.kind === "check" && (p.last_run.bugs > 0 || p.last_run.status === "error")).length ?? 0;

  return (
    <div>
      <TopBar back={{ href: "#/", label: "Go Back" }} />

      <AiNotice />

      {/* Command panel — add a site */}
      <section className="hero relative mt-8 overflow-hidden px-6 py-8 md:px-10 md:py-10">
        <HeroAmbient />
        <div className="relative z-10">
          <h1 className="text-3xl font-bold tracking-tight">Your sites</h1>
          <p className="mt-1.5 text-white/60">Add a site to test, or open one Replay already knows.</p>
          <form onSubmit={quickAdd} className="mt-6 flex max-w-2xl flex-col gap-2.5 sm:flex-row">
            <input name="url" type="url" required autoFocus placeholder="Paste a site URL — https://…"
              className="flex-1 rounded-[10px] border border-white/15 bg-white/10 px-3.5 py-2.5 text-white placeholder:text-white/45 focus:border-white/60 focus:bg-white/15 focus:outline-none" />
            <button disabled={busy}
              className="rounded-[10px] bg-white px-5 py-2.5 font-semibold text-ink transition hover:bg-white/90 active:translate-y-px disabled:opacity-50">
              {busy ? "Adding…" : "Add site"}
            </button>
          </form>
          <p className="mt-2.5 text-sm text-white/45">
            Needs a login or creates data? <a href="#/new" className="text-white underline decoration-white/30 hover:decoration-white">Use the full setup</a>.
          </p>
          {addError && <div className="mt-4 max-w-2xl"><Problem>{addError}</Problem></div>}
        </div>
      </section>

      {error && <div className="mt-4"><Problem>{error}</Problem></div>}

      {has && (
        <div className="mt-4 grid grid-cols-3 gap-3">
          <Stat value={projects!.length} label={projects!.length === 1 ? "site" : "sites"} />
          <Stat value={checks} label="checks known" />
          <Stat value={attention} label="need attention" />
        </div>
      )}

      <div className="mt-8 flex items-baseline justify-between">
        <h2 className="text-lg font-bold tracking-tight">{has ? "Sites" : ""}</h2>
      </div>

      {projects?.length === 0 ? (
        <div className="panel mt-2 flex flex-col items-center px-6 py-16 text-center">
          <span className="flex size-12 items-center justify-center rounded-full border border-edge2 bg-raised text-xl">↑</span>
          <p className="mt-4 font-semibold">No sites yet</p>
          <p className="mt-1 max-w-sm text-sm text-soft">Paste a URL above. Replay will explore the app, write tests, and learn how it should behave — then watch for anything that breaks.</p>
        </div>
      ) : (
        <ul className="mt-3 grid gap-3 sm:grid-cols-2">
          {projects?.map((p) => (
            <li key={p.id}>
              <a href={`#/projects/${p.id}`} className="card group flex h-full flex-col p-5">
                <span className="flex items-start gap-2.5">
                  <span className={`dot mt-1.5 shrink-0 ${p.last_run ? stateDot(p.last_run) : "dot-idle"}`} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{p.name}</span>
                    <span className="block truncate font-mono text-sm text-faint">{p.url}</span>
                  </span>
                  <span aria-hidden className="text-faint transition-transform group-hover:translate-x-0.5">›</span>
                </span>
                <span className="mt-4 flex items-center justify-between border-t border-edge pt-3 text-sm">
                  <span className="font-medium text-soft">{p.last_run ? outcome(p.last_run) : "Not learned yet"}</span>
                  {p.tests > 0 && <span className="chip">{p.tests} checks</span>}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
