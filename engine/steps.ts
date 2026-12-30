// Shared by the whole engine: the test format and how to run it
import type { Browser, BrowserContext, Locator, Page } from "playwright";
import { exec } from "node:child_process";
import { z } from "zod";

export const Target = z.union([
  z.object({ role: z.enum(["link", "button"]), name: z.string() }),
  z.object({ label: z.string() }),
  z.object({ placeholder: z.string() }),
  z.object({ css: z.string() }),
]);

export const Step = z.union([
  z.object({ action: z.literal("goto"), path: z.string() }),
  z.object({ action: z.literal("fill"), target: Target, value: z.string() }),
  z.object({ action: z.literal("click"), target: Target }),
  z.object({ action: z.literal("expectText"), text: z.string() }),
  z.object({ action: z.literal("expectUrl"), contains: z.string() }),
]);

export const Test = z.object({ name: z.string(), steps: z.array(Step).min(1) });

export type Target = z.infer<typeof Target>;
export type Step = z.infer<typeof Step>;
export type Test = z.infer<typeof Test>;
export type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;

export const TIMEOUT = 5000;

// Things neither the explorer nor the AI may click
export const RISKY =
  /\b(delete|remove|pay|purchase|buy|finish|place order|submit order|confirm|reset|deactivate|unsubscribe|log ?out|sign ?out)\b/i;

// Database ids like 01HHJC7RERZ0M3VDGS6X9HM33A differ between two copies of the same site,
// so tests must not depend on them
const GENERATED_ID =
  /\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?=[0-9a-z]*\d)[0-9a-hjkmnp-tv-z]{26}|(?=[0-9a-f]*\d)[0-9a-f]{16,})\b/i;

export const hasGeneratedId = (s: string) => GENERATED_ID.test(s);

// "/product/01HHJC7R..." -> "/product/"
export function stablePart(path: string): string {
  const match = GENERATED_ID.exec(path);
  return match ? path.slice(0, match.index) : path;
}

// Risky words can be allowed one by one in the site file, for example "allow": ["Finish"]
export const isRisky = (name: string, allow: string[] = []) =>
  RISKY.test(name) && !allow.some((a) => a.toLowerCase() === name.trim().toLowerCase());

export function find(page: Page, t: Target): Locator {
  if ("role" in t) return page.getByRole(t.role, { name: t.name, exact: true });
  if ("label" in t) return page.getByLabel(t.label, { exact: true });
  if ("placeholder" in t) return page.getByPlaceholder(t.placeholder, { exact: true });
  return page.locator(t.css);
}

// Apps often change the address a moment before they draw the new page, so the old page's
// buttons can still be there. Wait until the target matches exactly one thing
async function findOne(page: Page, t: Target): Promise<Locator> {
  const target = find(page, t);
  for (const end = Date.now() + TIMEOUT; Date.now() < end; await page.waitForTimeout(50)) {
    if ((await target.count()) === 1) break;
  }
  return target;
}

const nameOf = (t: Target) => ("role" in t ? `${t.role} ${t.name}` : Object.values(t)[0]);

// Human-readable steps, so a failure doubles as reproduction steps
export function describe(step: Step): string {
  switch (step.action) {
    case "goto": return `Go to ${step.path}`;
    case "fill": return `Fill ${nameOf(step.target)} with "${step.value}"`;
    case "click": return `Click ${nameOf(step.target)}`;
    case "expectText": return `Expect to see "${step.text}"`;
    case "expectUrl": return `Expect URL to contain "${step.contains}"`;
  }
}

// "$SHOP_PASSWORD" is read from .env, so secrets never end up in a test file
export type Vars = Record<string, string | undefined>;

// Replay's own secrets. A test must never be able to type these into a website
const PRIVATE = /^(OPENAI_|DATABASE_|REPLAY_|PG)/;

function resolve(value: string, vars: Vars): string {
  if (!/^\$[A-Z][A-Z0-9_]*$/.test(value)) return value;
  if (PRIVATE.test(value.slice(1))) throw new Error(`${value.slice(1)} is private to Replay and can't be used in a test`);
  const secret = vars[value.slice(1)];
  if (!secret) throw new Error(`${value.slice(1)} is missing. Add it to .env and run with --env-file=.env`);
  return secret;
}

export async function runStep(page: Page, step: Step, baseUrl: string, vars: Vars = process.env): Promise<void> {
  switch (step.action) {
    case "goto": {
      const url = new URL(step.path, baseUrl);
      if (url.origin !== new URL(baseUrl).origin) throw new Error(`Blocked: ${url.href} is another site`);
      await page.goto(url.href, { timeout: 15000, waitUntil: "domcontentloaded" });
      return;
    }
    case "fill": {
      const box = await findOne(page, step.target);
      const value = resolve(step.value, vars);
      await box.fill(value);
      await page.waitForTimeout(50);
      const kept = await box.inputValue();
      if (kept !== value) {
        const secret = value !== step.value;
        throw new Error(secret ? "The field did not keep the text" : `Typed "${value}" but the field contains "${kept}"`);
      }
      return;
    }
    case "click":
      await (await findOne(page, step.target)).click();
      return;
    case "expectText":
      await page.getByText(step.text).filter({ visible: true }).first().waitFor({ state: "visible" });
      return;
    case "expectUrl":
      await page.waitForURL((u) => u.href.includes(step.contains), { timeout: TIMEOUT, waitUntil: "commit" });
      return;
  }
}

// A clean browser session that cannot leave the site under test
export async function newSession(browser: Browser, baseUrl: string, state?: StorageState): Promise<Page> {
  const origin = new URL(baseUrl).origin;
  const context = await browser.newContext({ storageState: state });
  const page = await context.newPage();
  page.setDefaultTimeout(TIMEOUT);

  await context.route("**/*", async (route) => {
    const request = route.request();
    let leaving = false;
    if (request.isNavigationRequest() && new URL(request.url()).origin !== origin) {
      try {
        leaving = request.frame().parentFrame() === null;   // embedded frames may load other sites
      } catch {
        leaving = true;   // a new tab that is only just opening has no frame yet
      }
    }
    // The session can close while a request is in flight, which is fine
    await (leaving ? route.abort() : route.fallback()).catch(() => {});
  });
  return page;
}

// An app that saves data fills up with leftovers from earlier tests, which then confuse later ones.
// A site can name a command that puts its test database back to a known state. Only the NAME is
// stored ("$REPLAY_RESET_SHOP"): the command lives in .env, so nothing else can choose what runs
export const ResetName = z.string().regex(/^\$REPLAY_RESET_[A-Z0-9_]+$/, "Must look like $REPLAY_RESET_MYAPP");

export function resetter(name?: string | null): () => Promise<void> {
  if (!name) return async () => {};
  const key = ResetName.parse(name).slice(1);
  const command = process.env[key];
  if (!command) throw new Error(`${key} is missing. Add it to .env and run with --env-file=.env`);
  return () => new Promise((done, fail) => {
    exec(command, { timeout: 30_000 }, (err, _out, stderr) => {
      if (err) fail(new Error(`The reset command failed: ${(stderr || err.message).trim().split("\n")[0]}`));
      else done();
    });
  });
}

// Run the login steps once and keep the cookies, so later sessions start signed in
export async function login(browser: Browser, baseUrl: string, steps: Step[], vars: Vars = process.env) {
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(TIMEOUT);
  try {
    for (const step of steps) {
      await runStep(page, step, baseUrl, vars).catch((err) => {
        throw new Error(`Login failed at "${describe(step)}": ${String(err.message ?? err).split("\n")[0]}`);
      });
    }
    return { state: await context.storageState(), landedOn: page.url() };
  } finally {
    await context.close();
  }
}
