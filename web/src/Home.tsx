import { useState, type FormEvent } from "react";
import { api, isActive, useLive, type ProjectSummary } from "./api";
import { HeroStrip, Mark, outcome, Problem, stateDot } from "./parts";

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

  return (
    <div>
      <section className="hero px-7 pt-7 pb-0 md:px-10 md:pt-10">
        <div className="flex items-center gap-2.5">
          <Mark />
          <span className="text-lg font-bold tracking-tight">Replay</span>
          <span className="chip-dark ml-1">deterministic QA</span>
        </div>

        <h1 className="mt-8 max-w-2xl text-4xl leading-[1.05] font-bold tracking-tight md:text-5xl">
          Ship knowing<br />nothing broke.
        </h1>
        <p className="mt-4 max-w-md text-white/60">
          Replay explores your app, writes the end-to-end tests itself, and tells you — for certain — when a new build breaks one.
        </p>

        <form onSubmit={quickAdd} className="mt-7 flex max-w-xl flex-col gap-2.5 sm:flex-row">
          <input name="url" type="url" required autoFocus placeholder="Paste a site URL to test — https://…"
            className="mt-0 flex-1 rounded-[10px] border border-white/15 bg-white/10 px-3.5 py-2.5 text-white placeholder:text-white/45 focus:border-white/60 focus:bg-white/15 focus:outline-none" />
          <button disabled={busy}
            className="rounded-[10px] bg-white px-5 py-2.5 font-semibold text-ink transition hover:bg-white/90 active:translate-y-px disabled:opacity-50">
            {busy ? "Adding…" : "Add site"}
          </button>
        </form>
        <p className="mt-2.5 text-sm text-white/45">
          Needs a login or creates data? <a href="#/new" className="text-white underline decoration-white/30 hover:decoration-white">Use the full setup</a>.
        </p>
        {addError && <div className="mt-4 max-w-xl"><Problem>{addError}</Problem></div>}

        <div className="mt-9 h-16 md:h-20"><HeroStrip /></div>
      </section>

      <section className="mt-10">
        <div className="flex items-baseline justify-between">
          <h2 className="text-lg font-bold tracking-tight">Your sites</h2>
          {projects && projects.length > 0 && <span className="text-sm text-faint">{projects.length} tracked</span>}
        </div>

        {error && <div className="mt-4"><Problem>{error}</Problem></div>}

        {projects?.length === 0 ? (
          <div className="panel mt-4 px-6 py-12 text-center">
            <p className="font-medium">No sites yet</p>
            <p className="mt-1 text-sm text-soft">Paste a URL above and Replay will learn how it should behave.</p>
          </div>
        ) : (
          <ul className="mt-4 grid gap-3 sm:grid-cols-2">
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
      </section>
    </div>
  );
}
