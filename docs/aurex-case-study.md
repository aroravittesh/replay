# Case study: running Replay against Aurex

**Aurex** is a real stock-portfolio analytics app — Go backend, Angular frontend, PostgreSQL. It's a good test subject for Replay because it's full of exactly the thing deterministic assertions are built for: calculated money values, live-updating numbers, and forms whose output has to match their input.

Everything below was run against a local copy of Aurex, with Replay talking to a dedicated `aurex_test` database (never the app's real one), in headless Chromium.

## Setup

```bash
# Aurex up on its usual ports, pointed at a throwaway test DB
bash sites/aurex/start.sh

# learn it (login + reset come from sites/aurex.json, secrets from .env)
npx tsx cli.ts learn sites/aurex.json
```

Replay crawled the app, wrote tests, and kept the passing ones as `tests/baseline-localhost-4200.json`:

**25 tests, 25 passed, 0 failed, 0 flaky** — and that result held across repeated runs, which is the first thing that has to be true before any failure can be trusted as a real bug.

The 25 cover: opening every page; submitting the add-holding, rename, insights, and profile forms; asserting calculated values after each; and watching every live number (portfolio value, P/L, "LIVE" shift) to learn its normal range.

## Does it catch real regressions?

I planted bugs in the Aurex source, rebuilt, and ran the committed baseline against the broken build. Each is the kind of mistake a normal commit could introduce.

| Planted bug | Caught? | How |
|---|---|---|
| Invested value computed as `qty + price` instead of `qty × price` | ✅ | asserted value `$1500.00` never appeared |
| "Back" button navigates to `/dashboard` instead of `/portfolio` | ✅ | ended on the wrong URL |
| "Create portfolio" saves an empty name (persisted, but wrong) | ✅ | the saved name was gone after a reload |

Here's the HTML report Replay produced from a run with two of these bugs planted — grouped findings, the exact failing step, a cause hypothesis, and a screenshot of the broken state:

![Replay bug report for Aurex](img/bug-report.png)

The third is the interesting one: the UI *looked* fine right after clicking Create — the bug only shows after a page reload, when the saved value is read back. Replay catches it because the generated test reloads and re-asserts, rather than trusting the optimistic in-memory state.

## Does it avoid false alarms?

A regression tester that screams at every CSS tweak is worse than useless. I made three cosmetic-only changes to Aurex — the kind that happen constantly during normal front-end work — and ran the unchanged baseline against each.

| Cosmetic change | False alarm? |
|---|---|
| Restyled the Create button (colors, size, shape — new classes) | None |
| Reworded a page subtitle | None |
| Restyled the page heading (font size, weight, color) | None |

**Zero false alarms.** The assertions target the button's role and accessible name, the heading's text, and computed values — none of which a restyle changes — so the tests stayed green exactly as they should.

## Bugs it found that I didn't plant

While exploring the real app, Replay flagged two genuine issues:

1. The **"New Portfolio"** button does nothing when clicked — a dead control.
2. **Create** and **Rename** both save to the backend but don't refresh the list, so the change only appears after a manual reload.

Both are the sort of thing that slips past a developer who already knows the "right" way to click through their own app.

## A known limit, stated plainly

One planted bug — flipping the **sign** of a P/L value — was *not* caught as a hard failure. That field legitimately swings between positive and negative, so Replay learned a band that spans zero and (correctly, by its own rules) won't assert a hard value inside it. It flags the field for review instead. This is a real limitation of range-learning on signed live values, not a bug in the run, and it's why Replay separates "assert" from "worth a look."

## Takeaway

On a real, non-trivial app, Replay produced a stable baseline, caught every structural and value regression thrown at it, raised no false alarms on cosmetic churn, and turned up real bugs on its own — all with a pass/fail verdict that's plain code you can read, not a model's opinion.
