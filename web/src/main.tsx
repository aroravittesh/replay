import { AnimatePresence, motion } from "framer-motion";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { Home } from "./Home";
import { Landing } from "./Landing";
import { NewProject } from "./NewProject";
import { ProjectPage } from "./ProjectPage";
import { RunPage } from "./RunPage";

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

function App() {
  const path = usePath();
  const [, page, rawId] = path.split("/");
  const id = Number(rawId);

  let content;
  if (path === "/") content = <Landing />; // full-bleed
  else if (page === "projects" && id) content = <main className="mx-auto w-full max-w-3xl px-6 py-10 md:py-14"><ProjectPage key={id} id={id} /></main>;
  else if (page === "runs" && id) content = <main className="mx-auto w-full max-w-3xl px-6 py-10 md:py-14"><RunPage key={id} id={id} /></main>;
  else if (page === "new") content = <main className="mx-auto w-full max-w-3xl px-6 py-10 md:py-14"><NewProject onCreated={(n) => { location.hash = `/projects/${n}`; }} /></main>;
  else content = <main className="mx-auto w-full max-w-3xl px-6 py-10 md:py-14"><Home /></main>;

  return (
    <AnimatePresence mode="wait">
      <motion.div key={path}
        initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
        transition={{ duration: 0.22, ease: [0.22, 0.61, 0.36, 1] }}>
        {content}
      </motion.div>
    </AnimatePresence>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
