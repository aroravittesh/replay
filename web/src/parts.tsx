import { motion } from "framer-motion";
import type { ReactNode } from "react";
import { isDesktop, type RunStatus, type Status } from "./api";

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

// Brand mark: ink tile with two green chevrons — rewind / replay.
export function Mark({ size = 9 }: { size?: number }) {
  const dim = size * 4;
  const w = dim * 0.58;
  return (
    <span aria-hidden className="inline-flex shrink-0 items-center justify-center rounded-[28%] bg-ink" style={{ width: dim, height: dim }}>
      <svg width={w} height={(w * 22) / 28} viewBox="0 0 28 22" fill="none" stroke="#10a05a" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="M12 5 L6 11 L12 17" />
        <path d="M21 5 L15 11 L21 17" />
      </svg>
    </span>
  );
}

// Fade-and-rise when scrolled into view — used across the landing sections.
export function Reveal({ children, className, delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  return (
    <motion.div className={className} initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-80px" }} transition={{ duration: 0.5, delay, ease: [0.22, 0.61, 0.36, 1] }}>
      {children}
    </motion.div>
  );
}

// Ambient hero backdrop — soft blurred glows drifting behind the headline. Purely atmospheric.
const GRAIN = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E";
export function HeroAmbient() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden rounded-[22px]">
      <div className="absolute right-[-10%] top-[8%] size-[34rem] rounded-full"
        style={{ background: "radial-gradient(circle, rgba(62,207,142,.55), rgba(62,207,142,0) 66%)", filter: "blur(28px)", animation: "float 15s ease-in-out infinite" }} />
      <div className="absolute right-[14%] top-[-12%] size-[22rem] rounded-full"
        style={{ background: "radial-gradient(circle, rgba(240,180,41,.30), transparent 64%)", filter: "blur(44px)", animation: "float2 19s ease-in-out infinite" }} />
      <div className="absolute bottom-[-18%] right-[22%] size-[26rem] rounded-full"
        style={{ background: "radial-gradient(circle, rgba(255,255,255,.14), transparent 66%)", filter: "blur(52px)", animation: "float 22s ease-in-out infinite" }} />
      <div className="absolute inset-0 opacity-[0.05] mix-blend-overlay" style={{ backgroundImage: `url("${GRAIN}")` }} />
    </div>
  );
}

async function logout() {
  try { await fetch("/api/logout", { method: "POST" }); } finally { location.hash = "/"; location.reload(); }
}

// Slim top bar on every app page. `back` is an optional { href, label }.
export function TopBar({ back }: { back?: { href: string; label: string } }) {
  return (
    <div className="flex items-center justify-between">
      <a href={isDesktop() ? "#/app" : "#/"} className="flex items-center gap-2.5">
        <Mark />
        <span className="text-lg font-bold tracking-tight">Replay</span>
      </a>
      <div className="flex items-center gap-5">
        {back && <a href={back.href} className="inline-flex items-center gap-1 text-sm link">‹ {back.label}</a>}
        {isDesktop() && <a href="#/settings" className="text-sm font-medium text-soft hover:text-ink">Settings</a>}
        <button type="button" onClick={logout} className="text-sm font-medium text-soft hover:text-ink">Log out</button>
      </div>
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
