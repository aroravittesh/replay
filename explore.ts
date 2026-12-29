import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";

type Field = { tag: string; type: string; name: string; label: string };

type PageInfo = {
  url: string;
  title: string;
  depth: number;
  parent: string | null;
  status: number | null;
  screenshot: string | null;
  links: string[];
  buttons: string[];
  fields: Field[];
  error: string | null;
};

type QueueItem = { url: string; depth: number; parent: string | null };
type Options = { maxDepth: number; maxPages: number };

// Give the same page one name: drop #section and any trailing slash
function normalize(raw: string): string {
  const u = new URL(raw);
  u.hash = "";
  if (u.pathname === "/index.html") u.pathname = "/";
  if (u.pathname !== "/") u.pathname = u.pathname.replace(/\/+$/, "");
  return u.href;
}

export async function explore(startUrl: string, { maxDepth, maxPages }: Options) {
  const start = normalize(startUrl);
  const origin = new URL(start).origin;

  const queue: QueueItem[] = [{ url: start, depth: 0, parent: null }];
  const seen = new Set<string>([start]);
  const pages: PageInfo[] = [];

  const browser = await chromium.launch({ headless: false });

  try {
    const page = await browser.newPage();

    while (queue.length > 0 && pages.length < maxPages) {
      const { url, depth, parent } = queue.shift()!;
      console.log(`[${pages.length + 1}/${maxPages}] depth ${depth}  ${url}`);

      const info: PageInfo = {
        url, title: "", depth, parent, status: null,
        screenshot: null, links: [], buttons: [], fields: [], error: null,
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
                label: (f.labels?.[0]?.textContent || f.getAttribute("aria-label") || f.placeholder || "").trim(),
              };
            })
          );

        const file = `output/page-${pages.length}.png`;
        await page.screenshot({ path: file, fullPage: true });
        info.screenshot = file;

        // Add neighbours to the queue (this is the BFS part)
        if (depth < maxDepth) {
          for (const link of info.links) {
            if (seen.has(link)) continue;
            seen.add(link);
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
const result = await explore(url, { maxDepth: 2, maxPages: 10 });
await writeFile("output/pages.json", JSON.stringify(result, null, 2));

console.log(`\nVisited ${result.pages.length} pages, ${result.notVisited.length} found but not visited.`);
console.log("Saved to output/pages.json");