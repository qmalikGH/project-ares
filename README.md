# Project Ares

[![CI](https://github.com/qmalikGH/project-ares/actions/workflows/ci.yml/badge.svg)](https://github.com/qmalikGH/project-ares/actions/workflows/ci.yml)

A personal training coach that turns watch data into today's session. Every
night it pulls heart-rate variability, sleep, resting heart rate, Body Battery
and recorded activities from a Garmin watch, runs them through a set of
recovery, load and performance models, and adapts the next session of a
periodized 20-week running and strength plan. An AI coach (Claude, with tool
use) answers questions about the plan and can change it.

It is a single-user app built for my own training, running on my own data —
not a demo.

**Live:** [project-ares-ruddy.vercel.app](https://project-ares-ruddy.vercel.app) —
a public, read-only view of the real app with my real training data. Visitors
can look at everything except the settings; only the signed-in athlete can
change anything.

![Today, plan and sensors](docs/screenshots/daily-loop.png)
![Progress, AI coach and block review](docs/screenshots/analysis-and-coach.png)

<sub>Screenshots from the synthetic development seed (`npm run seed:dev`), not
real data. The UI is in German.</sub>

## What it does

- **Morning:** the watch data of the night arrive by cron. Readiness and
  training load are computed against the athlete's own baseline, and the
  planned session is adjusted if needed — shorter, easier, or swapped.
- **Training:** the evening before, the next day's run is pushed to the watch
  as a structured workout. Starting it on the watch is the only thing the
  athlete has to do; the recording is imported and matched to the plan.
- **After the block:** every four weeks a block review compares the block
  with its targets, the engine decides whether to proceed, extend, adjust or
  defer, and the AI coach writes the summary.

## How it works

```mermaid
flowchart TB
    watch["Garmin watch"] -->|"cron 05:00 UTC"| sync["Garmin sync<br/>wellness + raw activities"]
    sync --> import["Auto-import<br/>activity → planned session"]
    sync --> readiness["Readiness<br/>z-scores vs. 28-day baseline"]
    import --> load["Training load<br/>sRPE / HR zones → ACWR"]
    import --> vdot["VDOT calibration<br/>run performance"]
    plan["20-week macrocycle<br/>5 blocks, weekly plans"] --> mod["Session modulator<br/>ordered rule pipeline"]
    readiness --> mod
    load --> mod
    knee["Knee status<br/>therapy phase"] --> mod
    vdot --> plan
    mod --> today["Today screen"]
    mod -->|"cron 19:00 UTC"| push["Workout pushed<br/>to the watch"]
    coach["AI coach<br/>Claude + tools"] -->|"5 typed tools"| plan
    readiness -. context .-> coach
    load -. context .-> coach
    review["Block review<br/>every 4 weeks"] --> plan
```

The engine (`lib/coach-engine/`) is a set of pure functions: data in, decision
out, no I/O. Route handlers and cron jobs load the data, call the engine and
store the result. That keeps every rule testable on its own and every
decision explainable — each adjustment carries its reason, which the UI shows.

## The models

| Model | Inputs | Output |
|---|---|---|
| **Readiness** | HRV, sleep score, resting HR, Body Battery, subjective recovery, knee score | 0–100 score and a band (green/yellow/orange/red). Each metric is scored as a z-score against the athlete's 28-day baseline, with an asymmetric mapping: a drop below baseline costs more than a rise above it earns. |
| **Training load** | Session RPE × minutes; for unrated sessions the load from Garmin's HR-zone times | Acute (7-day) and chronic (28-day) load, ACWR rolling and EWMA. A cold-start guard marks the ratio as "baseline building" until there are 14 days of data, instead of reporting an inflated ratio. |
| **Run performance** | Calibration runs, time trials, recorded runs | VDOT (Daniels), recalibrated from real runs; all paces derive from it. |
| **Session modulator** | Planned session + the outputs above | The final session. Six rules in a fixed order: hard constraints, illness return, readiness, knee, load, therapy phase. A modulation may make a session slower or shorter, never faster — enforced after the pipeline, so a new rule cannot break it. |
| **Periodization** | Goal, available days, VDOT | 20-week macrocycle in five blocks (aerobic base → threshold intro → threshold → VO2max → peak), deload in week 4 of each block, block reviews with a transition decision. |
| **Strength progression** | Logged working sets | Training-max proposals per exercise at the end of a block; the athlete confirms each one. |
| **Nutrition** | Day type, TDEE estimate, targets | Calorie and macro targets per day type, a meal plan from templates, and the cost per day. |

## AI coach

- **Chat with context.** Each request carries the current plan, recent
  workouts and sensor data; the system prompt is cached (prompt caching), and
  every call's tokens and cost are stored.
- **Tool use, not free text.** The coach changes the plan only through five
  typed tools: `substitute_exercise`, `adjust_run_volume`,
  `set_therapy_phase`, `skip_session`, `reschedule_session`.
- **Block review.** At the end of a block the engine decides; the model
  writes the explanation from the aggregated block data and the full workout
  history of the block.
- **Optional.** With the AI coach switched off (a setting; `ENABLE_AI_COACH`
  is the default), the app makes no model call. The engine never depends on
  the model.

## Built with AI agents

The app is developed in a loop of two AI roles and one human:

1. **A coaching chat** (an LLM in the role of the training coach) reads the
   athlete's data through a token-protected export (`/api/coaching-export`)
   and writes each sprint as a brief in a GitHub issue labelled `coach`
   ([example](https://github.com/qmalikGH/project-ares/issues/28)).
2. **A coding agent** (Claude Code) implements the brief on a branch; pull
   requests reference the issue. Deviations from the brief are raised in the
   issue, not decided silently.
3. **The coach reviews** the result against the live data and closes the
   issue. Coaching decisions the chat makes between sprints go through
   `/api/coaching-update`, which validates each action and logs it.

The rules for the agent live in [`CLAUDE.md`](CLAUDE.md) — for example: check
the Vercel deployment status of a merge before calling it deployed, and never
put personal health data into issues, commits or test fixtures. Tests are the
contract: engine rules are pinned by tests, and a change that breaks one is
visible in the pull request.

## Automation

| Job | When (UTC) | What |
|---|---|---|
| `garmin-sync-daily` | 05:00 | Wellness and activities of the last days, auto-import, readiness and load |
| `block-review-check` | 06:00 | Notifies when a block has ended without a review |
| `garmin-workout-push` | 19:00 | Refreshes the plan and pushes tomorrow's run to the watch as a structured workout |

Migrations run only in production builds (`scripts/maybe-migrate.mjs`): a
preview build once ran them against the production database at the same time
as the production build, which then failed on Prisma's advisory lock.

## Public view and security

The app holds health data, so it was private by default and still is: every
route requires the session unless `PUBLIC_VIEW=1`. With the switch on, a
visitor without a session may read, through three independent layers:

1. **Edge gate** (`proxy.ts`, `lib/auth/public-view.ts`): an allowlist of exact
   paths and anchored patterns, `GET`/`HEAD` only. Settings, admin, debug and
   Garmin routes are never on it.
2. **Data layer** (`lib/auth/viewer.ts`): an API route is public only if its
   `GET` is wrapped in `publicGet()`; a test keeps the allowlist and the
   wrapped routes in step. Visitors get generic errors, no Garmin activity
   links and no sync error texts.
3. **Write lock** (`lib/auth/visitor-context.ts`, `lib/db/client.ts`): visitor
   requests run in an `AsyncLocalStorage` context in which a Prisma extension
   refuses every write and raw query, and the Garmin and Anthropic clients
   refuse to start — so a read path that accidentally writes fails closed.
   An integration test against Postgres covers writes inside transactions.

Data pages send `noindex`; only the landing page is indexable.

The legal notice and privacy policy (`/impressum`) are public with or without
the switch. They read the operator's name, address and email from
`IMPRINT_NAME`, `IMPRINT_ADDRESS` and `IMPRINT_EMAIL` at build time, so none of
it is in the repository; a production build fails when one is missing.

## Tech stack

Next.js 16 (App Router) · React 19 · TypeScript · PostgreSQL (Neon) with
Prisma 6 · Tailwind CSS 4 · Recharts · Anthropic API · `garmin-connect` ·
Vercel (hosting and cron) · Vitest · GitHub Actions

## Tests and CI

About 1,800 tests (Vitest) — most of them on the pure engine functions — plus
an integration test of the read-only view against Postgres. CI
(`.github/workflows/ci.yml`) runs lint, type check, the migrations and the
synthetic seed against a throwaway Postgres, the tests, and the production
build.

```bash
npm run lint && npm run typecheck && npm test
```

## Run it locally

Requirements: Node.js 22 and a local PostgreSQL 16.

```bash
cp .env.example .env.local
```

Fill in `AUTH_SECRET` and `AUTH_PASSWORD_HASH` (instructions in the file). The
database URLs must point at your local Postgres: the seed refuses any other
host.

```bash
npm ci
```

```bash
npx prisma migrate deploy
```

```bash
npm run seed:dev
```

```bash
npm run dev
```

Sign in at <http://localhost:3000> with the password behind
`AUTH_PASSWORD_HASH`. The seed creates an invented athlete with eleven weeks of
plan history plus four weeks of base running before it: watch data, recorded
runs, strength logs, block reviews and coach conversations, all generated from
a fixed random seed and written through the same code paths production uses.
Set `PUBLIC_VIEW=1` to see the visitor view in a private window. Garmin and
the AI coach stay off without credentials.

## Project layout

```text
app/                 pages (app/(app)/*) and route handlers (app/api/*)
lib/coach-engine/    the training engine — pure functions
lib/garmin/          sync, raw activity store, auto-import, workout push
lib/ai-coach/        Anthropic client, prompts, tools
lib/auth/            session, public view, visitor write lock
lib/db/              Prisma client and queries
lib/dev-seed/        generators for the synthetic seed
prisma/              schema and migrations
scripts/             seed and operations scripts
tests/               Vitest suites, mirroring lib/
```

[`PRODUCT.md`](PRODUCT.md) and [`DESIGN.md`](DESIGN.md) describe the product
and the design system.

## Limitations

- Single athlete by design: one owner account, no sign-up.
- Garmin access uses an unofficial library (`garmin-connect`); Garmin changes
  can break the sync until it is adapted.
- The UI is German; code and documentation are English.
- Not medical advice. The knee and illness rules are conservative defaults
  for one athlete, not a clinical tool.
