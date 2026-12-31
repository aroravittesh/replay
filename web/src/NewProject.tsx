import { useState, type FormEvent } from "react";
import { api, type Step } from "./api";
import { Problem, TopBar } from "./parts";

export function NewProject({ onCreated }: { onCreated: (id: number) => void }) {
  const [clicks, setClicks] = useState(false);
  const [hasLogin, setHasLogin] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const get = (name: string) => String(form.get(name) ?? "").trim();
    const box = (text: string) =>
      get("boxKind") === "label" ? { label: text }
        : get("boxKind") === "placeholder" ? { placeholder: text }
          : { css: `input[name=${JSON.stringify(text)}]` };
    const login: Step[] | undefined = hasLogin ? [
      { action: "goto", path: get("loginPath") },
      { action: "fill", target: box(get("userBox")), value: `$${get("userVar")}` },
      { action: "fill", target: box(get("passBox")), value: `$${get("passVar")}` },
      { action: "click", target: { role: "button", name: get("loginButton") } },
      { action: "expectUrl", contains: get("afterLogin") },
    ] : undefined;

    setBusy(true);
    setError(undefined);
    try {
      const project = await api<{ id: number }>("/projects", "POST", {
        url: get("url"),
        name: get("name") || undefined,
        clicks,
        allow: get("allow").split(",").map((s) => s.trim()).filter(Boolean),
        login,
        reset: get("reset") ? `$${get("reset")}` : undefined,
      });
      onCreated(project.id);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const toggle = (checked: boolean, set: (v: boolean) => void, title: string, sub: string) => (
    <label className={`flex gap-3 rounded-[12px] border p-4 transition-colors ${checked ? "border-act/50 bg-raised" : "border-edge bg-raised/40 hover:border-edge2"}`}>
      <input type="checkbox" checked={checked} onChange={(e) => set(e.target.checked)} className="mt-0.5 size-4 shrink-0 accent-act" />
      <span>{title}<span className="mt-0.5 block text-sm font-normal text-soft">{sub}</span></span>
    </label>
  );

  return (
    <div>
      <TopBar back={{ href: "#/app", label: "All sites" }} />
      <form onSubmit={submit} className="mt-8 space-y-6 font-medium">
      <header>
        <h1 className="text-[2rem] leading-tight font-bold tracking-tight">Add a site</h1>
        <p className="mt-1 font-normal text-soft">Point Replay at an app you own or have permission to test.</p>
      </header>

      <div className="panel space-y-5 p-6">
        <label className="block text-sm">Address
          <input name="url" type="url" required placeholder="https://" className="field" />
        </label>
        <label className="block text-sm">Name <span className="text-faint">(optional)</span>
          <input name="name" maxLength={100} className="field" />
        </label>
      </div>

      {toggle(clicks, setClicks, "Let Replay click buttons and send forms",
        "It finds far more bugs this way, but it creates real data. Only use it on a test site, or your own app with a test database.")}

      {clicks && (
        <div className="panel space-y-5 border-l-2 border-l-act/60 p-6">
          <label className="block text-sm">Risky buttons it may also click <span className="text-faint">(optional)</span>
            <input name="allow" placeholder="Finish, Remove" className="field" />
            <span className="mt-1.5 block font-normal text-soft">Replay avoids words like delete, pay and finish unless you list the button here.</span>
          </label>
          <label className="block text-sm">Reset command is saved as <span className="text-faint">(optional)</span>
            <input name="reset" pattern="REPLAY_RESET_[A-Z0-9_]+" placeholder="REPLAY_RESET_MYAPP" className="field font-mono" />
            <span className="mt-1.5 block font-normal text-soft">
              If the app saves data, put a command in your .env file that restores its test database, and give its name here. Replay runs it before every test.
            </span>
          </label>
        </div>
      )}

      {toggle(hasLogin, setHasLogin, "The site needs a login", "Replay signs in before exploring, using credentials from your .env file.")}

      {hasLogin && (
        <fieldset className="panel grid gap-4 border-l-2 border-l-act/60 p-6 sm:grid-cols-2">
          <legend className="sr-only">Login details</legend>
          <label className="text-sm">Login page<input name="loginPath" required defaultValue="/login" className="field font-mono" /></label>
          <label className="text-sm">Page after login<input name="afterLogin" required placeholder="/home" className="field font-mono" /></label>
          <label className="text-sm sm:col-span-2">The boxes are named by
            <select name="boxKind" className="field">
              <option value="label">a label next to the box</option>
              <option value="placeholder">grey text inside the box</option>
              <option value="name">the name attribute in the HTML</option>
            </select>
          </label>
          <label className="text-sm">Username box<input name="userBox" required defaultValue="Email" className="field" /></label>
          <label className="text-sm">Password box<input name="passBox" required defaultValue="Password" className="field" /></label>
          <label className="text-sm sm:col-span-2">Login button<input name="loginButton" required defaultValue="Log in" className="field" /></label>
          <p className="rounded-[10px] border border-edge bg-raised/50 p-3 text-sm font-normal text-soft sm:col-span-2">
            Don't enter the real username or password here. Put them in your .env file, then give their names:
          </p>
          <label className="text-sm">Username is saved as<input name="userVar" required pattern="[A-Z][A-Z0-9_]*" defaultValue="TEST_USERNAME" className="field font-mono" /></label>
          <label className="text-sm">Password is saved as<input name="passVar" required pattern="[A-Z][A-Z0-9_]*" defaultValue="TEST_PASSWORD" className="field font-mono" /></label>
        </fieldset>
      )}

      {error && <Problem>{error}</Problem>}
      <button className="primary" disabled={busy}>{busy ? "Adding…" : "Add site"}</button>
      </form>
    </div>
  );
}
