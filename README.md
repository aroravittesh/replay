# Replay

**Replay explores a web app, writes its own end-to-end tests, and then tells you — deterministically — when a new build breaks one of them.**

Most "AI testing" tools ask a language model to look at a page and decide whether it's correct. That makes them unpredictable: the same screen can pass today and fail tomorrow because the model felt differently. Replay splits the job in two:

- **The LLM decides _what_ is worth testing** — which flows exist, which numbers matter, what a form is supposed to do. It runs once, up front.
- **Plain, deterministic code decides _pass or fail_** — exact text, exact values, exact navigation. Every run after that is just code. No model in the hot path, so a green run means green for a reason you can read.

That line — AI for discovery, deterministic assertions for the verdict — is the whole point of the project.

## What it does

1. **Explore** — crawls the app (BFS, grouped by URL pattern so `/product/:id` is visited once), logs in if you give it credentials, finds pages, forms, buttons, headings, and the live numbers on each screen.
2. **Generate** — asks the model to turn that map into concrete tests: open each page, submit each form with sensible values, assert the results. It also learns the normal range of every live number so a ticking price isn't mistaken for a bug.
3. **Baseline** — runs the tests against the app as it is now and keeps the ones that pass. That set becomes `tests/baseline-<host>.json` — one file you commit.
4. **Check** — re-runs the baseline against any other copy of the app (a new release, a PR preview) and reports exactly what changed.

## Quickstart

```bash
# 1. one-time: a Postgres for Replay's own run history
docker compose up -d db

# 2. learn an app you own (local or deployed) and save a baseline
npx tsx cli.ts learn http://localhost:4200

# 3. check another copy of it (e.g. a release candidate)
npx tsx cli.ts check https://staging.example.com
```

`learn` takes either a URL or a site file (`sites/<app>.json`) when the app needs a login or a database reset — see [`sites/aurex.json`](sites/aurex.json) for a real example.

### Run the whole thing with one command

```bash
OPENAI_API_KEY=sk-... docker compose --profile app up --build
```

That builds the image (browser included), starts Postgres, the API, the worker, and the dashboard on **http://localhost:4000**. Apps running on your host are reachable from inside as `http://host.docker.internal:<port>`.

## In CI: comment on every pull request

Commit a baseline, point [`.github/workflows/replay.yml`](.github/workflows/replay.yml) at your preview URL (repo variable `PREVIEW_URL`), and Replay runs on each PR and leaves a comment. Clean:

> ### 🔁 Replay QA — 25 passed, 0 failed
> No regressions found against the baseline. ✅

When something breaks, the comment names the flow and the exact step that failed:

> ### 🔁 Replay QA — 23 passed, 2 failed
> <details><summary>❌ Numbers after sending the form on …/holdings</summary>
>
> 1. Go to …/holdings
> 2. Click button **+ Add Holding**
> 3. Fill AAPL with "AAPL"
> 4. Choose "Stock" in assetType
> 5. Fill quantity with "3"
> 6. Fill price with "12"
> 7. Click button **Add Holding**
> 8. Expect to see "12.00"
> 9. Expect to see "$36.00"  ← timed out
> </details>

The check is deterministic (no model call), so CI stays fast and the result is reproducible.

## The trust model

Replay is meant to run against apps you own, and it's built so that pointing it at one can't leak or wreck anything:

- **Secrets never touch a test.** Logins and reset tokens live in `.env` as `$NAME` placeholders. The explorer and generator only ever see the placeholder; the real value is substituted at run time and is never written into a test file, a baseline, or the database. Replay's own `OPENAI_*`, `DATABASE_*`, `REPLAY_*`, and `PG*` variables can never be typed into a page.
- **Reads before it writes.** Exploration is read-first; anything risky (delete, pay, sign out) is skipped unless you explicitly allow it per-site.
- **The reset is fenced in.** A site's reset SQL refuses to run against anything but its dedicated test database (see [`sites/aurex/reset.sql`](sites/aurex/reset.sql)), and the one-command starter refuses to boot if the app's real ports are already taken — so it can never run against a production database by accident.

## How well it works

Measured against a real app (a Go + Angular + Postgres portfolio tracker). Full write-up: **[docs/aurex-case-study.md](docs/aurex-case-study.md)**.

- **Clean baseline:** 25 tests, stable at 25 passed / 0 failed / 0 flaky across repeated runs.
- **Catches real regressions:** planted bugs (a wrong calculation, a mis-wired navigation, a save that silently drops its input) — all caught, each with a readable repro.
- **Doesn't cry wolf:** restyling a button, rewording copy, and restructuring markup produced **zero** false alarms, because assertions target roles, text, and values rather than brittle CSS paths.
- It also surfaced two genuine bugs in the app under test (a dead "New Portfolio" button; create/rename saving without refreshing the view).

## Honest limits

- A number that legitimately swings across a wide band (e.g. a P/L that moves between positive and negative) can hide a sign-flip bug inside that band. Replay flags such fields for review rather than asserting a hard value.
- First-run coverage depends on what the crawler can reach; flows behind multi-step state or heavy auth may need a hand-written entry in the site file.
- It tests behavior and values, not visual appearance — a layout that's ugly but functionally correct will pass.

## Layout

```
engine/     explore, generate, run, report  (the core; no server needed)
cli.ts      learn / check
server/     API + worker + Postgres queue (run history, dashboard backend)
web/        React dashboard
sites/      per-app config (login, reset, allow-list)
scripts/    ci-check.ts (PR comment), measure-aurex.sh (self-test harness)
```

## Status

Portfolio project, actively built. The architecture is designed to scale toward a real product — a team could point it at their own staging environment, commit the baseline, and get PR-level regression checks without hand-writing a single test — but it's run only against apps I own or have permission to test. Please do the same.
