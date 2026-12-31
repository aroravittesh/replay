import { useState, type FormEvent } from "react";
import { api, isActive, useLive, type Project } from "./api";
import { Counts, outcome, Problem, stateDot, Strip, TopBar, when } from "./parts";

export function ProjectPage({ id }: { id: number }) {
  const { data: p, error, reload } = useLive<Project>(`/projects/${id}`, (d) => d.runs.some((r) => isActive(r.status)));
  const [startError, setStartError] = useState<string>();
  if (!p) return error ? <Problem>{error}</Problem> : null;

  const busy = p.runs.some((r) => isActive(r.status));
  const ready = p.tests.length > 0;
  const observed = p.tests.filter((t) => t.source === "observed").length;
  const judged = p.verdicts.real + p.verdicts.false_alarm;
  const accuracy = judged > 0 ? Math.round((p.verdicts.real / judged) * 100) : null;

  // Login values that may be swapped for one check, such as another test account. Never passwords
  const swappable = [...new Set((p.login ?? []).flatMap((s) => s.value?.match(/^\$([A-Z][A-Z0-9_]*)$/)?.[1] ?? []))]
    .filter((v) => !/PASS|SECRET|TOKEN|KEY/.test(v));

  async function start(kind: "learn" | "check", body: object = {}) {
    setStartError(undefined);
    try {
      const run = await api<{ id: number }>(`/projects/${id}/${kind}`, "POST", body);
      location.hash = `/runs/${run.id}`;
    } catch (err) {
      setStartError((err as Error).message);
      reload();
    }
  }

  function check(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const vars = Object.fromEntries(swappable.map((v) => [v, String(form.get(v) ?? "").trim()]).filter(([, v]) => v));
    start("check", { url: String(form.get("url")).trim() || undefined, vars });
  }

  return (
    <div>
      <TopBar back={{ href: "#/app", label: "All sites" }} />
      <header className="mt-8">
        <h1 className="text-[2rem] leading-tight font-bold tracking-tight break-words">{p.name}</h1>
        <a href={p.url} target="_blank" rel="noreferrer" className="mt-2 inline-flex max-w-full items-center gap-2 rounded-full border border-edge bg-raised px-3 py-1 text-sm hover:border-act/50">
          <span className="dot dot-act shrink-0" />
          <span className="truncate font-mono text-soft">{p.url}</span>
        </a>
      </header>
      {error && <div className="mt-4"><Problem>{error}</Problem></div>}

      <div className="mt-7 grid grid-cols-3 gap-3">
        <div className="panel p-4">
          <p className="text-sm text-faint">Checks known</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{p.tests.length}</p>
        </div>
        <div className="panel p-4">
          <p className="text-sm text-faint">Runs</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{p.runs.length}</p>
        </div>
        <div className="panel p-4">
          <p className="text-sm text-faint">Flagged real</p>
          <p className="mt-1 text-2xl font-bold tabular-nums">{accuracy === null ? "—" : `${accuracy}%`}</p>
        </div>
      </div>

      <section className="panel mt-3 p-6">
        {ready ? (
          <form onSubmit={check}>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="chip"><span className="dot dot-pass" />{p.tests.length} checks known</span>
              <span className="chip">{observed} observed</span>
              <span className="chip">{p.tests.length - observed} AI journeys</span>
            </div>
            <p className="mt-4 max-w-prose text-soft">
              Replay knows {p.tests.length} things that should work here. Run a check to compare this site — or another copy of it — against that baseline.
            </p>
            <details className="group mt-4">
              <summary className="inline-flex items-center gap-1.5 text-sm font-semibold text-soft hover:text-ink">
                <span aria-hidden className="transition-transform group-open:rotate-90">›</span> Check a different version
              </summary>
              <div className="mt-4 grid max-w-2xl gap-4 font-medium sm:grid-cols-2">
                <label className="text-sm">Address<input name="url" type="url" placeholder={p.url} className="field" /></label>
                {swappable.map((v) => <label key={v} className="text-sm font-mono">{v}<input name={v} placeholder="From your .env file" className="field" /></label>)}
              </div>
            </details>
            <div className="mt-6 flex flex-wrap gap-3">
              <button className="primary" disabled={busy}>{busy ? "Running…" : "Check for bugs"}</button>
              <button type="button" className="secondary" disabled={busy} onClick={() => start("learn")}>Learn again</button>
            </div>
          </form>
        ) : (
          <>
            <h2 className="text-lg font-bold">Learn this site first</h2>
            <p className="mt-2 max-w-prose text-soft">
              Replay explores the pages, writes tests, and keeps the ones that pass — that becomes the baseline every future check compares against.
              It takes a few minutes and a few cents of OpenAI credit.
            </p>
            <button className="primary mt-6" disabled={busy} onClick={() => start("learn")}>{busy ? "Learning…" : "Learn this site"}</button>
          </>
        )}
        {startError && <div className="mt-4"><Problem>{startError}</Problem></div>}
      </section>

      {p.runs.length > 0 && (
        <section className="mt-9">
          <div className="flex items-end justify-between">
            <h2 className="text-lg font-bold">Runs</h2>
            <span className="text-sm text-faint">each mark is one test · tall red failed</span>
          </div>
          <ul className="mt-3 space-y-2">
            {p.runs.map((r) => (
              <li key={r.id}>
                <a href={`#/runs/${r.id}`}
                  className="card grid items-center gap-x-6 gap-y-3 p-4 sm:grid-cols-[15rem_1fr]">
                  <span className="min-w-0">
                    <span className="flex items-center gap-2">
                      <span className={`dot shrink-0 ${stateDot(r)}`} />
                      <span className={`font-semibold ${r.status === "error" || r.bugs ? "text-fail" : ""}`}>{outcome(r)}</span>
                    </span>
                    <span className="mt-1 block pl-4 text-sm text-faint">{when(r.created_at)}</span>
                    {Object.entries(r.vars).map(([k, v]) => <span key={k} className="block pl-4 font-mono text-xs break-all text-faint">{k}={v}</span>)}
                    {r.target_url !== p.url && <span className="block pl-4 font-mono text-xs break-all text-faint">{r.target_url}</span>}
                  </span>
                  {r.results.length > 0
                    ? <span className="min-w-0"><Strip results={r.results} /><span className="mt-1.5 block"><Counts results={r.results} /></span></span>
                    : <span className="text-sm text-soft">{r.error}</span>}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
