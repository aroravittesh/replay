import { chromium, type Browser, type Page } from "playwright";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
import { describe, login, newSession, runStep, Step, Test, type StorageState } from "./steps.ts";

const Suite = z.object({
  baseUrl: z.string(),
  login: z.array(Step).optional(),
  tests: z.array(Test.extend({ needsReview: z.boolean().optional() })),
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
  page.on("pageerror", (e) => consoleErrors.push(e.message));

  const result: Result = {
    name: test.name, status: "passed", needsReview: test.needsReview ?? false, durationMs: 0,
    failedStep: null, error: null, url: "", screenshot: null, consoleErrors,
    pageText: [], fieldValues: {}, steps: test.steps.map(describe),
  };
  const startedAt = Date.now();

  for (const [i, step] of test.steps.entries()) {
    try {
      await runStep(page, step, baseUrl);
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

// Usage: run.ts <tests file> [--baseline]
// --baseline: the site works right now, so keep the tests that pass for future comparisons
const args = process.argv.slice(2);
const baseline = args.includes("--baseline");
const file = args.find((a) => !a.startsWith("--")) ?? "tests/saucedemo.json";
const suite = Suite.parse(JSON.parse(await readFile(file, "utf8")));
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

if (baseline) {
  // A real run has now confirmed these, so they no longer need review
  const tests = suite.tests
    .filter((_, i) => results[i].status === "passed")
    .map((t) => ({ ...t, needsReview: false }));
  if (tests.length === 0) {
    console.log("Nothing passed, so no baseline was saved.");
  } else {
    await writeFile("tests/baseline.json", JSON.stringify({ ...suite, tests }, null, 2));
    console.log(`Baseline: saved ${tests.length} passing tests to tests/baseline.json`);
    if (tests.length < results.length) console.log("Left out the rest. Check each one: it's either a bad test or a bug you already have.");
  }
}
process.exitCode = count("failed") > 0 ? 1 : 0;
