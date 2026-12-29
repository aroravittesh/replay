import { chromium, type Page } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";

type Field = { tag: string; type: string; name: string; label: string; placeholder: string };
type Clickable = { role: "link" | "button"; name: string; href: string | null };

type PageInfo = {
  url: string;
  pattern: string;
  title: string;
  depth: number;
  parent: string | null;
  status: number | null;
  screenshot: string | null;
  links: string[];
  buttons: string[];
  fields: Field[];
  clickable: Clickable[];
  headings: string[];
  text: string[];
  error: string | null;
};

type QueueItem = { url: string; depth: number; parent: string | null };
type Options = { maxDepth: number; maxPages: number; maxPerPattern: number };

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

// Links and buttons a test can target safely: the name must match exactly one element
async function findClickable(page: Page, origin: string): Promise<Clickable[]> {
  const candidates = await page
    .locator("a[href], button, input[type=submit], input[type=button], [role=button]")
    .evaluateAll((els) =>
      els.map((el) => ({
        role: el.tagName === "A" && el.getAttribute("role") !== "button" ? "link" as const : "button" as const,
        name: (
          el.getAttribute("aria-label") || el.textContent?.trim() ||
          el.querySelector("img")?.alt || (el as HTMLInputElement).value || ""
        ).replace(/\s+/g, " ").trim(),
        href: el.tagName === "A" ? (el as HTMLAnchorElement).href : null,
      }))
    );

  const result: Clickable[] = [];
  for (const c of candidates) {
    if (result.length >= 40) break;
    if (!c.name || c.name.length > 80) continue;
    if (c.href && (!URL.canParse(c.href) || new URL(c.href).origin !== origin)) continue;
    const matches = await page.getByRole(c.role, { name: c.name, exact: true }).count();
    if (matches === 1) result.push({ ...c, href: c.href && normalize(c.href) });
  }
  return result;
}

export async function explore(startUrl: string, { maxDepth, maxPages, maxPerPattern }: Options) {
  const start = normalize(startUrl);
  const origin = new URL(start).origin;

  const queue: QueueItem[] = [{ url: start, depth: 0, parent: null }];
  const seen = new Set<string>([start]);
  const pages: PageInfo[] = [];
  const patternCount = new Map<string, number>([[patternOf(start), 1]]);

  const browser = await chromium.launch({ headless: false });

  try {
    const page = await browser.newPage();

    while (queue.length > 0 && pages.length < maxPages) {
      const { url, depth, parent } = queue.shift()!;
      console.log(`[${pages.length + 1}/${maxPages}] depth ${depth}  ${url}`);

      const info: PageInfo = {
        url, pattern: patternOf(url), title: "", depth, parent, status: null,
        screenshot: null, links: [], buttons: [], fields: [],
        clickable: [], headings: [], text: [], error: null,
      };
      pages.push(info);

      try {
        const response = await page.goto(url, { waitUntil: "load", timeout: 15000 });
        info.status = response?.status() ?? null;
        info.title = await page.title();

        const hrefs = await page
          .locator("a[href]")
          .evaluateAll((els) => els.map((el) => (el as HTMLAnchorElement).href));

        info.links = [
          ...new Set(
            hrefs
              .filter((h) => URL.canParse(h) && new URL(h).origin === origin)
              .map(normalize)
          ),
        ];

        info.buttons = await page
          .locator("button, input[type=submit], input[type=button], [role=button]")
          .evaluateAll((els) =>
            els.map((el) =>
              (el.getAttribute("aria-label") || el.textContent || (el as HTMLInputElement).value || "").trim()
            )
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

        info.clickable = await findClickable(page, origin);
        info.headings = clean(await page.locator("h1, h2, h3").allInnerTexts()).slice(0, 15);
        info.text = clean((await page.locator("body").innerText()).split("\n")).slice(0, 60);

        const file = `output/page-${pages.length}.png`;
        await page.screenshot({ path: file, fullPage: true });
        info.screenshot = file;

        // Add neighbours to the queue (this is the BFS part)
        if (depth < maxDepth) {
          for (const link of info.links) {
            if (seen.has(link)) continue;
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
      }
    }
  } finally {
    await browser.close();
  }

  // Everything we found but never opened, because of maxDepth or maxPages
  const visited = new Set(pages.map((p) => p.url));
  const found = new Set(pages.flatMap((p) => p.links));
  return { pages, notVisited: [...found].filter((link) => !visited.has(link)) };
}

const url = process.argv[2] ?? "https://books.toscrape.com";

await mkdir("output", { recursive: true });
const result = await explore(url, { maxDepth: 3, maxPages: 20, maxPerPattern: 2 });
await writeFile("output/pages.json", JSON.stringify(result, null, 2));

console.log(`\nVisited ${result.pages.length} pages, ${result.notVisited.length} found but not visited.`);
console.log(`Page types: ${[...new Set(result.pages.map((p) => p.pattern))].join("  ")}`);
console.log("Saved to output/pages.json");
