import type { ReactNode } from "react";
import type { RunStatus, Status } from "./api";

const COLOR: Record<Status, string> = { passed: "bg-pass", failed: "bg-fail", flaky: "bg-flaky" };

// One tick per test, always in the same order, so stacked runs line up column by column.
// Failures are also taller, so they don't rely on colour alone
export function Strip({ results, tall }: { results: { name: string; status: Status }[]; tall?: boolean }) {
  const failed = results.filter((r) => r.status === "failed").length;
  const flaky = results.filter((r) => r.status === "flaky").length;
  const summary = `${results.length - failed - flaky} passed, ${failed} failed${flaky ? `, ${flaky} flaky` : ""}`;
  return (
    <div role="img" aria-label={summary} className={`flex items-center gap-[2px] ${tall ? "h-14" : "h-8"}`}>
      {results.map((r, i) => (
        <span key={i} title={`${r.name}: ${r.status}`}
          className={`max-w-3 min-w-[2px] flex-1 ${COLOR[r.status]} ${r.status === "passed" ? "h-1/2" : "h-full"}`} />
      ))}
    </div>
  );
}

export const tally = (results: { status: Status }[]) => {
  const n = (s: Status) => results.filter((r) => r.status === s).length;
  return `${n("passed")} passed, ${n("failed")} failed${n("flaky") ? `, ${n("flaky")} flaky` : ""}`;
};

export function outcome(run: { kind: "learn" | "check"; status: RunStatus; bugs: number; failed?: number }): string {
  if (run.status === "queued") return "Waiting to start";
  if (run.status === "running") return run.kind === "learn" ? "Learning the site" : "Checking for bugs";
  if (run.status === "error") return "Stopped with an error";
  if (run.kind === "learn") return "Learned the site";
  return run.bugs === 0 ? "No bugs found" : `${run.bugs} likely bug${run.bugs > 1 ? "s" : ""}`;
}

export const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function Problem({ children }: { children: ReactNode }) {
  return <p role="alert" className="border-l-4 border-fail py-1 pl-3 text-fail">{children}</p>;
}
