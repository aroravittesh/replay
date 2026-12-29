import { chromium, type Browser, type Locator, type Page } from "playwright";
import { mkdir, readFile, writeFile } from "node:fs/promises";

type Role = Parameters<Page["getByRole"]>[0];

type Target =
  | { role: Role; name: string }
  | { label: string }
  | { placeholder: string }
  | { css: string };

type Step =
  | { action: "goto"; path: string }
  | { action: "fill"; target: Target; value: string }
  | { action: "click"; target: Target }
  | { action: "expectText"; text: string }
  | { action: "expectUrl"; contains: string };

type Test = { name: string; steps: Step[] };
type Suite = { baseUrl: string; tests: Test[] };

type Result = {
  name: string;
  status: "passed" | "failed" | "flaky";
  durationMs: number;
  failedStep: number | null;
  error: string | null;
  url: string;
  screenshot: string | null;
  consoleErrors: string[];
  steps: string[];
};

const TIMEOUT = 5000;

function find(page: Page, t: Target): Locator {
  if ("role" in t) return page.getByRole(t.role, { name: t.name, exact: true });
  if ("label" in t) return page.getByLabel(t.label, { exact: true });
  if ("placeholder" in t) return page.getByPlaceholder(t.placeholder, { exact: true });
  return page.locator(t.css);
}

// Human-readable steps, so a failure doubles as reproduction steps
function describe(step: Step): string {
  switch (step.action) {
    case "goto": return `Go to ${step.path}`;
    case "fill": return `Fill ${Object.values(step.target).join(" ")} with "${step.value}"`;
    case "click": return `Click ${Object.values(step.target).join(" ")}`;
    case "expectText": return `Expect to see "${step.text}"`;
    case "expectUrl": return `Expect URL to contain "${step.contains}"`;
  }
}

async function runStep(page: Page, step: Step, baseUrl: string): Promise<void> {
  switch (step.action) {
    case "goto":
      await page.goto(new URL(step.path, baseUrl).href, { timeout: 15000, waitUntil: "domcontentloaded" });
      return;
    case "fill":
      await find(page, step.target).fill(step.value);
      return;
    case "click":
      await find(page, step.target).click();
      return;
    case "expectText":
      await page.getByText(step.text).filter({ visible: true }).first().waitFor({ state: "visible" });
      return;
    case "expectUrl":
      await page.waitForURL((u) => u.href.includes(step.contains), { timeout: TIMEOUT });
      return;
    default:
      throw new Error(`Unknown action: ${JSON.stringify(step)}`);
  }
}

async function runTest(browser: Browser, test: Test, baseUrl: string, id: number): Promise<Result> {
  // A new context means no cookies or cart left over from the previous test
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(TIMEOUT);

  const consoleErrors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => consoleErrors.push(e.message));

  const result: Result = {
    name: test.name, status: "passed", durationMs: 0, failedStep: null, error: null,
    url: "", screenshot: null, consoleErrors, steps: test.steps.map(describe),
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
      break;
    }
  }

  result.durationMs = Date.now() - startedAt;
  result.url = page.url();
  await context.close();
  return result;
}

const file = process.argv[2] ?? "tests/saucedemo.json";
const suite: Suite = JSON.parse(await readFile(file, "utf8"));
await mkdir("output", { recursive: true });

const browser = await chromium.launch({ headless: false });
const results: Result[] = [];

try {
    for (const [i, test] of suite.tests.entries()) {
      let r = await runTest(browser, test, suite.baseUrl, i + 1);
  
      // Try a failure once more. If it passes now, it's flaky rather than broken
      if (r.status === "failed") {
        const retry = await runTest(browser, test, suite.baseUrl, i + 1);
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
      }
    }
  } finally {
    await browser.close();
  }
  
  await writeFile("output/results.json", JSON.stringify(results, null, 2));
  
  const count = (s: Result["status"]) => results.filter((r) => r.status === s).length;
  console.log(`\n${count("passed")} passed, ${count("failed")} failed, ${count("flaky")} flaky. Saved to output/results.json`);
  process.exitCode = count("failed") > 0 ? 1 : 0;
