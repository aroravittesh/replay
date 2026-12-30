import { chromium, type Browser, type Page } from "playwright";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
import { describe, login, newSession, runStep, Step, Test, type StorageState } from "./steps.ts";

const Suite = z.object({
  baseUrl: z.string(),
  login: z.array(Step).optional(),
  tests: z.array(Test.extend({
    needsReview: z.boolean().optional(),
    knownErrors: z.array(z.string()).optional(),   // page crashes that already happened in the baseline
  })),
});
type SuiteTest = z.infer<typeof Suite>["tests"][number];

type Result = {
  name: string;
  status: "passed" | "failed" | "flaky";
  needsReview: boolean;
  durationMs: number;
  failedStep: number | null;
  error: string | null;
  url: string;
  screenshot: string | null;
  consoleErrors: string[];
  pageErrors: string[];               // uncaught JavaScript errors
  pageText: string[];                 // what the page said when the test failed
  fieldValues: Record<string, string>; // what the form really contained (never passwords)
  steps: string[];
};

// The state of the page at the moment of failure: often the best clue to the cause
async function readEvidence(page: Page): Promise<Pick<Result, "pageText" | "fieldValues">> {
  const text = (await page.locator("body").innerText()).split("\n").map((t) => t.trim()).filter(Boolean);
  const fields = await page
    .locator("input:not([type=hidden]):not([type=password]):not([type=submit]):not([type=button]), textarea")
    .evaluateAll((els) => els.map((el) => {
      const f = el as HTMLInputElement;
      return [f.labels?.[0]?.textContent?.trim() || f.getAttribute("aria-label") || f.placeholder || f.name, f.value];
    }));
  return { pageText: [...new Set(text)].slice(0, 40), fieldValues: Object.fromEntries(fields) };
}

async function runTest(
  browser: Browser, test: SuiteTest, baseUrl: string, id: number, state?: StorageState
): Promise<Result> {
  // A new session means no cart or form data left over from the previous test
  const page = await newSession(browser, baseUrl, state);

  const consoleErrors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => { consoleErrors.push(e.message); pageErrors.push(e.message.split("\n")[0]); });

  const result: Result = {
    name: test.name, status: "passed", needsReview: test.needsReview ?? false, durationMs: 0,
    failedStep: null, error: null, url: "", screenshot: null, consoleErrors, pageErrors,
    pageText: [], fieldValues: {}, steps: test.steps.map(describe),
  };
  const startedAt = Date.now();

  for (const [i, step] of test.steps.entries()) {
    try {
      await runStep(page, step, baseUrl);
      if (i === test.steps.length - 1) await page.waitForTimeout(100);

      // The page can look fine while its code is crashing. Compare with the baseline to spot that
      const crash = test.knownErrors && pageErrors.find((e) => !test.knownErrors!.includes(e));
      if (crash) throw new Error(`New JavaScript error: ${crash}`);
    } catch (err) {
      result.status = "failed";
      result.failedStep = i + 1;
      result.error = (err instanceof Error ? err.message : String(err)).split("\n")[0];
      result.screenshot = `output/failed-${id}.png`;
      await page.screenshot({ path: result.screenshot, fullPage: true }).catch(() => {
        result.screenshot = null;
      });
      Object.assign(result, await readEvidence(page).catch(() => ({})));
      break;
    }
  }

  result.durationMs = Date.now() - startedAt;
  result.url = page.url();
  await page.context().close();
  return result;
}

// Usage: run.ts <tests file> [--baseline] [--url <other copy of the site>]
// --url: run the same tests somewhere else, such as a new release
// --baseline: the site works right now, so keep the tests that pass for future comparisons
const args = process.argv.slice(2);
const baseline = args.includes("--baseline");
const urlAt = args.indexOf("--url");
const otherUrl = urlAt >= 0 ? args.splice(urlAt, 2)[1] : undefined;
if (urlAt >= 0 && !URL.canParse(otherUrl ?? "")) throw new Error("--url needs a full address, like https://staging.example.com");
const file = args.find((a) => !a.startsWith("--")) ?? "tests/saucedemo.json";
const suite = Suite.parse(JSON.parse(await readFile(file, "utf8")));
if (otherUrl) suite.baseUrl = new URL(otherUrl).origin;
console.log(`Testing ${suite.baseUrl}`);
await mkdir("output", { recursive: true });

const browser = await chromium.launch({ headless: false });
const results: Result[] = [];
const startedAt = new Date().toISOString();

const signIn = async () =>
  suite.login ? (await login(browser, suite.baseUrl, suite.login)).state : undefined;

try {
  let state = await signIn();

  for (const [i, test] of suite.tests.entries()) {
    let r = await runTest(browser, test, suite.baseUrl, i + 1, state);

    // Try a failure once more, with a fresh login in case the session ran out.
    // If it passes now, it's flaky rather than broken
    if (r.status === "failed") {
      state = await signIn();
      const retry = await runTest(browser, test, suite.baseUrl, i + 1, state);
      r = retry.status === "passed" ? { ...r, status: "flaky" } : retry;
    }

    results.push(r);
    const label = { passed: "PASS ", failed: "FAIL ", flaky: "FLAKY" }[r.status];
    console.log(`${label}  ${r.name}  (${r.durationMs}ms)`);

    if (r.status !== "passed") {
      r.steps.slice(0, r.failedStep!).forEach((s, n) => {
        console.log(`        ${n + 1}. ${s}${n + 1 === r.failedStep ? "   <-- failed here" : ""}`);
      });
      console.log(`        Error: ${r.error}`);
      console.log(`        Page: ${r.url}`);
      console.log(`        Screenshot: ${r.screenshot}`);
      if (r.needsReview) console.log("        Note: the AI guessed this outcome, so the test itself may be wrong");
    }
  }
} finally {
  await browser.close();
}

await writeFile("output/results.json", JSON.stringify({ baseUrl: suite.baseUrl, suite: file, startedAt, results }, null, 2));

const count = (s: Result["status"]) => results.filter((r) => r.status === s).length;
console.log(`\n${count("passed")} passed, ${count("failed")} failed, ${count("flaky")} flaky. Saved to output/results.json`);

// A bad release breaks a few things. If nearly everything fails, suspect the setup first
if (!baseline && count("failed") >= 4 && count("failed") / results.length >= 0.6) {
  console.log("\nWARNING: most tests failed. Before trusting these as bugs, check that the site is up,");
  console.log("the login works, and this is the same app the tests were made for.");
}

if (baseline) {
  // A real run has now confirmed these, so they no longer need review
  const tests = suite.tests
    .map((t, i) => ({ ...t, needsReview: false, knownErrors: [...new Set(results[i].pageErrors)] }))
    .filter((_, i) => results[i].status === "passed");
  if (tests.length === 0) {
    console.log("Nothing passed, so no baseline was saved.");
  } else {
    const baselineFile = `tests/baseline-${new URL(suite.baseUrl).host.replace(/[^\w.-]/g, "-")}.json`;
    await writeFile(baselineFile, JSON.stringify({ ...suite, tests }, null, 2));
    console.log(`Baseline: saved ${tests.length} passing tests to ${baselineFile}`);
    if (tests.length < results.length) console.log("Left out the rest. Check each one: it's either a bad test or a bug you already have.");
  }
}
process.exitCode = count("failed") > 0 ? 1 : 0;
