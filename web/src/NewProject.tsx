import { useState, type FormEvent } from "react";
import { api, type Step } from "./api";
import { Problem } from "./parts";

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

  return (
    <form onSubmit={submit} className="max-w-xl space-y-6 font-medium">
      <h1 className="text-3xl font-bold">Add a site</h1>
      <label className="block">Address
        <input name="url" type="url" required placeholder="https://" className="field" />
      </label>
      <label className="block">Name (optional)
        <input name="name" maxLength={100} className="field" />
      </label>

      <label className="flex gap-3">
        <input type="checkbox" checked={clicks} onChange={(e) => setClicks(e.target.checked)} className="mt-1 size-4 shrink-0" />
        <span>Let Replay click buttons and send forms
          <span className="block font-normal text-soft">
            It finds far more bugs this way, but it creates real data. Only use it on a test site, or your own app with a test database.
          </span>
        </span>
      </label>
      {clicks && (
        <label className="block">Risky buttons it may also click (optional)
          <input name="allow" placeholder="Finish, Remove" className="field" />
          <span className="font-normal text-soft">Replay avoids words like delete, pay and finish unless you list the button here.</span>
        </label>
      )}
      {clicks && (
        <label className="block">Reset command is saved as (optional)
          <input name="reset" pattern="REPLAY_RESET_[A-Z0-9_]+" placeholder="REPLAY_RESET_MYAPP" className="field" />
          <span className="font-normal text-soft">
            If the app saves data, put a command in your .env file that restores its test database, and give its name here. Replay runs it before every test.
          </span>
        </label>
      )}

      <label className="flex gap-3">
        <input type="checkbox" checked={hasLogin} onChange={(e) => setHasLogin(e.target.checked)} className="mt-1 size-4 shrink-0" />
        <span>The site needs a login</span>
      </label>
      {hasLogin && (
        <fieldset className="grid gap-4 border-l-4 border-line pl-5 sm:grid-cols-2">
          <legend className="sr-only">Login details</legend>
          <label>Login page<input name="loginPath" required defaultValue="/login" className="field" /></label>
          <label>Page after login<input name="afterLogin" required placeholder="/home" className="field" /></label>
          <label className="sm:col-span-2">The boxes are named by
            <select name="boxKind" className="field">
              <option value="label">a label next to the box</option>
              <option value="placeholder">grey text inside the box</option>
              <option value="name">the name attribute in the HTML</option>
            </select>
          </label>
          <label>Username box<input name="userBox" required defaultValue="Email" className="field" /></label>
          <label>Password box<input name="passBox" required defaultValue="Password" className="field" /></label>
          <label className="sm:col-span-2">Login button<input name="loginButton" required defaultValue="Log in" className="field" /></label>
          <p className="font-normal text-soft sm:col-span-2">
            Don't enter the real username or password here. Put them in your .env file, then give their names:
          </p>
          <label>Username is saved as<input name="userVar" required pattern="[A-Z][A-Z0-9_]*" defaultValue="TEST_USERNAME" className="field" /></label>
          <label>Password is saved as<input name="passVar" required pattern="[A-Z][A-Z0-9_]*" defaultValue="TEST_PASSWORD" className="field" /></label>
        </fieldset>
      )}

      {error && <Problem>{error}</Problem>}
      <button className="primary" disabled={busy}>Add site</button>
    </form>
  );
}
