// Usage: run.ts <tests file> [--baseline] [--url <other copy of the site>]
// --url: run the same tests somewhere else, such as a new release
// --baseline: the site works right now, so keep the tests that pass for future comparisons
import { readFile, writeFile } from "node:fs/promises";
import { count, looksWrong, makeBaseline, runSuite, Suite } from "./engine/run.ts";

const args = process.argv.slice(2);
const baseline = args.includes("--baseline");
const urlAt = args.indexOf("--url");
const otherUrl = urlAt >= 0 ? args.splice(urlAt, 2)[1] : undefined;
if (urlAt >= 0 && !URL.canParse(otherUrl ?? "")) throw new Error("--url needs a full address, like https://staging.example.com");
const file = args.find((a) => !a.startsWith("--")) ?? "tests/saucedemo.json";
const suite = Suite.parse(JSON.parse(await readFile(file, "utf8")));
if (otherUrl) suite.baseUrl = new URL(otherUrl).origin;

const run = await runSuite(suite);
await writeFile("output/results.json", JSON.stringify(run, null, 2));

const { results } = run;
console.log(`\n${count(results, "passed")} passed, ${count(results, "failed")} failed, ${count(results, "flaky")} flaky. Saved to output/results.json`);

if (!baseline && looksWrong(results)) {
  console.log("\nWARNING: most tests failed. Before trusting these as bugs, check that the site is up,");
  console.log("the login works, and this is the same app the tests were made for.");
}

if (baseline) {
  const kept = makeBaseline(suite, results);
  if (kept.tests.length === 0) {
    console.log("Nothing passed, so no baseline was saved.");
  } else {
    const baselineFile = `tests/baseline-${new URL(suite.baseUrl).host.replace(/[^\w.-]/g, "-")}.json`;
    await writeFile(baselineFile, JSON.stringify(kept, null, 2));
    console.log(`Baseline: saved ${kept.tests.length} passing tests to ${baselineFile}`);
    if (kept.tests.length < results.length) console.log("Left out the rest. Check each one: it's either a bad test or a bug you already have.");
  }
}
process.exitCode = count(results, "failed") > 0 ? 1 : 0;
