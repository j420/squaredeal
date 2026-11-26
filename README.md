# Square Deal

Square Deal is a Chrome extension that crash-tests a subscription checkout before you pay. You open a
checkout page and tell it what you want, for example "I don't want to pay anything" or "I need access
until 2 December". It reads the page on your device and models what the offer commits you to. Then it
shows you a **Crash Test**: the concrete case where the offer goes against what you asked for. For
example, "if cancellation only counts once it has been processed and processing takes 24 hours or
longer, the modeled total is $119.88". It also shows an **exit plan**, such as the latest moment a
cancellation request still works in every modeled case. Each figure comes with the exact sentence from
the page that it rests on. The quotes are listed in the panel; highlighting them on the page itself is
not built yet (F25). If something is missing or unclear, Square Deal says so. It does not guess.

Square Deal does not buy, cancel or submit anything. Its results describe a model built from the page
text and stated assumptions. They are not legal advice, not a merchant guarantee and not a
recommendation to buy.

> **Project status: hackathon work in progress.** Large parts are built and tested in CI, in rules-only
> mode, and most features are PARTIAL. What has **not** been run:
>
> - **Real Gemini Nano: NOT RUN** (G0b, needs the owner's hardware).
> - **Real Firebase AI Logic cloud + App Check: NOT RUN** (G0c, needs the owner's Firebase project).
> - **Release extension build: BLOCKED** (needs the owner's public Firebase web config).
> - **Hosted deploy: NOT RUN** (no hosted URL yet).
>
> Every extension result shown in tests comes from deterministic rules plus the pure engine, never from
> a model. The studio's cloud steps are tested only with labelled fake generators.
> See [Status](#status) and [`docs/STATUS.md`](docs/STATUS.md), the only source of truth.

## Why hybrid AI

Checkout text, your intent and your receipts are private. Policy documents and generic test ideas are
not. Square Deal keeps the two apart:

- **On your device (private).** The extension reads only the checkout tab you choose, when you click.
  It is designed to use Chrome's built-in Gemini Nano through Firebase AI Logic in `ONLY_ON_DEVICE` mode
  to propose facts from the page. A guard checks the on-device model is usable *before* the model is
  created. If it isn't, the extension falls back to deterministic rules. It never falls back to the
  cloud. A pure, deterministic engine (no AI) then computes every outcome from validated facts.
  *Current state:* the on-device path has never run on a real model (G0b NOT RUN), so everything the
  extension has shown so far is **rules-only**.
- **In the cloud (public).** A separate web app, the *policy studio*, sends only allowlisted synthetic or
  public policy text to a cloud Gemini model through Firebase AI Logic with App Check. It turns validated
  output into a reusable **test pack**: a data-only JSON file with a digest. *Current state:* no real
  cloud call has been made (G0c NOT RUN). The studio's cloud steps are tested only with labelled fake
  generators, and without the owner's config the studio shows "Cloud not configured" and makes no request.
- **The bridge.** A pack moves public knowledge to the private side, and no private data has to be
  uploaded. Packs are data, never code. An imported pack is always an unreviewed candidate, and it
  cannot make a result stronger on its own. *Current state:* pack building, validation and import are
  implemented and CI-tested, but the extension panel does not load packs yet.

## Architecture

See [`docs/architecture.md`](docs/architecture.md) (with a diagram). In short:

| Part | Path | What it does |
|---|---|---|
| Domain contracts | `packages/domain` | Money in integer minor units (BigInt), time with explicit precision and zone, evidence, facts, decisions |
| Engine | `packages/engine` | Pure commitment solver: no network, DOM, storage, clock or randomness |
| Extraction | `packages/extract` | Rules extractor, exact-quote validator, compiler, prompt spec, pack build/validate/import |
| Local AI | `packages/ai-local` | Guarded on-device adapter (Firebase AI Logic, `ONLY_ON_DEVICE`) |
| Cloud AI | `packages/ai-cloud` | Studio-only cloud adapter and prompts; never imported by the extension |
| UI | `packages/ui` | Presentational components: Crash Test card, True Total, FutureLab, exit plan, provenance strip, privacy meter |
| Records | `packages/records` | Receipts, reconciliation, encrypted store, calendar (.ics) reminders, request draft |
| Extension | `apps/extension` | MV3 side panel, on-click content scripts (capture, selection, one demo-store action), service worker |
| Web | `apps/web` | Fictional test store (`/store/`), no-install web preview (`/preview/`) and policy studio (`/studio/`) for Firebase Hosting (not deployed) |

Boundaries are enforced by dependency-cruiser, ESLint and a post-build audit (`scripts/verify-release.mjs`).
Decisions are in [`docs/ADR/`](docs/ADR/).

## Status

Summary of the release gates in [`docs/STATUS.md`](docs/STATUS.md). Each state applies to the scope
written there. CI proof uses fake model adapters for logic only, never as inference.

| Gate | State |
|---|---|
| G0a Fail-closed privacy (container) | PARTIAL: extension pages + service worker scope pass in CI |
| G0b Real Gemini Nano (owner device) | **BLOCKED**: owner hardware run pending ([runbook](docs/owner-runbook-g0b.md)) |
| G0c Real cloud + App Check | **BLOCKED**: owner billing/App Check decision and Firebase project pending ([runbook](docs/owner-runbook-g0c.md)) |
| G1 Domain + solver | PASS (CI scope) |
| G2 Private extension | IN_PROGRESS |
| G3 Public hybrid collaboration | IN_PROGRESS (no real cloud run) |
| G4 Lifecycle + redress | IN_PROGRESS |
| G5–G7 | NOT_STARTED |

Of the 50 feature IDs, STATUS records **6 PASS** at their stated hackathon (H) scope with CI proof only
(F06, F07, F09, F12, F24, F31), **32 PARTIAL**, **4 IN_PROGRESS**, **3 NOT_STARTED** and **5 BLOCKED**
(the P-tier integrations F44, F47–F50, which need external approvals). A PASS here is scope-specific
and does not mean production-ready. Known gaps are listed in
[`docs/known-limitations.md`](docs/known-limitations.md).

### What works today, and how far

All of the following is CI-tested in real Chromium in **rules-only** mode (no model). None of it has been
run with real Gemini Nano or real cloud inference.

| Feature | STATUS | What is done | What is not done |
|---|---|---|---|
| Crash test, True Total, exit plan, FutureLab, clarifications (F01, F02, F04–F07, F09, F12, F31) | PASS or PARTIAL (H scope) | Pure engine with exact minor-unit money; conditional witnesses, breakpoints, exit plans; FutureLab operated by keyboard in real Chromium (WP4) | Cloud candidate tests are not run in the panel (F01); E-scope items such as amount/quantity breakpoints (F04) |
| Engine fixes after review | in G1 / F04 / F05 / F10 rows | Every cancelling plan now accounts for the exit fee (an unknown fee is unresolved, never $0; a fixed fee with no evidenced trigger is a 0..fee range); unknown cancel-cutoff inclusivity is reported as "unknown"; per-reading source quotes | — |
| Evidence Hunter (F08) | PARTIAL | You select a sentence on the same site, preview it and confirm; it is used only if it is clearly in scope for the checkout plan, and every refusal says why | `title=` tooltips, emoji badges and scope text outside the read window are not read (refused); the on-device model assist is NOT RUN |
| Drift Watch (F34, with F16) | PARTIAL | Re-checks a saved record's page: same renewal amount and billing period → consistent; different → change detected, with both quotes | Page text only; email/receipt sources (F49) not started; ad/confirmation comparison (F16 E scope) not started |
| Disarm (F32) | PARTIAL | Unticks **one optional add-on on the fictional demo store only**, after a preview and your confirmation; checks the page revision and verifies the new total; Undo | Only the demo origin and `/store/` path; style changes made through the CSSOM are not seen; the "optional" classifier is heuristic; never clicks Buy or submits |
| Promise Tests (F03) | PARTIAL | Tests exact "cancel anytime" wording for the selected plan at three cancellation times (hold / fail / unknown, each with quotes) | **Web preview only**: not mounted in the extension panel; region/audience/review words outside the built-in lists still pass |
| Subscriptions ledger and portfolio (F38, F46) | PARTIAL (E slice) | Pure ledger and portfolio logic with unit and property tests; ledger component tested in jsdom | **Not mounted in the extension panel**; no real-browser run; persistent storage off |
| Cross-merchant compare (F45) | PARTIAL (E slice) | Pure ranking within one comparable class; **public studio "Compare offers" view on fictional synthetic offers only** | Saved private offers in the extension not built; hosted deploy NOT RUN |
| Real-browser evidence for F02, F06, F11, F12 (WP4) | recorded in those rows | Keyboard FutureLab; next question changes after an answer; two intents on one capture give different results with zero storage writes; meal-kit conflict rows and an honest one-time "Matches" | Desktop Chrome side panel (vs a panel tab) NOT RUN |
| Records, reminders, request draft (F17, F18, F20, F33, F37, F42) | PARTIAL | Receipts, reconciliation, calendar (.ics) file, local request draft | **Records are kept in memory only**; the encrypted store stays off until the owner's desktop Chrome restart test (NOT RUN) |

## Quick start (developers)

Requirements: Node 22 (`>=22.12 <23`; CI and `.nvmrc` use 22.23.5) and pnpm 10.28.0
(`corepack enable` picks it up from `package.json`).

```sh
pnpm install --frozen-lockfile
pnpm build
```

`pnpm build` builds the extension variants and the web app:

- `apps/extension/dist/test/`: the **test build**. It has the same code and CSP as a release, plus
  developer test pages such as the owner's Nano harness. Its name in Chrome is "Square Deal (TEST BUILD — not for release)".
- `apps/extension/dist/control/`: the **control build**, with the CSP removed. It exists only so the
  security tests can prove they detect leaks. **Never load it for normal use.**
- `apps/extension/dist/release/`: the **release build**. It is BLOCKED until the owner adds the public
  Firebase web config `apps/extension/firebase.web-config.local.json` (gitignored). The build prints
  "release BLOCKED" when the file is missing.
- `apps/web/dist/`: the store, the web preview and the studio.

**Load the extension:** `chrome://extensions` → Developer mode → *Load unpacked* → choose
`apps/extension/dist/test` (or `dist/release` once it exists). Clicking the toolbar icon opens the side panel.

**Run the fictional store, web preview and studio locally:**

```sh
pnpm --filter @sd/web dev
```

Then open `/store/`, `/preview/` or `/studio/` at the address Vite prints. The Vite dev server does not
apply the hosting headers from `firebase.json`. The studio shows "Cloud not
configured" until the owner provides a Firebase config (see [`docs/owner-runbook-g0c.md`](docs/owner-runbook-g0c.md)).
In that state no cloud request is possible and no AI output is shown.

Step-by-step judge instructions: [`docs/judge-instructions.md`](docs/judge-instructions.md).

## Tests and checks

These scripts exist in `package.json`:

| Command | What it runs |
|---|---|
| `pnpm typecheck` | `tsc --noEmit` over the workspace |
| `pnpm lint` | ESLint, including network, HTML-sink and purity bans |
| `pnpm check:boundaries` | dependency-cruiser architecture rules |
| `pnpm check:secrets` | secretlint |
| `pnpm test:unit` | Vitest unit projects (incl. guard tests against the Firebase SDK's browser build) |
| `pnpm test:property` | Vitest property tests (fast-check) |
| `pnpm test:security` | Build + Playwright security project (real Chromium, egress sink, control build) |
| `pnpm test:e2e` | Build + Playwright e2e, records-browser and studio projects |
| `pnpm build` / `pnpm build:release` | Extension variants + web / release build only |
| `pnpm verify:release` | Post-build audit (CSP, manifest allowlist, bundle marker scan) |

Playwright needs its Chromium: `npx playwright install chromium`.

`pnpm eval:real` does not run any model. It prints the owner-run procedures
(`scripts/eval-real-instructions.mjs`). Real on-device evaluation is the owner-run harness in
[`docs/owner-runbook-g0b.md`](docs/owner-runbook-g0b.md), and real cloud evaluation is in
[`docs/owner-runbook-g0c.md`](docs/owner-runbook-g0c.md). Both are NOT RUN.

The last recorded full run in STATUS (commit `93fee2d`, clean worktree): unit 1259/1259, property
24/24, Playwright 373/373 on re-run. The first full Playwright run at that commit had **one intermittent
browser failure that could not be identified** (its artifacts were overwritten); it is under
investigation. These are CI results with fake model adapters where AI is involved. They are not
inference results. GitHub Actions CI is configured but has not been executed.

## Privacy model

Full statement: [`docs/privacy-statement.md`](docs/privacy-statement.md). Threat model:
[`docs/privacy-threat-model.md`](docs/privacy-threat-model.md).

- The extension reads a page only when you click (**Check this page**, or **Use selected text** for a
  selection). It reads visible text and control
  state only, never input values. Hidden text is marked suspicious, and emails, phone numbers and
  card-like numbers are redacted.
- Square Deal's extension pages and service worker run under a CSP that blocks network requests
  (`default-src 'none'; connect-src 'none'`). Window opening, tab creation, link navigation and WebRTC are
  disabled at runtime. Chrome itself may still contact Google, for example to download its built-in model.
- Automated tests in real Chromium (build container) try to send canary text from extension pages and
  the service worker through every tested channel. They also capture canary-laden pages with the
  content script. In the test build, nothing reached the local test sink. Each test has a positive
  control: the control build (CSP removed) and a deliberate content-script probe both *do* reach the
  sink, which proves the harness can see leaks.
  See [`tests/security/egress.spec.ts`](tests/security/egress.spec.ts),
  [`tests/security/content-egress.spec.ts`](tests/security/content-egress.spec.ts) and
  [`tests/e2e/panel-flow.spec.ts`](tests/e2e/panel-flow.spec.ts).
- The guard refuses before the Firebase model object is created when the on-device API is missing or
  unavailable ([`packages/ai-local/test/`](packages/ai-local/test/)).
- The extension never changes a page, with one exception: Disarm can untick one optional add-on on the
  fictional demo store, only after you preview and confirm it. It never clicks Buy or submits a form.
- The extension has no cloud adapter: `packages/ai-cloud` and the Firebase App Check, Analytics,
  Installations and Remote Config modules are banned from `apps/extension` by dependency-cruiser and
  by the post-build scan.
- No telemetry or analytics. The panel keeps records in memory only for now.
- Scope limits: these tests ran in a container without a usable on-device model. Real-device runs
  (G0b) are still pending, and some channels are outside the harness (DNS, QUIC/DoH). See the threat model.

## AI-assisted development

Square Deal was built with **Claude Code** (Anthropic) as the development tool. The owner provided the
specification kit (`CLAUDE.md`, `docs/IMPLEMENTATION_PLAN.md`, `docs/FEATURES.md`, `docs/BUILD_PROMPTS.md`).
Claude Code worked in parallel agent "lanes", each limited to its own paths (see [`docs/LANES.md`](docs/LANES.md)
and the lane reports in [`docs/lanes/`](docs/lanes/)). An integration session merged the lanes after
independent review rounds. Claude is not part of the product's runtime: all runtime AI goes through
Firebase AI Logic. Every claim in this README comes from [`docs/STATUS.md`](docs/STATUS.md) and the
repository's tests.

## Licence

Apache License 2.0. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE). Copyright 2026 The Square Deal authors.
**[OWNER: confirm the licence choice and that it meets the hackathon rules.]**
All merchants, prices and policies in this repository are fictional.
