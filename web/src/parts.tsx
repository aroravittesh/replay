import type { ReactNode } from "react";
import type { RunStatus, Status } from "./api";

const BAR: Record<Status, string> = { passed: "bg-pass", failed: "bg-fail", flaky: "bg-flaky" };
const HEIGHT: Record<Status, string> = { passed: "h-1/3", failed: "h-full", flaky: "h-2/3" };

// One tick per test, same order every run, so stacked runs line up. Height encodes the
// verdict so it never leans on colour alone — the product's signature mark.
export function Strip({ results, tall }: { results: { name: string; status: Status }[]; tall?: boolean }) {
  const failed = results.filter((r) => r.status === "failed").length;
  const flaky = results.filter((r) => r.status === "flaky").length;
  const summary = `${results.length - failed - flaky} passed, ${failed} failed${flaky ? `, ${flaky} flaky` : ""}`;
  return (
    <div role="img" aria-label={summary}
      className={`flex items-end gap-[2px] overflow-hidden rounded-md ${tall ? "h-16 border border-edge bg-raised p-2" : "h-7"}`}>
      {results.map((r, i) => (
        <span key={i} title={`${r.name}: ${r.status}`}
          className={`min-w-[2px] max-w-[10px] flex-1 self-end rounded-[1.5px] ${BAR[r.status]} ${HEIGHT[r.status]} ${r.status === "passed" ? "opacity-80" : ""}`} />
      ))}
    </div>
  );
}

export const tally = (results: { status: Status }[]) => {
  const n = (s: Status) => results.filter((r) => r.status === s).length;
  return `${n("passed")} passed, ${n("failed")} failed${n("flaky") ? `, ${n("flaky")} flaky` : ""}`;
};

export function Counts({ results }: { results: { status: Status }[] }) {
  const n = (s: Status) => results.filter((r) => r.status === s).length;
  const item = (label: string, count: number, dot: string, show = true) =>
    show ? <span className="inline-flex items-center gap-1.5"><span className={`dot ${dot}`} />{count} {label}</span> : null;
  return (
    <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-soft">
      {item("passed", n("passed"), "dot-pass")}
      {item("failed", n("failed"), "dot-fail", n("failed") > 0)}
      {item("flaky", n("flaky"), "dot-flaky", n("flaky") > 0)}
    </span>
  );
}

type RunLike = { kind: "learn" | "check"; status: RunStatus; bugs: number; failed?: number };

export function outcome(run: RunLike): string {
  if (run.status === "queued") return "Waiting to start";
  if (run.status === "running") return run.kind === "learn" ? "Learning the site" : "Checking for bugs";
  if (run.status === "error") return "Stopped with an error";
  if (run.kind === "learn") return "Learned the site";
  return run.bugs === 0 ? "No bugs found" : `${run.bugs} likely bug${run.bugs > 1 ? "s" : ""}`;
}

export function stateDot(run: RunLike): string {
  if (run.status === "queued") return "dot-idle";
  if (run.status === "running") return "dot-live";
  if (run.status === "error") return "dot-fail";
  if (run.kind === "learn") return "dot-pass";
  return run.bugs === 0 ? "dot-pass" : "dot-fail";
}

export const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

// The tick-strip motif, in miniature, as the brand mark
export function Mark({ size = 7 }: { size?: number }) {
  const bars = [["h-2", "bg-pass"], ["h-3.5", "bg-pass"], ["h-5", "bg-fail"], ["h-2.5", "bg-flaky"], ["h-4", "bg-pass"], ["h-2", "bg-pass"]] as const;
  return (
    <span aria-hidden className="flex items-end gap-[2px] rounded-[5px] border border-edge2 bg-panel px-1.5 py-1" style={{ height: size * 4 }}>
      {bars.map(([h, c], i) => <span key={i} className={`w-[2.5px] rounded-[1px] ${h} ${c}`} />)}
    </span>
  );
}

// Big decorative strip for the dark hero — mostly passing (green), a few fail/flaky, bars rise in.
const HERO = "11121111113111211111121111311111211111211131111121".split("").map(Number);
export function HeroStrip() {
  return (
    <div aria-hidden className="pointer-events-none flex h-full items-end gap-[3px]">
      {HERO.map((v, i) => (
        <span key={i}
          className={`flex-1 origin-bottom rounded-[2px] ${v === 1 ? "bg-pass/55" : v === 2 ? "bg-flaky/90" : "bg-fail/90"}`}
          style={{ height: `${v === 1 ? 24 + ((i * 29) % 46) : v === 2 ? 62 : 90}%`, animation: `rise .5s ease-out ${i * 16}ms both` }} />
      ))}
    </div>
  );
}

// Slim top bar on every page except home. `back` is an optional { href, label }.
export function TopBar({ back }: { back?: { href: string; label: string } }) {
  return (
    <div className="flex items-center justify-between">
      <a href="#/" className="flex items-center gap-2.5">
        <Mark />
        <span className="text-lg font-bold tracking-tight">Replay</span>
      </a>
      {back && <a href={back.href} className="inline-flex items-center gap-1 text-sm link">‹ {back.label}</a>}
    </div>
  );
}

export function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="flex gap-2.5 rounded-[10px] border border-fail/30 bg-fail/[0.06] px-3.5 py-2.5 text-sm text-fail">
      <span aria-hidden className="mt-0.5 font-bold">!</span>
      <span className="min-w-0">{children}</span>
    </p>
  );
}
