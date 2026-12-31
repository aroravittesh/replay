import { chromium, type Browser, type Page } from "playwright";
import { mkdir } from "node:fs/promises";
import { FILLABLE, find, hasGeneratedId, isRisky, login, newSession, readNumbers, resetter, RISKY, type StorageState, type Step, type Target, type Vars } from "./steps.ts";

type Field = { tag: string; type: string; name: string; label: string; placeholder: string; css: string | null; nth: number | null; options: string[] };

type Clickable = {
  target: Target;
  name: string;
  opens: string | null;   // the page it leads to
  reveals: string[];      // new text that appeared after clicking it
  clicked: boolean;       // did we really click it, or just read its link?
  submit: boolean;        // does it send a form?
  link: boolean;
};

// What happened when we filled in a form with sample data and sent it
export type Form = {
  opener: Target | null;      // the button that brings up the form, if it is a pop-up
  fills: { target: Target; value: string; select?: boolean }[];
  submit: Target;
  opens: string | null;
  reveals: string[];
  reloadReveals: string[];    // values that only showed up after reloading the page
};

export type PageInfo = {
  url: string;
  pattern: string;
  title: string;
  depth: number;
  parent: string | null;
  status: number | null;
  screenshot: string | null;
  links: string[];
  fields: Field[];
  clickable: Clickable[];
  forms: Form[];
  headings: string[];
  text: string[];
  stable: string[];       // text that is the same on every visit, so a test can rely on it
  live: LiveNumber[];     // numbers that keep changing, with their normal range
  error: string | null;
};

type QueueItem = { url: string; depth: number; parent: string | null };

export type ExploreOptions = {
  maxDepth: number;
  maxPages: number;
  maxPerPattern: number;
  maxClicksPerPage: number;   // 0 = only follow links, never click
  login?: Step[];
  allow?: string[];           // risky buttons the owner has approved
  reset?: string;             // name of the command that resets test data, see resetter()
  vars?: Vars;                // values for "$NAME" in the login steps
  outDir?: string;
  headless?: boolean;
  log?: (line: string) => void;
};

// Give the same page one name: drop #section and any trailing slash
function normalize(raw: string): string {
  const u = new URL(raw);
  u.hash = "";
  if (u.pathname === "/index.html") u.pathname = "/";
  if (u.pathname !== "/") u.pathname = u.pathname.replace(/\/+$/, "");
  return u.href;
}

// Pages built from the same template share a pattern:
// /catalogue/some-book_12/index.html  ->  /catalogue/:id/index.html
function patternOf(url: string): string {
  const u = new URL(url);
  const path = u.pathname.split("/").map((part) => (/\d/.test(part) ? ":id" : part)).join("/");
  const params = [...new Set(u.searchParams.keys())].sort();
  return params.length ? `${path}?${params.join("&")}` : path;
}

// Collapse spaces, drop empty lines and duplicates
function clean(lines: string[]): string[] {
  return [...new Set(lines.map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean))];
}

async function open(page: Page, url: string) {
  const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 15000 });
  await settle(page);
  return response;
}

// Give JavaScript apps a moment to load their data and draw the page
async function settle(page: Page) {
  await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => {});
}

async function visibleText(page: Page): Promise<string[]> {
  return clean((await page.locator("body").innerText()).split(/[\n\t]/));   // tabs separate table cells
}

// Links and buttons a test can target safely: each target must match exactly one element
async function findClickable(page: Page, origin: string, fixedIds: boolean): Promise<(Clickable & { needsClick: boolean })[]> {
  const candidates = await page
    .locator("a, button, input[type=submit], input[type=button], [role=button]")
    .evaluateAll((els) =>
      els.filter((el) => el.checkVisibility()).map((el) => {
        const raw = el.getAttribute("href");
        const testId = ["data-testid", "data-test"].find((a) => el.getAttribute(a));
        const control = el as HTMLButtonElement;
        return {
          // Many apps skip <form> and just put a button next to a text box
          submit: control.type === "submit" && (el.tagName === "INPUT" || !!control.form)
            || el.tagName === "BUTTON" && !control.form && !!el.parentElement?.querySelector(
              "input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea"),
          role: el.tagName === "A" && el.getAttribute("role") !== "button" ? ("link" as const) : ("button" as const),
          name: (
            el.getAttribute("aria-label") || el.textContent?.trim() ||
            el.querySelector("img")?.alt || (el as HTMLInputElement).value || ""
          ).replace(/\s+/g, " ").trim(),
          // a real link has somewhere to go; "#" and "javascript:" only work when clicked
          href: raw && !/^(#|javascript:)/i.test(raw) ? (el as HTMLAnchorElement).href : null,
          css: el.id ? `[id=${JSON.stringify(el.id)}]`
            : testId ? `[${testId}=${JSON.stringify(el.getAttribute(testId))}]` : null,
        };
      })
    );

  const result: (Clickable & { needsClick: boolean })[] = [];
  const used = new Set<string>();

  for (const c of candidates) {
    if (result.length >= 40) break;
    if (c.name.length > 80) continue;
    if (c.href && (!URL.canParse(c.href) || new URL(c.href).origin !== origin)) continue;

    // Prefer the visible name, fall back to an id when the name is missing or repeated
    const options: Target[] = [];
    if (c.name) options.push({ role: c.role, name: c.name });
    if (c.css && (fixedIds || !hasGeneratedId(c.css))) options.push({ css: c.css });

    for (const target of options) {
      if ((await find(page, target).count()) !== 1) continue;
      const key = JSON.stringify(target);
      if (!used.has(key)) {
        used.add(key);
        result.push({
          target, name: c.name || c.css!, opens: c.href && normalize(c.href),
          reveals: [], clicked: false, submit: c.submit, link: c.role === "link", needsClick: !c.href,
        });
      }
      break;
    }
  }
  return result;
}

async function readFields(page: Page): Promise<Field[]> {
  return page
    .locator("input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea")
    .evaluateAll((els) => {
      let nth = -1;   // position among fillable text fields, matching the FILLABLE selector
      return els.filter((el) => el.checkVisibility() && !(el as HTMLInputElement).disabled && !(el as HTMLInputElement).readOnly).map((el) => {
        const f = el as HTMLInputElement;
        // same set as the FILLABLE selector: text-like inputs and textareas only
        const isFill = f.tagName === "TEXTAREA"
          || (f.tagName === "INPUT" && !["checkbox", "radio", "range", "color"].includes(f.type));
        if (isFill) nth++;
        return {
          tag: f.tagName.toLowerCase(),
          type: f.type,
          name: f.name,
          label: (f.labels?.[0]?.textContent || f.getAttribute("aria-label") || "").trim(),
          placeholder: f.placeholder ?? "",
          css: f.name ? `${f.tagName.toLowerCase()}[name=${JSON.stringify(f.name)}]` : null,
          nth: isFill ? nth : null,
          options: el.tagName === "SELECT"
            ? [...(el as HTMLSelectElement).options].map((o) => (o.textContent || "").trim()).filter(Boolean)
            : [],
        };
      });
    });
}

// Harmless sample data for a field, guessed from its type and name
function sampleFor(f: Field): string {
  const hint = `${f.name} ${f.label} ${f.placeholder}`.toLowerCase();
  if (f.type === "email" || hint.includes("email")) return "test@example.com";
  if (f.type === "tel" || hint.includes("phone")) return "5550100123";
  if (f.type === "url") return "https://example.com";
  if (f.type === "date") return "2030-01-15";
  if (/symbol|ticker/.test(hint)) return "AAPL";
  if (/zip|postal|pin ?code/.test(hint)) return "32601";
  // Different numbers in different fields, so mixing two of them up gets noticed
  if (/price|cost|rate/.test(hint)) return "12";
  if (f.type === "number" || /quantity|amount/.test(hint)) return "3";
  if (/last|surname/.test(hint)) return "User";
  return "Test";
}

// Fills for every text field on the page, or null if it's a form we should leave alone
async function planFills(page: Page, fields: Field[]): Promise<Form["fills"] | null> {
  // Passwords and uploads mean sign-up or account settings; card fields mean payment
  if (fields.some((f) => ["password", "file"].includes(f.type) || /card|cvv|cvc|iban/i.test(`${f.name} ${f.label} ${f.placeholder}`))) {
    return null;
  }
  const fills: Form["fills"] = [];
  for (const f of fields) {
    if (["checkbox", "radio", "range", "color"].includes(f.type)) continue;
    if (f.tag === "select") {
      // Pick the first real option (skip "Select...", "Choose...", "--")
      const choice = f.options.find((o) => !/^(select|choose|pick|--|please)/i.test(o));
      const target: Target | null = f.css ? { css: f.css } : null;
      if (choice && target && (await find(page, target).count()) === 1) fills.push({ target, value: choice, select: true });
      continue;   // a select we can't target cleanly is skipped, not a reason to abort the form
    }
    const target: Target | null = f.label ? { label: f.label } : f.placeholder ? { placeholder: f.placeholder }
      : f.css ? { css: f.css } : f.nth != null ? { nth: f.nth } : null;
    if (!target || (await find(page, target).count()) !== 1) return null;
    fills.push({ target, value: sampleFor(f) });
  }
  return fills.length ? fills : null;
}

type Effect = { opens: string | null; reveals: string[] };

// Click something and record what changed
async function observe(page: Page, target: Target): Promise<Effect> {
  const before = new Set(await visibleText(page));
  const start = normalize(page.url());
  await find(page, target).click({ timeout: 3000 });
  await page.waitForTimeout(300);
  const early = await visibleText(page).catch(() => []);   // messages that vanish after a moment
  await settle(page);
  const now = normalize(page.url());
  const reveals = clean([...early, ...(await visibleText(page))]).filter((t) => !before.has(t)).slice(0, 10);
  return now === start ? { opens: null, reveals } : { opens: now, reveals: [] };
}

const DATE = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]* \d|\d[/-]\d{1,2}[/-]\d|\d{1,2}:\d\d|\bago\b/i;

export type LiveNumber = { label: string; nth: number; min: number; max: number };

// Watch numbers that change by themselves, like prices, to learn what's normal for them
async function watchNumbers(page: Page): Promise<LiveNumber[]> {
  const history = new Map<string, { label: string; nth: number; values: number[] }>();
  const look = async () => {
    for (const { label, nth, value } of await readNumbers(page)) {
      const key = JSON.stringify([label, nth]);
      if (!history.has(key)) history.set(key, { label, nth, values: [] });
      history.get(key)!.values.push(value);
    }
  };
  await look();
  await page.waitForTimeout(3000);
  await look();
  const changing = () => [...history.values()].filter((h) => new Set(h.values).size > 1);
  if (changing().length === 0) return [];   // nothing live here, so don't spend more time

  const looks = 12;
  for (let i = 2; i < looks; i++) {
    await page.waitForTimeout(1300);
    await look();
  }
  return changing().flatMap(({ label, nth, values }) => {
    if (values.length < looks || DATE.test(label)) return [];
    // Something that only goes up or down is a clock or counter, and has no normal range
    const steps = values.slice(1).map((v, i) => v - values[i]);
    if (steps.every((d) => d >= 0) || steps.every((d) => d <= 0)) return [];
    // We haven't seen the extremes, so allow as much again on both sides
    const low = Math.min(...values), high = Math.max(...values), room = high - low;
    return [{ label, nth, min: Number((low - room).toFixed(2)), max: Number((high + room).toFixed(2)) }];
  });
}

type NewSession = () => Promise<Page>;

async function tryClick(session: NewSession, url: string, target: Target): Promise<(Effect & { newFields: boolean; dead: boolean }) | null> {
  const page = await session();
  let active = false;
  const act = () => { active = true; };
  try {
    await open(page, url);
    const before = (await readFields(page)).length;
    const html = await page.locator("body").innerHTML();
    // Downloads, new tabs, messages and requests all count as doing something
    page.on("download", act).on("popup", act).on("dialog", (d) => { act(); d.dismiss().catch(() => {}); }).on("request", act);
    const effect = await observe(page, target);
    const dead = !active && !effect.opens && html === (await page.locator("body").innerHTML());
    return { ...effect, dead, newFields: !effect.opens && (await readFields(page)).length > before };
  } catch {
    return null;
  } finally {
    await page.context().close();
  }
}

// Cancel buttons often count as "submit" in HTML, so rule those out
const NOT_SUBMIT = /\b(cancel|back|close|clear)\b/i;

// Fill in a form with sample data and send it. With an opener, that's the form in the pop-up it brings up
async function tryForm(
  session: NewSession, url: string, opener: Target | null, submit: Target | null, options: ExploreOptions,
): Promise<(Form & { saved: boolean }) | null> {
  const page = await session();
  try {
    await open(page, url);
    const origin = new URL(url).origin;
    let fields = await readFields(page);
    if (opener) {
      const known = new Set(fields.map((f) => JSON.stringify(f)));
      const knownButtons = new Set((await findClickable(page, origin, true)).map((c) => JSON.stringify(c.target)));
      await observe(page, opener);
      fields = (await readFields(page)).filter((f) => !known.has(JSON.stringify(f)));
      // Buttons that appeared with the pop-up: prefer a real submit, else a save/confirm-type one.
      // (Modals often put the confirm button in its own container, away from the input.)
      const fresh = (await findClickable(page, origin, true)).filter((c) =>
        !knownButtons.has(JSON.stringify(c.target)) && !isRisky(c.name, options.allow) && !NOT_SUBMIT.test(c.name));
      submit = (fresh.find((c) => c.submit)
        ?? fresh.find((c) => /\b(save|update|confirm|create|add|apply|done|rename|submit|send|ok)\b/i.test(c.name)))?.target ?? null;
    }
    const fills = submit ? await planFills(page, fields) : null;
    if (!submit || !fills) return null;
    for (const f of fills) {
      if (f.select) await find(page, f.target).selectOption({ label: f.value }).catch(() => find(page, f.target).selectOption(f.value));
      else await find(page, f.target).fill(f.value, { timeout: 3000 });
    }
    let saved = false;
    page.on("response", (res) => { if (["POST", "PUT", "PATCH"].includes(res.request().method()) && res.ok()) saved = true; });
    const beforeText = new Set(await visibleText(page));
    const effect = await observe(page, submit);

    // Saved something but the screen didn't change? Reload and see if the value is there now.
    // That turns "saves but doesn't refresh" into a real check that also catches saving the wrong value.
    let reloadReveals: string[] = [];
    if (saved && !effect.opens && effect.reveals.length === 0) {
      await open(page, url);
      const typed = fills.map((x) => x.value);
      // Wait for a typed value to render after the reload (SPAs refetch and repaint a beat later)
      const proof = typed.find((v) => /[a-z]{2}/i.test(v));
      if (proof) await page.getByText(proof).first().waitFor({ state: "visible", timeout: 2500 }).catch(() => {});
      reloadReveals = (await visibleText(page)).filter((t) => !beforeText.has(t) && typed.some((v) => t.includes(v))).slice(0, 5);
    }
    return { opener, fills, submit, ...effect, saved, reloadReveals };
  } catch {
    return null;
  } finally {
    await page.context().close();
  }
}

export async function explore(startUrl: string, options: ExploreOptions) {
  const { maxDepth, maxPages, maxPerPattern, maxClicksPerPage, outDir = "output", log = console.log } = options;
  await mkdir(outDir, { recursive: true });
  const origin = new URL(startUrl).origin;
  const pages: PageInfo[] = [];
  const suspects: { problem: string; url: string }[] = [];   // odd things worth a look, even on a "working" site
  const reset = resetter(options.reset);
  const fixedIds = !!options.reset;   // the same data every time means the same ids every time
  const browser = await chromium.launch({ headless: options.headless ?? false });

  try {
    let start = normalize(startUrl);
    let state: StorageState | undefined;

    await reset();
    if (options.login) {
      const session = await login(browser, origin, options.login, options.vars);
      state = session.state;
      start = normalize(session.landedOn);
      log(`Logged in, starting from ${start}`);
    }

    const session: NewSession = async () => {
      await reset();
      return newSession(browser, origin, state);
    };

    const queue: QueueItem[] = [{ url: start, depth: 0, parent: null }];
    const seen = new Set<string>([start]);
    const patternCount = new Map<string, number>([[patternOf(start), 1]]);
    const opened = new Map<string, string>();   // so pages of the same type need clicking only once
    const history = new Map<string, { effect: Pick<Clickable, "opens" | "reveals">; times: number }>();

    while (queue.length > 0 && pages.length < maxPages) {
      const { url, depth, parent } = queue.shift()!;
      log(`[${pages.length + 1}/${maxPages}] depth ${depth}  ${url}`);

      const info: PageInfo = {
        url, pattern: patternOf(url), title: "", depth, parent, status: null, screenshot: null,
        links: [], fields: [], clickable: [], forms: [], headings: [], text: [], stable: [], live: [], error: null,
      };
      const firstOfItsKind = !pages.some((p) => p.pattern === info.pattern);
      pages.push(info);

      const page = await session();
      try {
        const response = await open(page, url);
        info.status = response?.status() ?? null;
        info.title = await page.title();

        const landed = normalize(page.url());
        if (landed !== url && options.login && new URL(landed).pathname !== new URL(url).pathname) {
          throw new Error(`redirected to ${landed}`);
        }

        const hrefs = await page
          .locator("a[href]")
          .evaluateAll((els) => els.map((el) => (el as HTMLAnchorElement).href));
        const links = new Set(
          hrefs.filter((h) => URL.canParse(h) && new URL(h).origin === origin).map(normalize)
        );

        info.fields = await readFields(page);

        info.headings = clean(await page.locator("h1, h2, h3").allInnerTexts()).slice(0, 15);
        info.text = (await visibleText(page)).slice(0, 60);

        // Look twice. Whatever differs is live prices, clocks or random ids. Numbers are only
        // worth checking when the data is reset, and today's date is only right today
        const again = await session();
        try {
          await open(again, url);
          const second = new Set(await visibleText(again));
          info.stable = info.text.filter((t) =>
            second.has(t) && t.length <= 80 && (fixedIds ? !DATE.test(t) : !/\d/.test(t)));
          if (fixedIds) info.live = await watchNumbers(again);
          for (const n of info.live) log(`      live number: ${n.label} stays between ${n.min} and ${n.max}`);
        } finally {
          await again.context().close();
        }

        const file = `${outDir}/page-${pages.length}.png`;
        await page.screenshot({ path: file, fullPage: true });
        info.screenshot = file;

        // Click the things that have no URL, to learn what they do
        let clicks = 0;
        const openers: Clickable[] = [];
        for (const { needsClick, ...c } of await findClickable(page, origin, fixedIds)) {
          if (needsClick) {
            // The same name can do different things elsewhere (Cancel!), so remember it per page type
            const key = info.pattern + JSON.stringify(c.target);
            const known = opened.get(key);
            if (known) {
              c.opens = known;
              c.clicked = true;
            } else if ((history.get(JSON.stringify(c.target))?.times ?? 0) >= 3) {
              // Did the same on three page types: it's part of the header or footer
              Object.assign(c, history.get(JSON.stringify(c.target))!.effect, { clicked: true });
            } else if (firstOfItsKind && clicks < maxClicksPerPage && !isRisky(c.name, options.allow)) {
              clicks++;
              const effect = await tryClick(session, url, c.target);
              if (effect) {
                Object.assign(c, { opens: effect.opens, reveals: effect.reveals, clicked: true });
                if (effect.newFields) openers.push(c);
                // A link to the page you're already on does nothing, and that's fine
                if (effect.dead && !c.link && !suspects.some((x) => x.problem.startsWith(`"${c.name}"`))) suspects.push({ problem: `"${c.name}" does nothing when clicked`, url });
                const id = JSON.stringify(c.target);
                const before = history.get(id);
                const same = before?.effect.opens === effect.opens
                  && before.effect.reveals.length === effect.reveals.length;
                history.set(id, { effect, times: same ? before.times + 1 : 1 });
                if (effect.opens) opened.set(key, effect.opens);
                const what = effect.opens ? `opens ${effect.opens.slice(origin.length)}`
                  : effect.reveals.length ? `shows "${effect.reveals[0]}"`
                    : effect.dead ? "DOES NOTHING" : "no visible change";
                log(`      click ${c.name}: ${what}`);
              }
            }
            if (c.opens) links.add(c.opens);
          }
          info.clickable.push(c);
        }

        // Then fill in the forms and send them, to get past pages that need input.
        // Prefer the button that complained about the empty form over one that just moved on
        const submits = info.clickable.filter((c) =>
          c.submit && c.clicked && !isRisky(c.name, options.allow) && !NOT_SUBMIT.test(c.name));
        const submit = submits.find((c) => !c.opens && c.reveals.length > 0) ?? submits[0];
        const attempts = [
          ...(submit ? [{ opener: null, submit: submit.target, name: submit.name }] : []),
          ...openers.slice(0, 3).map((o) => ({ opener: o.target, submit: null, name: o.name })),
        ];
        for (const attempt of attempts) {
          const tried = await tryForm(session, url, attempt.opener, attempt.submit, options);
          if (!tried) continue;
          const { saved, ...form } = tried;
          const same = info.forms.some((f) => JSON.stringify([f.fills, f.submit]) === JSON.stringify([form.fills, form.submit]));
          if (same) continue;
          // Send it again and drop any numbers that differ: those are live prices, not results
          if (fixedIds && !form.opens && form.reveals.some((t) => /\d/.test(t))) {
            const again = await tryForm(session, url, attempt.opener, attempt.submit, options);
            form.reveals = form.reveals.filter((t) => !/\d/.test(t) || again?.reveals.includes(t));
          }
          info.forms.push(form);
          // Prices and clocks change by themselves, so only new words count as a reaction
          if (saved && !form.opens && form.reveals.every((t) => /\d/.test(t))) {
            suspects.push({ problem: `the "${attempt.name}" form saves something, but the page doesn't show it`, url });
          }
          if (form.opens) links.add(form.opens);
          const what = form.opens ? `opens ${form.opens.slice(origin.length)}`
            : form.reveals.length ? `shows "${form.reveals[0]}"` : "no visible change";
          log(`      fill the form ${attempt.opener ? "behind" : "and click"} ${attempt.name}: ${what}`);
        }
        info.links = [...links];

        // Add neighbours to the queue (this is the BFS part)
        if (depth < maxDepth) {
          for (const link of info.links) {
            if (seen.has(link) || RISKY.test(link.slice(origin.length).replace(/[-_/]/g, " "))) continue;
            seen.add(link);

            // Skip this link if we already have enough pages like it
            const pattern = patternOf(link);
            const count = patternCount.get(pattern) ?? 0;
            if (count >= maxPerPattern) continue;
            patternCount.set(pattern, count + 1);

            queue.push({ url: link, depth: depth + 1, parent: url });
          }
        }
      } catch (err) {
        info.error = err instanceof Error ? err.message : String(err);
        log(`   failed: ${info.error.split("\n")[0]}`);
      } finally {
        await page.context().close();
      }
    }
  } finally {
    await browser.close();
  }

  for (const p of suspects) log(`POSSIBLE BUG: ${p.problem}, on ${p.url}`);

  // Everything we found but never opened, because of a limit
  const visited = new Set(pages.map((p) => p.url));
  const found = new Set(pages.flatMap((p) => p.links));
  return { login: options.login ?? null, allow: options.allow ?? [], reset: options.reset, suspects, pages, notVisited: [...found].filter((link) => !visited.has(link)) };
}

export type Exploration = Awaited<ReturnType<typeof explore>>;
