import { useState, type FormEvent } from "react";
import { api, isActive, useLive, type ProjectSummary } from "./api";
import { outcome, Problem, stateDot, TopBar } from "./parts";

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
      <TopBar />

      <header className="mt-10">
        <h1 className="text-3xl font-bold tracking-tight">Your sites</h1>
        <p className="mt-1.5 text-soft">Add a site to test, or open one Replay already knows.</p>
      </header>

      <form onSubmit={quickAdd} className="panel mt-5 p-4">
        <div className="flex flex-col gap-2.5 sm:flex-row">
          <input name="url" type="url" required autoFocus placeholder="Paste a site URL — https://…" className="field mt-0 flex-1" />
          <button className="primary whitespace-nowrap" disabled={busy}>{busy ? "Adding…" : "Add site"}</button>
        </div>
        <p className="mt-2.5 text-sm text-faint">
          Needs a login or creates data? <a href="#/new" className="link">Use the full setup</a>.
        </p>
        {addError && <div className="mt-3"><Problem>{addError}</Problem></div>}
      </form>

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
    </div>
  );
}
