// Runs a committed baseline against a deployed URL (e.g. a PR preview) and writes a PR comment.
// Deterministic: no OpenAI call. Exits 1 if anything failed, so CI goes red.
// Usage: tsx scripts/ci-check.ts tests/baseline-<host>.json --url https://pr-123.preview.example.com
import { readFile, writeFile } from "node:fs/promises";
import { count, runSuite, Suite } from "../engine/run.ts";

const args = process.argv.slice(2);
const urlAt = args.indexOf("--url");
const url = urlAt >= 0 ? args[urlAt + 1] : undefined;
const file = args.find((a) => !a.startsWith("--") && a !== url) ?? "";
if (!file || !url) throw new Error("Usage: ci-check.ts <baseline.json> --url <preview-url>");

const suite = Suite.parse(JSON.parse(await readFile(file, "utf8")));
suite.baseUrl = new URL(url).origin;

const { results } = await runSuite(suite, { outDir: "output", headless: true });
const failed = results.filter((r) => r.status === "failed");

const lines = [`### 🔁 Replay QA — ${count(results, "passed")} passed, ${failed.length} failed\n`];
if (failed.length === 0) {
  lines.push("No regressions found against the baseline. ✅");
} else {
  lines.push(`Found ${failed.length} likely regression${failed.length > 1 ? "s" : ""} in this preview:\n`);
  for (const r of failed) {
    lines.push(`<details><summary>❌ ${r.name}</summary>\n`);
    lines.push(r.steps.slice(0, r.failedStep ?? undefined).map((s, i) =>
      `${i + 1}. ${s}${i + 1 === r.failedStep ? `  ← ${r.error}` : ""}`).join("\n"));
    lines.push(`\nEnded on \`${r.url}\`\n</details>`);
  }
}
const comment = lines.join("\n");
await writeFile("replay-comment.md", comment);
if (process.env.GITHUB_STEP_SUMMARY) await writeFile(process.env.GITHUB_STEP_SUMMARY, comment, { flag: "a" });
console.log(comment);
process.exitCode = failed.length > 0 ? 1 : 0;
