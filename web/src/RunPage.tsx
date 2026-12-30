import { useEffect, useRef, useState } from "react";
import { api, isActive, useLive, type Bug, type Result, type Run } from "./api";
import { outcome, Problem, Strip, tally, when } from "./parts";

const SEVERITY = { high: "High severity", medium: "Medium severity", low: "Low severity" };

function Failure({ result: r }: { result: Result }) {
  const { steps, failedStep, error, url, screenshot } = r.detail;
  return (
    <details className="border-b border-line py-2">
      <summary className="cursor-pointer font-medium break-words">{r.name}</summary>
      <ol className="mt-3 list-decimal space-y-1 pl-6">
        {steps.slice(0, failedStep ?? undefined).map((s, i) => (
          <li key={i} className={`break-words ${i + 1 === failedStep ? "font-semibold text-fail" : ""}`}>
            {s}{i + 1 === failedStep && <span className="block font-normal">{error}</span>}
          </li>
        ))}
      </ol>
      {failedStep && <p className="mt-3 break-all text-soft">Ended on {url}</p>}
      {screenshot && (
        <img src={`/api/results/${r.id}/screenshot`} alt="The page when this test failed" loading="lazy" className="mt-3 max-h-[36rem] border border-line" />
      )}
    </details>
  );
}

function BugCard({ bug, failed, onError }: { bug: Bug; failed: Result[]; onError: (m: string) => void }) {
  const [verdict, setVerdict] = useState(bug.verdict);
  async function judge(next: Bug["verdict"]) {
    const before = verdict;
    setVerdict(next);
    await api(`/bugs/${bug.id}`, "PATCH", { verdict: next }).catch((err) => { setVerdict(before); onError(err.message); });
  }
  const choice = (value: "real" | "false_alarm", text: string) => (
    <button aria-pressed={verdict === value} onClick={() => judge(verdict === value ? null : value)}
      className={`rounded border px-3 py-1 text-sm font-semibold ${verdict === value ? "border-ink bg-ink text-white" : "border-soft/60 hover:bg-wash"}`}>
      {text}
    </button>
  );

  return (
    <article className="border-t border-line py-7">
      <h2 className="text-xl font-bold text-balance">{bug.title}</h2>
      <p className={bug.severity === "high" ? "font-semibold text-fail" : "font-semibold text-soft"}>{SEVERITY[bug.severity]}</p>
      <div className="mt-3 max-w-prose space-y-4">
        <p>{bug.detail.whatHappens}</p>
        <div><h3 className="font-semibold">Evidence</h3><p>{bug.detail.evidence}</p></div>
        <div><h3 className="font-semibold">Likely cause, according to the AI</h3><p>{bug.detail.likelyCause}</p></div>
      </div>
      <h3 className="mt-5 font-semibold">How to reproduce it</h3>
      {bug.detail.failures.map((n) => failed[n - 1] && <Failure key={n} result={failed[n - 1]} />)}
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <span className="mr-1">Is Replay right?</span>
        {choice("real", "Real bug")}
        {choice("false_alarm", "False alarm")}
      </div>
    </article>
  );
}

function Log({ lines, live }: { lines: string[]; live: boolean }) {
  const box = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const el = box.current;
    // Follow new lines, unless you've scrolled up to read something
    if (el && live && el.scrollHeight - el.scrollTop - el.clientHeight < 200) el.scrollTop = el.scrollHeight;
  }, [lines.length, live]);
  return <pre ref={box} tabIndex={0} aria-label="Log" className="mt-3 max-h-[28rem] overflow-auto bg-wash p-4 text-sm leading-6 whitespace-pre-wrap">{lines.join("\n")}</pre>;
}

export function RunPage({ id }: { id: number }) {
  const { data: run, error } = useLive<Run>(`/runs/${id}`, (d) => isActive(d.status));
  const [problem, setProblem] = useState<string>();
  if (!run) return error ? <Problem>{error}</Problem> : null;

  const live = isActive(run.status);
  const failed = run.results.filter((r) => r.status === "failed");
  const flaky = run.results.filter((r) => r.status === "flaky");
  const passed = run.results.filter((r) => r.status === "passed");
  const suspicious = run.kind === "check" && failed.length >= 4 && failed.length / run.results.length >= 0.6;

  return (
    <>
      <a href={`#/projects/${run.project_id}`} className="text-act underline underline-offset-2">Back to all runs</a>
      <h1 className="mt-3 text-3xl font-bold" aria-live="polite">{outcome({ ...run, bugs: run.bugs.length })}</h1>
      <p className="break-words text-soft">
        {run.target_url}, {when(run.created_at)}{Object.entries(run.vars).map(([k, v]) => `, ${k} is ${v}`)}
      </p>

      {run.results.length > 0 && <div className="mt-6"><Strip results={run.results} tall /><p className="mt-1">{tally(run.results)}</p></div>}
      <div className="mt-6 space-y-4 empty:hidden">
        {error && <Problem>{error}</Problem>}
        {problem && <Problem>{problem}</Problem>}
        {run.error && <Problem>{run.error}</Problem>}
        {suspicious && (
          <Problem>Most tests failed, so check the setup before trusting these. The site may be down, the login may have failed, or this may be a different version of the app.</Problem>
        )}
      </div>

      {live ? <Log lines={run.log} live /> : (
        <>
          {run.suspects.length > 0 && (
            <section className="mt-8">
              <h2 className="text-xl font-bold">Worth a look</h2>
              <p className="text-soft">Replay noticed these while exploring. They may already be bugs.</p>
              <ul className="mt-3 space-y-3">
                {run.suspects.map((s, i) => (
                  <li key={i} className="border-l-4 border-flaky pl-3">
                    <span className="block font-semibold first-letter:uppercase">{s.problem}</span>
                    <a href={s.url} target="_blank" rel="noreferrer" className="break-all text-act underline underline-offset-2">{s.url}</a>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <div className="mt-8">{run.bugs.map((b) => <BugCard key={b.id} bug={b} failed={failed} onError={setProblem} />)}</div>
          {run.bugs.length === 0 && failed.length > 0 && (
            <section className="mt-8">
              <h2 className="text-xl font-bold">Failed tests</h2>
              <p className="max-w-prose text-soft">
                {run.kind === "learn" && "These were left out of the baseline. Each one is either a bad test or a bug the site already has."}
              </p>
              {failed.map((r) => <Failure key={r.id} result={r} />)}
            </section>
          )}
          {flaky.length > 0 && (
            <section className="mt-8">
              <h2 className="text-xl font-bold">Flaky tests</h2>
              <p className="text-soft">These failed once, then passed.</p>
              {flaky.map((r) => <Failure key={r.id} result={r} />)}
            </section>
          )}
          <section className="mt-8 space-y-3 border-t border-line pt-6">
            {passed.length > 0 && (
              <details>
                <summary className="cursor-pointer font-medium">{passed.length} tests passed</summary>
                <ul className="mt-2 list-disc space-y-1 pl-6">{passed.map((r) => <li key={r.id} className="break-words">{r.name}</li>)}</ul>
              </details>
            )}
            <details><summary className="cursor-pointer font-medium">Full log</summary><Log lines={run.log} live={false} /></details>
            {run.kind === "check" && run.results.length > 0 && (
              <a href={`/api/runs/${run.id}/report`} target="_blank" rel="noreferrer" className="inline-block text-act underline underline-offset-2">Open a report you can share</a>
            )}
          </section>
        </>
      )}
    </>
  );
}
