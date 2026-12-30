import { chromium, type Browser, type Page } from "playwright";
import { mkdir } from "node:fs/promises";
import { z } from "zod";
import { describe, login, newSession, ResetName, resetter, runStep, Step, Test, type StorageState, type Vars } from "./steps.ts";

export const Suite = z.object({
  baseUrl: z.string(),
  login: z.array(Step).optional(),
  reset: ResetName.optional(),        // puts the test data back before every test
  tests: z.array(Test.extend({
    needsReview: z.boolean().optional(),
    source: z.enum(["ai", "observed"]).optional(),
    knownErrors: z.array(z.string()).optional(),   // page crashes that already happened in the baseline
  })),
});
export type Suite = z.infer<typeof Suite>;
type SuiteTest = z.infer<typeof Suite>["tests"][number];

export type Result = {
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
  browser: Browser, test: SuiteTest, baseUrl: string, id: number,
  outDir: string, state?: StorageState, vars?: Vars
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
      await runStep(page, step, baseUrl, vars);
      if (i === test.steps.length - 1) await page.waitForTimeout(100);

      // The page can look fine while its code is crashing. Compare with the baseline to spot that
      const crash = test.knownErrors && pageErrors.find((e) => !test.knownErrors!.includes(e));
      if (crash) throw new Error(`New JavaScript error: ${crash}`);
    } catch (err) {
      result.status = "failed";
      result.failedStep = i + 1;
      result.error = (err instanceof Error ? err.message : String(err)).split("\n")[0];
      result.screenshot = `${outDir}/failed-${id}.png`;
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

export type RunOptions = {
  vars?: Vars;                // values for "$NAME" in the login steps
  outDir?: string;
  headless?: boolean;
  log?: (line: string) => void;
};

export type RunOutput = { baseUrl: string; startedAt: string; results: Result[] };

export async function runSuite(suite: Suite, options: RunOptions = {}): Promise<RunOutput> {
  const { vars, outDir = "output", log = console.log } = options;
  await mkdir(outDir, { recursive: true });
  log(`Testing ${suite.baseUrl}`);

  const browser = await chromium.launch({ headless: options.headless ?? false });
  const results: Result[] = [];
  const startedAt = new Date().toISOString();

  const reset = resetter(suite.reset);
  const signIn = async () =>
    suite.login ? (await login(browser, suite.baseUrl, suite.login, vars)).state : undefined;

  try {
    await reset();
    let state = await signIn();

    for (const [i, test] of suite.tests.entries()) {
      await reset();
      let r = await runTest(browser, test, suite.baseUrl, i + 1, outDir, state, vars);

      // Try a failure once more, with a fresh login in case the session ran out.
      // If it passes now, it's flaky rather than broken
      if (r.status === "failed") {
        await reset();
        state = await signIn();
        const retry = await runTest(browser, test, suite.baseUrl, i + 1, outDir, state, vars);
        r = retry.status === "passed" ? { ...r, status: "flaky" } : retry;
      }

      results.push(r);
      const label = { passed: "PASS ", failed: "FAIL ", flaky: "FLAKY" }[r.status];
      log(`${label}  ${r.name}  (${r.durationMs}ms)`);

      if (r.status !== "passed") {
        r.steps.slice(0, r.failedStep!).forEach((s, n) => {
          log(`        ${n + 1}. ${s}${n + 1 === r.failedStep ? "   <-- failed here" : ""}`);
        });
        log(`        Error: ${r.error}`);
        log(`        Page: ${r.url}`);
        log(`        Screenshot: ${r.screenshot}`);
        if (r.needsReview) log("        Note: the AI guessed this outcome, so the test itself may be wrong");
      }
    }
  } finally {
    await browser.close();
  }

  return { baseUrl: suite.baseUrl, startedAt, results };
}

export const count = (results: Result[], status: Result["status"]) =>
  results.filter((r) => r.status === status).length;

// A bad release breaks a few things. If nearly everything fails, suspect the setup first
export const looksWrong = (results: Result[]) =>
  count(results, "failed") >= 4 && count(results, "failed") / results.length >= 0.6;

// Keep the tests that passed on a working site. A real run has now confirmed them,
// so they no longer need review
export function makeBaseline(suite: Suite, results: Result[]): Suite {
  const tests = suite.tests
    .map((t, i) => ({ ...t, needsReview: false, knownErrors: [...new Set(results[i].pageErrors)] }))
    .filter((_, i) => results[i].status === "passed");
  return { ...suite, tests };
}
