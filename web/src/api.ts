import { useCallback, useEffect, useState } from "react";

export type Status = "passed" | "failed" | "flaky";
export type RunStatus = "queued" | "running" | "done" | "error";
export type Target = { role?: string; name?: string; label?: string; placeholder?: string; css?: string };
export type Step = { action: string; path?: string; target?: Target; value?: string; text?: string; contains?: string };

export type ProjectSummary = {
  id: number; name: string; url: string; tests: number;
  last_run: { id: number; kind: "learn" | "check"; status: RunStatus; bugs: number } | null;
};

export type RunSummary = {
  id: number; kind: "learn" | "check"; status: RunStatus; target_url: string; vars: Record<string, string>;
  error: string | null; created_at: string; bugs: number; results: { name: string; status: Status }[];
};

export type Project = {
  id: number; name: string; url: string; clicks: boolean; allow: string[]; login: Step[] | null;
  tests: { id: number; name: string; source: "ai" | "observed" }[];
  runs: RunSummary[]; verdicts: { real: number; false_alarm: number };
};

export type Result = {
  id: number; name: string; status: Status;
  detail: { steps: string[]; failedStep: number | null; error: string | null; url: string; screenshot: string | null; durationMs: number };
};

export type Bug = {
  id: number; title: string; severity: "high" | "medium" | "low"; verdict: "real" | "false_alarm" | null;
  detail: { failures: number[]; whatHappens: string; evidence: string; likelyCause: string };
};

export type Run = Omit<RunSummary, "results" | "bugs"> & { project_id: number; log: string[]; results: Result[]; bugs: Bug[]; suspects: { problem: string; url: string }[] };

// The desktop shell exposes this (via Electron preload) to start provider sign-in in the system
// browser. Absent in the web build.
declare global {
  interface Window {
    replay?: { isApp?: boolean; oauth?: (provider: "google" | "github") => void };
  }
}

// Whether we're running inside the desktop app (login-first, Settings screen, system-browser OAuth).
// Set once by loadMe() at startup; read synchronously afterwards.
let _desktop = false;
export const isDesktop = () => _desktop;

export async function loadMe(): Promise<{ authed: boolean; desktop: boolean; email?: string }> {
  try {
    const r = await fetch("/api/me");
    if (!r.ok) { _desktop = false; return { authed: false, desktop: false }; }
    const d = await r.json();
    _desktop = !!d.desktop;
    return { authed: true, desktop: _desktop, email: d.email };
  } catch {
    _desktop = false;
    return { authed: false, desktop: false };
  }
}

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body ? { "content-type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  }).catch(() => { throw new Error("Can't reach Replay. Check that it's still running in your terminal."); });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error([data?.error ?? `Request failed (${res.status})`, ...(data?.details ?? [])].join(". "));
  return data as T;
}

export const isActive = (s?: RunStatus) => s === "queued" || s === "running";

// Load something, and keep reloading it while it's still changing
export function useLive<T>(path: string, changing: (data: T) => boolean) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<string>();
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => { setData(undefined); setError(undefined); }, [path]);
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      let again = true;
      try {
        const next = await api<T>(path);
        if (stopped) return;
        setData(next);
        setError(undefined);
        again = changing(next);
      } catch (err) {
        if (stopped) return;
        setError((err as Error).message);
      }
      if (again) timer = setTimeout(load, 1500);
    };
    load();
    return () => { stopped = true; clearTimeout(timer); };
  }, [path, tick]);

  return { data, error, reload };
}
