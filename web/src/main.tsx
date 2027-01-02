import { AnimatePresence, motion } from "framer-motion";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { isDesktop, loadMe } from "./api";
import { Auth } from "./Auth";
import { Home } from "./Home";
import { Landing } from "./Landing";
import { NewProject } from "./NewProject";
import { ProjectPage } from "./ProjectPage";
import { RunPage } from "./RunPage";
import { Settings } from "./Settings";

function usePath() {
  const read = () => location.hash.slice(1) || "/";
  const [path, setPath] = useState(read);
  useEffect(() => {
    const update = () => { setPath(read()); scrollTo(0, 0); };
    addEventListener("hashchange", update);
    return () => removeEventListener("hashchange", update);
  }, []);
  return path;
}

const Shell = ({ children }: { children: React.ReactNode }) =>
  <main className="mx-auto w-full max-w-3xl px-6 py-10 md:py-14">{children}</main>;

function App() {
  const path = usePath();
  const [, page, rawId] = path.split("/");
  const id = Number(rawId);

  // Am I signed in? Checked once; the login screen flips this on success. loadMe also records
  // whether we're in the desktop app (where there's no login and a Settings screen is shown).
  const [authed, setAuthed] = useState<boolean | null>(null);
  useEffect(() => { loadMe().then((m) => setAuthed(m.authed)).catch(() => setAuthed(false)); }, []);

  let content;
  let key = path;
  // The website is download-only: outside the desktop app, only ever show the landing (no app, no
  // login). The real app — with sign-in and projects — lives in the downloaded desktop build.
  if (!isDesktop()) { content = <Landing />; key = "landing"; }
  else if (authed === null) { content = <Shell><div className="h-40" /></Shell>; key = "loading"; }
  else if (!authed) { content = <Shell><Auth onDone={() => setAuthed(true)} /></Shell>; key = "auth"; }
  else if (page === "settings") content = <Shell><Settings /></Shell>;
  else if (page === "projects" && id) content = <Shell><ProjectPage key={id} id={id} /></Shell>;
  else if (page === "runs" && id) content = <Shell><RunPage key={id} id={id} /></Shell>;
  else if (page === "new") content = <Shell><NewProject onCreated={(n) => { location.hash = `/projects/${n}`; }} /></Shell>;
  else content = <Shell><Home /></Shell>;

  return (
    <AnimatePresence mode="wait">
      <motion.div key={key}
        initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
        transition={{ duration: 0.22, ease: [0.22, 0.61, 0.36, 1] }}>
        {content}
      </motion.div>
    </AnimatePresence>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);

// Install as an app (PWA). Only over HTTPS (deployed) — skipped on local http so dev stays simple.
if ("serviceWorker" in navigator && location.protocol === "https:") {
  addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
