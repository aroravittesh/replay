import { useEffect, useRef, useState } from "react";
import { api, isActive, useLive, type Bug, type Result, type Run } from "./api";
import { Counts, outcome, Problem, Strip, TopBar, when } from "./parts";

const SEVERITY: Record<Bug["severity"], string> = { high: "High", medium: "Medium", low: "Low" };
const SEV_CLASS: Record<Bug["severity"], string> = {
  high: "border-fail/40 bg-fail/10 text-fail",
  medium: "border-flaky/40 bg-flaky/10 text-flaky",
  low: "border-edge2 bg-raised text-soft",
};

function Failure({ result: r }: { result: Result }) {
  const { steps, failedStep, error, url, screenshot } = r.detail;
  return (
    <details className="group rounded-[10px] border border-edge bg-raised/40 open:bg-raised/60">
      <summary className="flex items-center gap-2.5 px-3.5 py-3 font-medium break-words">
        <span aria-hidden className="text-faint transition-transform group-open:rotate-90">›</span>
        <span className="dot dot-fail shrink-0" />
        <span className="min-w-0">{r.name}</span>
      </summary>
      <div className="px-4 pb-4 pl-10">
        <ol className="list-decimal space-y-1.5 pl-5 font-mono text-sm marker:text-faint">
          {steps.slice(0, failedStep ?? undefined).map((s, i) => (
            <li key={i} className={`break-words ${i + 1 === failedStep ? "font-semibold text-fail" : "text-soft"}`}>
              {s}{i + 1 === failedStep && <span className="mt-1 block font-sans font-normal">{error}</span>}
            </li>
          ))}
        </ol>
        {failedStep && <p className="mt-3 font-mono text-xs break-all text-faint">ended on {url}</p>}
        {screenshot && (
          <img src={`/api/results/${r.id}/screenshot`} alt="The page when this test failed" loading="lazy"
            className="mt-3 max-h-[36rem] rounded-lg border border-edge" />
        )}
      </div>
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
      className={`rounded-[9px] border px-3 py-1.5 text-sm font-semibold transition-colors ${verdict === value ? "border-act bg-act text-bg" : "border-edge2 text-soft hover:border-act/50 hover:text-ink"}`}>
      {text}
    </button>
  );

  return (
    <article className="panel p-6">
      <div className="flex flex-wrap items-center gap-3">
        <span className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${SEV_CLASS[bug.severity]}`}>{SEVERITY[bug.severity]} severity</span>
        {verdict === "real" && <span className="chip text-pass"><span className="dot dot-pass" />Confirmed real</span>}
        {verdict === "false_alarm" && <span className="chip">Marked false alarm</span>}
      </div>
      <h2 className="mt-3 text-xl font-bold text-balance">{bug.title}</h2>
      <p className="mt-2 max-w-prose text-soft">{bug.detail.whatHappens}</p>
      <dl className="mt-4 grid gap-4 sm:grid-cols-2">
        <div className="rounded-[10px] border border-edge bg-raised/40 p-3.5">
          <dt className="text-xs font-semibold tracking-wide text-faint uppercase">Evidence</dt>
          <dd className="mt-1 text-sm">{bug.detail.evidence}</dd>
        </div>
        <div className="rounded-[10px] border border-edge bg-raised/40 p-3.5">
          <dt className="text-xs font-semibold tracking-wide text-faint uppercase">Likely cause · AI's opinion</dt>
          <dd className="mt-1 text-sm">{bug.detail.likelyCause}</dd>
        </div>
      </dl>
      <h3 className="mt-5 mb-2 text-sm font-semibold tracking-wide text-faint uppercase">How to reproduce</h3>
      <div className="space-y-2">
        {bug.detail.failures.map((n) => failed[n - 1] && <Failure key={n} result={failed[n - 1]} />)}
      </div>
      <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-edge pt-4">
        <span className="mr-1 text-sm text-soft">Is Replay right?</span>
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
  return (
    <div className="overflow-hidden rounded-[12px] border border-edge bg-[#07090e]">
      <div className="flex items-center gap-2 border-b border-edge px-4 py-2">
        <span className={`dot ${live ? "dot-live" : "dot-idle"}`} />
        <span className="font-mono text-xs tracking-wide text-faint">{live ? "running" : "log"}</span>
      </div>
      <pre ref={box} tabIndex={0} aria-label="Log"
        className="max-h-[28rem] overflow-auto p-4 font-mono text-[13px] leading-6 whitespace-pre-wrap text-soft">{lines.join("\n")}</pre>
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="mt-8">
      <h2 className="text-lg font-bold">{title}</h2>
      {hint && <p className="mt-0.5 text-sm text-soft">{hint}</p>}
      <div className="mt-3">{children}</div>
    </section>
  );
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
  const head = { ...run, bugs: run.bugs.length };
  const accent = head.status === "error" || run.bugs.length ? "bg-fail"
    : head.status === "running" || head.status === "queued" ? "bg-edge2" : "bg-pass";

  return (
    <div>
      <TopBar back={{ href: `#/projects/${run.project_id}`, label: "Back to site" }} />

      <div className="panel mt-8 overflow-hidden">
        <div className="flex gap-4 p-6">
          <span className={`mt-2 h-10 w-1.5 shrink-0 rounded-full ${accent}`} />
          <div className="min-w-0 flex-1">
            <h1 className="text-[2rem] leading-tight font-bold tracking-tight" aria-live="polite">{outcome(head)}</h1>
            <p className="mt-1 font-mono text-sm break-words text-faint">
              {run.target_url} · {when(run.created_at)}{Object.entries(run.vars).map(([k, v]) => ` · ${k}=${v}`)}
            </p>
          </div>
        </div>
        {run.results.length > 0 && (
          <div className="border-t border-edge bg-raised px-6 py-4">
            <Strip results={run.results} tall />
            <div className="mt-3"><Counts results={run.results} /></div>
          </div>
        )}
      </div>

      <div className="mt-5 space-y-3 empty:hidden">
        {error && <Problem>{error}</Problem>}
        {problem && <Problem>{problem}</Problem>}
        {run.error && <Problem>{run.error}</Problem>}
        {suspicious && (
          <Problem>Most tests failed, so check the setup before trusting these. The site may be down, the login may have failed, or this may be a different version of the app.</Problem>
        )}
      </div>

      {live ? <div className="mt-6"><Log lines={run.log} live /></div> : (
        <>
          {run.suspects.length > 0 && (
            <Section title="Worth a look" hint="Replay noticed these while exploring. They may already be bugs.">
              <ul className="space-y-2">
                {run.suspects.map((s, i) => (
                  <li key={i} className="rounded-[10px] border border-flaky/30 bg-flaky/[0.06] px-4 py-3">
                    <span className="flex items-center gap-2 font-semibold first-letter:uppercase"><span className="dot dot-flaky shrink-0" />{s.problem}</span>
                    <a href={s.url} target="_blank" rel="noreferrer" className="mt-1 block pl-4 font-mono text-sm break-all link">{s.url}</a>
                  </li>
                ))}
              </ul>
            </Section>
          )}

          {run.bugs.length > 0 && (
            <div className="mt-8 space-y-4">
              {run.bugs.map((b) => <BugCard key={b.id} bug={b} failed={failed} onError={setProblem} />)}
            </div>
          )}

          {run.bugs.length === 0 && failed.length > 0 && (
            <Section title="Failed tests"
              hint={run.kind === "learn" ? "These were left out of the baseline. Each one is either a bad test or a bug the site already has." : undefined}>
              <div className="space-y-2">{failed.map((r) => <Failure key={r.id} result={r} />)}</div>
            </Section>
          )}

          {flaky.length > 0 && (
            <Section title="Flaky tests" hint="These failed once, then passed.">
              <div className="space-y-2">{flaky.map((r) => <Failure key={r.id} result={r} />)}</div>
            </Section>
          )}

          <section className="mt-8 space-y-3 border-t border-edge pt-6">
            {passed.length > 0 && (
              <details className="group">
                <summary className="inline-flex items-center gap-2 font-medium text-soft hover:text-ink">
                  <span aria-hidden className="transition-transform group-open:rotate-90">›</span>
                  <span className="dot dot-pass" />{passed.length} tests passed
                </summary>
                <ul className="mt-3 grid gap-1.5 pl-6 font-mono text-sm text-soft sm:grid-cols-2">{passed.map((r) => <li key={r.id} className="break-words">{r.name}</li>)}</ul>
              </details>
            )}
            <details className="group">
              <summary className="inline-flex items-center gap-2 font-medium text-soft hover:text-ink">
                <span aria-hidden className="transition-transform group-open:rotate-90">›</span> Full log
              </summary>
              <div className="mt-3"><Log lines={run.log} live={false} /></div>
            </details>
            {run.kind === "check" && run.results.length > 0 && (
              <a href={`/api/runs/${run.id}/report`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm font-semibold link">
                Open a report you can share <span aria-hidden>↗</span>
              </a>
            )}
          </section>
        </>
      )}
    </div>
  );
}
