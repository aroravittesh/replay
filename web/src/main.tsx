import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { Home } from "./Home";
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
  if (page === "projects" && id) content = <ProjectPage key={id} id={id} />;
  else if (page === "runs" && id) content = <RunPage key={id} id={id} />;
  else if (page === "new") content = <NewProject onCreated={(n) => { location.hash = `/projects/${n}`; }} />;
  else content = <Home />;

  return <main className="mx-auto w-full max-w-3xl px-6 py-10 md:py-16">{content}</main>;
}

createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
