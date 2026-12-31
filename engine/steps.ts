// Shared by the whole engine: the test format and how to run it
import type { Browser, BrowserContext, Locator, Page } from "playwright";
import { exec } from "node:child_process";
import { z } from "zod";

export const Target = z.union([
  z.object({ role: z.enum(["link", "button"]), name: z.string() }),
  z.object({ label: z.string() }),
  z.object({ placeholder: z.string() }),
  z.object({ css: z.string() }),
  z.object({ nth: z.number().int().nonnegative() }),   // the nth fillable text field, when it has no name/label/placeholder
]);

const basicSteps = [
  z.object({ action: z.literal("goto"), path: z.string() }),
  z.object({ action: z.literal("fill"), target: Target, value: z.string() }),
  z.object({ action: z.literal("click"), target: Target }),
  z.object({ action: z.literal("expectText"), text: z.string() }),
  z.object({ action: z.literal("expectUrl"), contains: z.string() }),
  z.object({ action: z.literal("reload") }),
  z.object({ action: z.literal("select"), target: Target, value: z.string() }),
] as const;

// The steps the AI may write
export const AiStep = z.union(basicSteps);
export const AiTest = z.object({ name: z.string(), steps: z.array(AiStep).min(1) });
export type AiTest = z.infer<typeof AiTest>;

export const Step = z.union([
  ...basicSteps,
  // A live number: the exact value is unknown, but it must stay in its normal range
  z.object({ action: z.literal("expectNumber"), label: z.string(), nth: z.number(), min: z.number(), max: z.number() }),
]);

export const Test = z.object({ name: z.string(), steps: z.array(Step).min(1) });

export type Target = z.infer<typeof Target>;
export type Step = z.infer<typeof Step>;
export type Test = z.infer<typeof Test>;
export type StorageState = Awaited<ReturnType<BrowserContext["storageState"]>>;

export const TIMEOUT = 5000;

// Text fields a test can fill: no buttons, checkboxes, radios, hidden, disabled or read-only ones
export const FILLABLE = "input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=radio]):enabled:read-write, textarea:enabled:read-write";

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
  if ("nth" in t) return page.locator(FILLABLE).filter({ visible: true }).nth(t.nth);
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

const nameOf = (t: Target) => ("role" in t ? `${t.role} ${t.name}` : "nth" in t ? `field #${t.nth + 1}` : String(Object.values(t)[0]));

// Human-readable steps, so a failure doubles as reproduction steps
export function describe(step: Step): string {
  switch (step.action) {
    case "goto": return `Go to ${step.path}`;
    case "fill": return `Fill ${nameOf(step.target)} with "${step.value}"`;
    case "click": return `Click ${nameOf(step.target)}`;
    case "expectText": return `Expect to see "${step.text}"`;
    case "expectNumber": return `Expect "${step.label}" to be between ${step.min} and ${step.max}`;
    case "expectUrl": return `Expect URL to contain "${step.contains}"`;
    case "reload": return "Reload the page";
    case "select": return `Choose "${step.value}" in ${nameOf(step.target)}`;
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

// Numbers on the page with the words that describe them: either on the same line
// ("Live shift: +3.25%") or on the line before ("Value", then "$22197.77")
export async function readNumbers(page: Page): Promise<{ label: string; nth: number; value: number }[]> {
  const lines = (await page.locator("body").innerText()).split(/[\n\t]/).map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const seen = new Map<string, number>();
  const numbers: { label: string; nth: number; value: number }[] = [];
  for (const [i, line] of lines.entries()) {
    const match = /^(.*?)([-+]?[$€£₹]?[-+]?\d[\d,]*(?:\.\d+)?) ?%?$/.exec(line);
    if (!match) continue;
    const label = /[a-z]/i.test(match[1]) ? match[1].trim() : match[1] ? "" : lines[i - 1] ?? "";
    if (!/[a-z]/i.test(label) || /\d/.test(label) || label.length > 60) continue;
    const nth = seen.get(label) ?? 0;
    seen.set(label, nth + 1);
    numbers.push({ label, nth, value: Number(match[2].replace(/[$€£₹,+]/g, "")) });
  }
  return numbers;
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
    case "reload":
      await page.reload({ waitUntil: "domcontentloaded" });
      return;
    case "select": {
      const box = await findOne(page, step.target);
      await box.selectOption({ label: step.value }).catch(() => box.selectOption(step.value));
      return;
    }
    case "expectText":
      await page.getByText(step.text).filter({ visible: true }).first().waitFor({ state: "visible" });
      return;
    case "expectNumber": {
      // Watch a live number across the whole window and fail if it EVER leaves its normal band,
      // instead of passing the moment it happens to land in range (which let big swings through)
      let seen = false;
      for (const end = Date.now() + TIMEOUT; Date.now() < end; await page.waitForTimeout(250)) {
        const shown = (await readNumbers(page)).find((n) => n.label === step.label && n.nth === step.nth)?.value;
        if (shown === undefined) continue;
        seen = true;
        if (shown < step.min || shown > step.max) {
          throw new Error(`"${step.label}" shows ${shown}, but it should stay between ${step.min} and ${step.max}`);
        }
      }
      if (!seen) throw new Error(`"${step.label}" doesn't show a number any more`);
      return;
    }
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
