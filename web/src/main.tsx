import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { isActive, useLive, type ProjectSummary } from "./api";
import { NewProject } from "./NewProject";
import { outcome, Problem } from "./parts";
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
  const { data: projects, error, reload } = useLive<ProjectSummary[]>("/projects", (d) => d.some((p) => isActive(p.last_run?.status)));
  useEffect(reload, [path, reload]);

  const [, page, rawId] = path.split("/");
  const id = Number(rawId);
  const first = projects?.[0]?.id;

  let content;
  if (page === "projects" && id) content = <ProjectPage key={id} id={id} />;
  else if (page === "runs" && id) content = <RunPage key={id} id={id} />;
  else if (page === "new" || projects?.length === 0) content = <NewProject onCreated={(n) => { location.hash = `/projects/${n}`; }} />;
  else if (first) content = <ProjectPage key={first} id={first} />;
  else content = error && <Problem>{error}</Problem>;

  return (
    <div className="mx-auto grid min-h-screen max-w-7xl md:grid-cols-[17rem_1fr]">
      <nav aria-label="Sites" className="border-line px-6 py-8 max-md:border-b md:border-r">
        <a href="#/" className="text-xl font-bold">Replay</a>
        <ul className="mt-6 space-y-1">
          {projects?.map((p) => (
            <li key={p.id}>
              <a href={`#/projects/${p.id}`} aria-current={page === "projects" && id === p.id ? "page" : undefined}
                className="-mx-3 block rounded px-3 py-2 hover:bg-wash aria-[current]:bg-wash">
                <span className="block font-semibold break-words">{p.name}</span>
                <span className="text-sm text-soft">{p.last_run ? outcome(p.last_run) : "Not learned yet"}</span>
              </a>
            </li>
          ))}
        </ul>
        <a href="#/new" className="mt-4 inline-block font-semibold text-act underline underline-offset-2">Add a site</a>
      </nav>
      <main className="min-w-0 px-6 py-8 md:px-12">{content}</main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
