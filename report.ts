// Usage: report.ts   (reads output/results.json)
import { readFile, writeFile } from "node:fs/promises";
import { analyse, renderReport } from "./engine/report.ts";
import type { RunOutput } from "./engine/run.ts";

const run: RunOutput = JSON.parse(await readFile("output/results.json", "utf8"));
const bugs = await analyse(run);
await writeFile("output/report.html", await renderReport(run, bugs));

console.log(bugs.length ? `\n${bugs.length} likely bug${bugs.length > 1 ? "s" : ""} found` : "\nNo failures found");
bugs.forEach((b, i) => console.log(`  ${i + 1}. [${b.severity}] ${b.title}  (${b.failures.length} failed test${b.failures.length > 1 ? "s" : ""})`));
console.log("Saved to output/report.html");
