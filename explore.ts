import { chromium, type Browser, type Page } from "playwright";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { find, hasGeneratedId, isRisky, login, newSession, RISKY, type StorageState, type Step, type Target } from "./steps.ts";

type Field = { tag: string; type: string; name: string; label: string; placeholder: string };

type Clickable = {
  target: Target;
  name: string;
  opens: string | null;   // the page it leads to
  reveals: string[];      // new text that appeared after clicking it
  clicked: boolean;       // did we really click it, or just read its link?
  submit: boolean;        // does it send a form?
};

// What happened when we filled in a form with sample data and sent it
type Form = {
  fills: { target: Target; value: string }[];
  submit: Target;
  opens: string | null;
  reveals: string[];
};

type PageInfo = {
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
  error: string | null;
};

type QueueItem = { url: string; depth: number; parent: string | null };

type Options = {
  maxDepth: number;
  maxPages: number;
  maxPerPattern: number;
  maxClicksPerPage: number;   // 0 = only follow links, never click
  login?: Step[];
  allow?: string[];           // risky buttons the owner has approved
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
  return clean((await page.locator("body").innerText()).split("\n"));
}

// Links and buttons a test can target safely: each target must match exactly one element
async function findClickable(page: Page, origin: string): Promise<(Clickable & { needsClick: boolean })[]> {
  const candidates = await page
    .locator("a, button, input[type=submit], input[type=button], [role=button]")
    .evaluateAll((els) =>
      els.filter((el) => el.checkVisibility()).map((el) => {
        const raw = el.getAttribute("href");
        const testId = ["data-testid", "data-test"].find((a) => el.getAttribute(a));
        const control = el as HTMLButtonElement;
        return {
          submit: control.type === "submit" && (el.tagName === "INPUT" || !!control.form),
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
    if (c.css && !hasGeneratedId(c.css)) options.push({ css: c.css });

    for (const target of options) {
      if ((await find(page, target).count()) !== 1) continue;
      const key = JSON.stringify(target);
      if (!used.has(key)) {
        used.add(key);
        result.push({
          target, name: c.name || c.css!, opens: c.href && normalize(c.href),
          reveals: [], clicked: false, submit: c.submit, needsClick: !c.href,
        });
      }
      break;
    }
  }
  return result;
}

// Harmless sample data for a field, guessed from its type and name
function sampleFor(f: Field): string {
  const hint = `${f.name} ${f.label} ${f.placeholder}`.toLowerCase();
  if (f.type === "email" || hint.includes("email")) return "test@example.com";
  if (f.type === "tel" || hint.includes("phone")) return "5550100123";
  if (f.type === "url") return "https://example.com";
  if (f.type === "date") return "2030-01-15";
  if (/zip|postal|pin ?code/.test(hint)) return "32601";
  if (f.type === "number" || /quantity|amount/.test(hint)) return "1";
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
    if (f.tag === "select" || ["checkbox", "radio", "range", "color"].includes(f.type)) continue;
    const target: Target | null = f.label ? { label: f.label } : f.placeholder ? { placeholder: f.placeholder } : null;
    if (!target || (await find(page, target).count()) !== 1) return null;
    fills.push({ target, value: sampleFor(f) });
  }
  return fills.length ? fills : null;
}

// Click one thing in a fresh session and record what changed
async function tryClick(
  browser: Browser, url: string, target: Target, state?: StorageState, fills: Form["fills"] = []
) {
  const page = await newSession(browser, url, state);
  try {
    await open(page, url);
    const before = new Set(await visibleText(page));
    const start = normalize(page.url());
    for (const f of fills) await find(page, f.target).fill(f.value, { timeout: 3000 });
    await find(page, target).click({ timeout: 3000 });
    await page.waitForTimeout(300);
    const early = await visibleText(page).catch(() => []);   // messages that vanish after a moment
    await settle(page);
    const now = normalize(page.url());
    const reveals = clean([...early, ...(await visibleText(page))]).filter((t) => !before.has(t)).slice(0, 10);
    return now === start ? { opens: null, reveals } : { opens: now, reveals: [] };
  } catch {
    return null;
  } finally {
    await page.context().close();
  }
}

export async function explore(startUrl: string, options: Options) {
  const { maxDepth, maxPages, maxPerPattern, maxClicksPerPage } = options;
  const origin = new URL(startUrl).origin;
  const pages: PageInfo[] = [];
  const browser = await chromium.launch({ headless: false });

  try {
    let start = normalize(startUrl);
    let state: StorageState | undefined;

    if (options.login) {
      const session = await login(browser, origin, options.login);
      state = session.state;
      start = normalize(session.landedOn);
      console.log(`Logged in, starting from ${start}`);
    }

    const queue: QueueItem[] = [{ url: start, depth: 0, parent: null }];
    const seen = new Set<string>([start]);
    const patternCount = new Map<string, number>([[patternOf(start), 1]]);
    const opened = new Map<string, string>();   // so pages of the same type need clicking only once
    const history = new Map<string, { effect: Pick<Clickable, "opens" | "reveals">; times: number }>();

    while (queue.length > 0 && pages.length < maxPages) {
      const { url, depth, parent } = queue.shift()!;
      console.log(`[${pages.length + 1}/${maxPages}] depth ${depth}  ${url}`);

      const info: PageInfo = {
        url, pattern: patternOf(url), title: "", depth, parent, status: null, screenshot: null,
        links: [], fields: [], clickable: [], forms: [], headings: [], text: [], error: null,
      };
      const firstOfItsKind = !pages.some((p) => p.pattern === info.pattern);
      pages.push(info);

      const page = await newSession(browser, origin, state);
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

        info.fields = await page
          .locator("input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea")
          .evaluateAll((els) =>
            els.map((el) => {
              const f = el as HTMLInputElement;
              return {
                tag: f.tagName.toLowerCase(),
                type: f.type,
                name: f.name,
                label: (f.labels?.[0]?.textContent || f.getAttribute("aria-label") || "").trim(),
                placeholder: f.placeholder ?? "",
              };
            })
          );

        info.headings = clean(await page.locator("h1, h2, h3").allInnerTexts()).slice(0, 15);
        info.text = (await visibleText(page)).slice(0, 60);

        const file = `output/page-${pages.length}.png`;
        await page.screenshot({ path: file, fullPage: true });
        info.screenshot = file;

        // Click the things that have no URL, to learn what they do
        let clicks = 0;
        for (const { needsClick, ...c } of await findClickable(page, origin)) {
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
              const effect = await tryClick(browser, url, c.target, state);
              if (effect) {
                Object.assign(c, effect, { clicked: true });
                const id = JSON.stringify(c.target);
                const before = history.get(id);
                const same = before?.effect.opens === effect.opens
                  && before.effect.reveals.length === effect.reveals.length;
                history.set(id, { effect, times: same ? before.times + 1 : 1 });
                if (effect.opens) opened.set(key, effect.opens);
                const what = effect.opens ? `opens ${effect.opens.slice(origin.length)}`
                  : effect.reveals.length ? `shows "${effect.reveals[0]}"` : "no visible change";
                console.log(`      click ${c.name}: ${what}`);
              }
            }
            if (c.opens) links.add(c.opens);
          }
          info.clickable.push(c);
        }

        // Then fill in the form and send it, to get past pages that need input
        // (a Cancel button often counts as "submit" in HTML, so rule those out, and prefer
        // the button that complained about the empty form over one that just moved on)
        const submits = info.clickable.filter((c) =>
          c.submit && c.clicked && !isRisky(c.name, options.allow) && !/\b(cancel|back|close|clear)\b/i.test(c.name));
        const submit = submits.find((c) => !c.opens && c.reveals.length > 0) ?? submits[0];
        const fills = submit ? await planFills(page, info.fields) : null;
        if (submit && fills) {
          const effect = await tryClick(browser, url, submit.target, state, fills);
          if (effect) {
            info.forms.push({ fills, submit: submit.target, ...effect });
            if (effect.opens) links.add(effect.opens);
            const what = effect.opens ? `opens ${effect.opens.slice(origin.length)}`
              : effect.reveals.length ? `shows "${effect.reveals[0]}"` : "no visible change";
            console.log(`      fill form and click ${submit.name}: ${what}`);
          }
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
        console.log(`   failed: ${info.error.split("\n")[0]}`);
      } finally {
        await page.context().close();
      }
    }
  } finally {
    await browser.close();
  }

  // Everything we found but never opened, because of a limit
  const visited = new Set(pages.map((p) => p.url));
  const found = new Set(pages.flatMap((p) => p.links));
  return { login: options.login ?? null, allow: options.allow ?? [], pages, notVisited: [...found].filter((link) => !visited.has(link)) };
}

// Usage: explore.ts <url>   or   explore.ts sites/my-app.json
const arg = process.argv[2] ?? "https://books.toscrape.com";
const site: { url: string; login?: Step[]; clicks?: boolean; allow?: string[] } =
  arg.endsWith(".json") ? JSON.parse(await readFile(arg, "utf8")) : { url: arg };

await mkdir("output", { recursive: true });
const result = await explore(site.url, {
  maxDepth: 4, maxPages: 20, maxPerPattern: 2, maxClicksPerPage: site.clicks ? 25 : 0,
  login: site.login, allow: site.allow,
});
await writeFile("output/pages.json", JSON.stringify(result, null, 2));

console.log(`\nVisited ${result.pages.length} pages, ${result.notVisited.length} found but not visited.`);
console.log(`Page types: ${[...new Set(result.pages.map((p) => p.pattern))].join("  ")}`);
console.log("Saved to output/pages.json");
