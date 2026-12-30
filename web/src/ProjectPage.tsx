import { useState, type FormEvent } from "react";
import { api, isActive, useLive, type Project } from "./api";
import { outcome, Problem, Strip, tally, when } from "./parts";

export function ProjectPage({ id }: { id: number }) {
  const { data: p, error, reload } = useLive<Project>(`/projects/${id}`, (d) => d.runs.some((r) => isActive(r.status)));
  const [startError, setStartError] = useState<string>();
  if (!p) return error ? <Problem>{error}</Problem> : null;

  const busy = p.runs.some((r) => isActive(r.status));
  const ready = p.tests.length > 0;
  const observed = p.tests.filter((t) => t.source === "observed").length;
  const judged = p.verdicts.real + p.verdicts.false_alarm;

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
    <>
      <h1 className="text-3xl font-bold break-words">{p.name}</h1>
      <a href={p.url} target="_blank" rel="noreferrer" className="break-all text-act underline underline-offset-2">{p.url}</a>
      {error && <div className="mt-4"><Problem>{error}</Problem></div>}

      <section className="mt-8 border-y border-line py-6">
        {ready ? (
          <form onSubmit={check}>
            <p className="max-w-prose">
              Replay knows {p.tests.length} things that should work here: {observed} it saw while exploring
              and {p.tests.length - observed} longer journeys written by AI.
            </p>
            <details className="mt-3">
              <summary className="cursor-pointer font-medium">Check a different version</summary>
              <div className="mt-3 grid max-w-2xl gap-4 font-medium sm:grid-cols-2">
                <label>Address<input name="url" type="url" placeholder={p.url} className="field" /></label>
                {swappable.map((v) => <label key={v}>{v}<input name={v} placeholder="From your .env file" className="field" /></label>)}
              </div>
            </details>
            <div className="mt-5 flex flex-wrap gap-3">
              <button className="primary" disabled={busy}>Check for bugs</button>
              <button type="button" className="secondary" disabled={busy} onClick={() => start("learn")}>Learn again</button>
            </div>
          </form>
        ) : (
          <>
            <p className="max-w-prose">
              First, Replay needs to see the site working. It explores the pages, writes tests, and keeps the ones that pass.
              This takes a few minutes and costs a few cents of OpenAI credit.
            </p>
            <button className="primary mt-5" disabled={busy} onClick={() => start("learn")}>Learn this site</button>
          </>
        )}
        {startError && <div className="mt-4"><Problem>{startError}</Problem></div>}
      </section>

      {p.runs.length > 0 && (
        <section className="mt-8">
          <h2 className="text-xl font-bold">Runs</h2>
          <p className="text-soft">Each mark is one test. Tall red marks failed.</p>
          <ul className="mt-3">
            {p.runs.map((r) => (
              <li key={r.id} className="border-b border-line">
                <a href={`#/runs/${r.id}`} className="grid gap-x-6 gap-y-1 py-3 hover:bg-wash sm:grid-cols-[14rem_1fr]">
                  <span>
                    <span className={`font-semibold ${r.status === "error" || r.bugs ? "text-fail" : ""}`}>{outcome(r)}</span>
                    <span className="block text-sm text-soft">{when(r.created_at)}</span>
                    {Object.entries(r.vars).map(([k, v]) => <span key={k} className="block text-sm break-all text-soft">{k} is {v}</span>)}
                    {r.target_url !== p.url && <span className="block text-sm break-all text-soft">{r.target_url}</span>}
                  </span>
                  {r.results.length > 0
                    ? <span className="min-w-0 self-center"><Strip results={r.results} /><span className="text-sm text-soft">{tally(r.results)}</span></span>
                    : <span className="self-center text-soft">{r.error}</span>}
                </a>
              </li>
            ))}
          </ul>
          {judged > 0 && (
            <p className="mt-5">Of the {judged} bug{judged > 1 ? "s" : ""} you've judged, {p.verdicts.real} {p.verdicts.real === 1 ? "was" : "were"} real.</p>
          )}
        </section>
      )}
    </>
  );
}
