// Usage: explore.ts <url>   or   explore.ts sites/my-app.json
import { readFile, writeFile } from "node:fs/promises";
import { explore } from "./engine/explore.ts";
import type { Step } from "./engine/steps.ts";

const arg = process.argv[2] ?? "https://books.toscrape.com";
const site: { url: string; login?: Step[]; clicks?: boolean; allow?: string[]; reset?: string } =
  arg.endsWith(".json") ? JSON.parse(await readFile(arg, "utf8")) : { url: arg };

const result = await explore(site.url, {
  maxDepth: 4, maxPages: 20, maxPerPattern: 2, maxClicksPerPage: site.clicks ? 25 : 0,
  login: site.login, allow: site.allow, reset: site.reset,
});
await writeFile("output/pages.json", JSON.stringify(result, null, 2));

console.log(`\nVisited ${result.pages.length} pages, ${result.notVisited.length} found but not visited.`);
console.log(`Page types: ${[...new Set(result.pages.map((p) => p.pattern))].join("  ")}`);
console.log("Saved to output/pages.json");
