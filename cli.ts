// Replay CLI — two commands you actually need day to day.
//   npx tsx cli.ts learn <url | sites/app.json>   explore the app, write tests, keep the ones that pass as a baseline
//   npx tsx cli.ts check <url> [baseline.json]     run the baseline against another copy (a new release / PR preview)
// A baseline is one JSON file (tests/baseline-<host>.json). Commit it so CI and teammates run the same checks.
import { readFile, writeFile, readdir } from "node:fs/promises";
import { explore } from "./engine/explore.ts";
import { generateTests } from "./engine/generate.ts";
import { count, looksWrong, makeBaseline, runSuite, Suite } from "./engine/run.ts";
import type { Step } from "./engine/steps.ts";

const [cmd, arg, arg2] = process.argv.slice(2);

async function learn(target: string) {
  const site: { url: string; login?: Step[]; clicks?: boolean; allow?: string[]; reset?: string } =
    target.endsWith(".json") ? JSON.parse(await readFile(target, "utf8")) : { url: target };

  console.log(`Exploring ${site.url} …`);
  const exploration = await explore(site.url, {
    maxDepth: 4, maxPages: 20, maxPerPattern: 2, maxClicksPerPage: site.clicks === false ? 0 : 25,
    login: site.login, allow: site.allow, reset: site.reset,
  });
  console.log(`  ${exploration.pages.length} pages, ${exploration.suspects.length} things worth a look.`);

  console.log("Writing tests …");
  const suite = await generateTests(exploration);
  console.log(`  ${suite.tests.length} tests.`);

  console.log("Running them against the app as it is now …");
  const { results } = await runSuite(suite);
  console.log(`  ${count(results, "passed")} passed, ${count(results, "failed")} failed, ${count(results, "flaky")} flaky.`);

  const kept = makeBaseline(suite, results);
  if (kept.tests.length === 0) { console.log("Nothing passed, so no baseline was saved. Is the app up and the login right?"); return; }
  const file = `tests/baseline-${new URL(kept.baseUrl).host.replace(/[^\w.-]/g, "-")}.json`;
  await writeFile(file, JSON.stringify(kept, null, 2));
  console.log(`\nBaseline: ${kept.tests.length} passing tests saved to ${file}`);
  console.log(`Next:  npx tsx cli.ts check <url-of-another-copy>  ${file}`);
}

async function check(url: string, baselineArg?: string) {
  if (!URL.canParse(url)) throw new Error("check needs a full address, e.g. https://staging.example.com");
  let file = baselineArg;
  if (!file) {
    const found = (await readdir("tests")).filter((f) => f.startsWith("baseline-")).sort();
    if (found.length === 0) throw new Error("No baseline yet. Run:  npx tsx cli.ts learn <url>");
    file = `tests/${found[found.length - 1]}`;
    console.log(`Using baseline ${file}`);
  }
  const suite = Suite.parse(JSON.parse(await readFile(file, "utf8")));
  suite.baseUrl = new URL(url).origin;
  const run = await runSuite(suite);
  await writeFile("output/results.json", JSON.stringify(run, null, 2));
  const { results } = run;
  const failed = count(results, "failed");
  console.log(`\n${count(results, "passed")} passed, ${failed} failed, ${count(results, "flaky")} flaky.`);
  if (failed === 0) console.log("No regressions against the baseline. ✅");
  else { console.log("Likely regressions:"); for (const r of results.filter((x) => x.status === "failed")) console.log(`  ❌ ${r.name}\n     ${r.error ?? ""}`); }
  if (looksWrong(results)) console.log("\nNote: most tests failed — check the app is up and reachable at that URL before trusting these as bugs.");
  process.exitCode = failed > 0 ? 1 : 0;
}

if (cmd === "learn" && arg) await learn(arg);
else if (cmd === "check" && arg) await check(arg, arg2);
else { console.log("Usage:\n  npx tsx cli.ts learn <url | sites/app.json>\n  npx tsx cli.ts check <url> [baseline.json]"); process.exitCode = 1; }
