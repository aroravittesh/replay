import Lenis from "lenis";
import { useEffect, useRef, useState } from "react";
import { HeroAmbient, Mark, Reveal } from "./parts";

// Replay is a desktop app — the website links straight to the installer. Fixed file names
// (set in electron-builder.yml) keep these /latest/download/ links working across versions.
const DL_MAC = "https://github.com/aroravittesh/replay/releases/latest/download/Replay-mac.dmg";
const DL_WIN = "https://github.com/aroravittesh/replay/releases/latest/download/Replay-win.exe";
const RELEASES = "https://github.com/aroravittesh/replay/releases/latest";

// Smooth scrolling + soft fades at the top and bottom edges.
function useSmoothScroll() {
  const lenis = useRef<Lenis | null>(null);
  const [y, setY] = useState(0);
  const [limit, setLimit] = useState(1);
  useEffect(() => {
    const l = new Lenis({ duration: 1.1, smoothWheel: true });
    lenis.current = l;
    l.on("scroll", ({ scroll, limit }: { scroll: number; limit: number }) => { setY(scroll); setLimit(limit || 1); });
    let id = requestAnimationFrame(function raf(t) { l.raf(t); id = requestAnimationFrame(raf); });
    return () => { cancelAnimationFrame(id); l.destroy(); lenis.current = null; };
  }, []);
  return { lenis, topOpacity: Math.min(y / 90, 1), bottomOpacity: Math.min((limit - y) / 90, 1) };
}

function Step({ n, title, body }: { n: string; title: string; body: string }) {
  return (
    <div className="relative pl-14">
      <span className="absolute left-0 top-0 flex size-10 items-center justify-center rounded-full border border-edge2 bg-panel font-mono text-sm font-semibold">{n}</span>
      <h3 className="text-lg font-bold tracking-tight">{title}</h3>
      <p className="mt-1.5 text-soft">{body}</p>
    </div>
  );
}

function Feature({ title, body }: { title: string; body: string }) {
  return (
    <div className="panel p-5">
      <h3 className="font-bold tracking-tight">{title}</h3>
      <p className="mt-1.5 text-sm leading-relaxed text-soft">{body}</p>
    </div>
  );
}

function Stat({ big, label }: { big: string; label: string }) {
  return (
    <div className="text-center">
      <p className="text-4xl font-bold tracking-tight tabular-nums md:text-5xl">{big}</p>
      <p className="mt-2 text-sm text-soft">{label}</p>
    </div>
  );
}

export function Landing() {
  const { lenis, topOpacity, bottomOpacity } = useSmoothScroll();
  // Detect OS so Download grabs the right installer directly.
  const isWindows = typeof navigator !== "undefined" && /win/i.test(navigator.userAgent) && !/mac/i.test(navigator.userAgent);
  const download = isWindows ? DL_WIN : DL_MAC;
  const downloadLabel = isWindows ? "Download for Windows" : "Download for Mac";
  const otherOs = isWindows ? { href: DL_MAC, label: "Mac" } : { href: DL_WIN, label: "Windows" };
  return (
    <div>
      {/* Soft fades at the top and bottom edges as you scroll */}
      <div aria-hidden className="pointer-events-none fixed inset-x-0 top-0 z-40 h-24" style={{ opacity: topOpacity, background: "linear-gradient(to bottom, var(--color-bg) 12%, transparent)" }} />
      <div aria-hidden className="pointer-events-none fixed inset-x-0 bottom-0 z-40 h-28" style={{ opacity: bottomOpacity, background: "linear-gradient(to top, var(--color-bg) 12%, transparent)" }} />

      {/* Nav */}
      <nav className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <a href="#/" className="flex items-center gap-2.5">
          <Mark size={10} />
          <span className="text-2xl font-bold tracking-tight">Replay</span>
        </a>
        <div className="flex items-center gap-5">
          <a href="https://github.com/aroravittesh/replay" target="_blank" rel="noreferrer" className="hidden text-sm font-medium text-soft hover:text-ink sm:block">GitHub</a>
          <a href={download} className="primary">Download</a>
        </div>
      </nav>

      {/* Hero */}
      <header className="mx-auto max-w-6xl px-6 pt-10 pb-6 md:pt-16">
        <div className="hero relative flex min-h-[26rem] flex-col justify-center px-7 py-16 md:min-h-[32rem] md:px-14 md:py-24">
          <HeroAmbient />
          <div className="relative z-10 max-w-2xl">
            <span className="chip-dark">deterministic QA, on autopilot</span>
            <h1 className="mt-6 text-5xl leading-[1.03] font-bold tracking-tight md:text-7xl">
              Ship knowing<br />nothing broke.
            </h1>
            <p className="mt-5 max-w-xl text-lg text-white/60">
              Replay explores your web app, writes the end-to-end tests for you, and tells you — deterministically — the moment a new build breaks one. No test scripts to write. No flaky AI guessing.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-4">
              <a href={download} className="rounded-[10px] bg-white px-6 py-3 text-base font-semibold text-ink transition hover:bg-white/90 active:translate-y-px">{downloadLabel}</a>
              <button type="button" onClick={() => lenis.current?.scrollTo("#how", { offset: -20 })}
                className="text-sm font-medium text-white/70 hover:text-white">See how it works</button>
              <span className="w-full text-sm text-white/50">
                Free · runs on your machine · <a href={otherOs.href} className="underline hover:text-white/80">get it for {otherOs.label}</a>
              </span>
            </div>
          </div>
        </div>
      </header>

      {/* Thesis */}
      <Reveal className="mx-auto max-w-6xl px-6 py-16 md:py-24">
        <p className="mx-auto max-w-3xl text-center text-2xl leading-snug font-semibold tracking-tight md:text-[2rem]">
          Most AI testing tools ask a model <span className="text-soft">“does this page look right?”</span> — so they pass today and fail tomorrow for no reason. Replay splits the job.
        </p>
        <div className="mx-auto mt-10 grid max-w-3xl gap-4 sm:grid-cols-2">
          <div className="panel p-6">
            <span className="chip">the AI, once</span>
            <h3 className="mt-3 text-lg font-bold tracking-tight">Decides what to test</h3>
            <p className="mt-1.5 text-soft">A model explores the app and figures out which flows, values and forms actually matter. It runs during setup — then steps aside.</p>
          </div>
          <div className="panel p-6">
            <span className="chip"><span className="dot dot-pass" />every run after</span>
            <h3 className="mt-3 text-lg font-bold tracking-tight">Decides pass or fail</h3>
            <p className="mt-1.5 text-soft">Plain, deterministic code checks exact text, numbers and navigation. No model in the loop — a green run means green for a reason you can read.</p>
          </div>
        </div>
      </Reveal>

      {/* How it works */}
      <section id="how" className="border-y border-edge bg-panel">
        <Reveal className="mx-auto max-w-6xl px-6 py-16 md:py-24">
          <h2 className="text-3xl font-bold tracking-tight md:text-4xl">From a URL to a test suite<br className="hidden sm:block" /> in four steps.</h2>
          <div className="mt-12 grid gap-10 sm:grid-cols-2">
            <Step n="01" title="Explore" body="Point Replay at your app. It crawls the pages, logs in if needed, and maps every form, button and live number — visiting each kind of page once, not a thousand times." />
            <Step n="02" title="Write tests" body="A model turns that map into concrete tests: open each page, submit each form with sensible values, assert the results, and learn the normal range of every live number." />
            <Step n="03" title="Baseline" body="Replay runs the tests against the known-good version and keeps the ones that pass. That surviving set — one committed file — becomes the contract." />
            <Step n="04" title="Check" body="Run the baseline against any new build or PR preview. Replay reports exactly what changed, with a step-by-step repro — fast, because it's just code." />
          </div>
        </Reveal>
      </section>

      {/* Features */}
      <Reveal className="mx-auto max-w-6xl px-6 py-16 md:py-24">
        <h2 className="text-3xl font-bold tracking-tight md:text-4xl">Built to be trusted.</h2>
        <p className="mt-3 max-w-xl text-soft">The things that make a regression tool worth keeping: no noise, no leaks, and a verdict you can act on.</p>
        <div className="mt-10 grid gap-4 md:grid-cols-3">
          <Feature title="Deterministic verdicts" body="The same build always gives the same result. Pass means pass for a reason printed in plain code — not a model's mood." />
          <Feature title="Writes its own tests" body="No Selenium scripts, no selectors to maintain. Replay discovers the flows and keeps the baseline in step as the app grows." />
          <Feature title="Catches real regressions" body="Wrong calculations, mis-wired navigation, saves that silently drop their input — caught, each with a readable reproduction." />
          <Feature title="Doesn't cry wolf" body="Restyle a button or reword a heading and the tests stay green. Assertions target roles, text and values, not brittle CSS paths." />
          <Feature title="Secrets never leak" body="Logins live in your .env as placeholders. They're never written into a test, a baseline, or Replay's database." />
          <Feature title="Comments on your PRs" body="Drop it into CI and every pull request gets a comment — green, or the exact flow that broke and how to reproduce it." />
        </div>
      </Reveal>

      {/* Proof */}
      <section className="border-y border-edge bg-panel">
        <Reveal className="mx-auto max-w-6xl px-6 py-16 md:py-20">
          <p className="text-center text-sm font-medium text-soft">Measured against a real Go + Angular + Postgres app</p>
          <div className="mt-10 grid gap-10 sm:grid-cols-3">
            <Stat big="3 / 3" label="planted regressions caught, each with a repro" />
            <Stat big="0" label="false alarms across cosmetic UI changes" />
            <Stat big="25 / 25" label="baseline stable across repeated runs" />
          </div>
        </Reveal>
      </section>

      {/* Final CTA */}
      <section className="mx-auto max-w-6xl px-6 py-16 md:py-24">
        <Reveal className="hero px-8 py-14 text-center md:py-20">
          <h2 className="mx-auto max-w-2xl text-4xl font-bold tracking-tight md:text-5xl">Point it at your app. See what breaks.</h2>
          <p className="mx-auto mt-4 max-w-md text-white/60">Add a site, let Replay learn it, and get a regression check you can trust — in minutes.</p>
          <a href={download} className="mt-8 inline-block rounded-[10px] bg-white px-7 py-3 text-base font-semibold text-ink transition hover:bg-white/90 active:translate-y-px">{downloadLabel}</a>
        </Reveal>
      </section>

      <footer className="border-t border-edge">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-6 py-8 text-sm text-soft sm:flex-row">
          <span className="flex items-center gap-2"><Mark size={6} /> Replay — deterministic QA</span>
          <a href="https://github.com/aroravittesh/replay" target="_blank" rel="noreferrer" className="link">github.com/aroravittesh/replay</a>
        </div>
      </footer>
    </div>
  );
}
