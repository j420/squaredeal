# Square Deal

Square Deal is a Chrome extension that crash-tests a subscription checkout before you pay. You open a
checkout page and tell it what you want, for example "I don't want to pay anything" or "I need access
until 2 December". It reads the page on your device and models what the offer commits you to. Then it
shows you a **Crash Test**: the concrete case where the offer goes against what you asked for. For
example, "if cancellation only counts once it has been processed and processing takes 24 hours or
longer, the modeled total is $119.88". It also shows an **exit plan**, such as the latest moment a
cancellation request still works in every modeled case. Every number links back to the exact sentence
on the page it came from. If something is missing or unclear, Square Deal says so. It does not guess.

Square Deal does not buy, cancel or submit anything. Its results describe a model built from the page
text and stated assumptions. They are not legal advice, not a merchant guarantee and not a
recommendation to buy.

> **Project status: hackathon work in progress.** Large parts are built and tested in CI, but several
> features are partial. **Real Gemini Nano inference and real cloud inference have not been run yet.**
> Both are blocked on steps only the project owner can take. See [Status](#status) and
> [`docs/STATUS.md`](docs/STATUS.md), the only source of truth.

## Why hybrid AI

Checkout text, your intent and your receipts are private. Policy documents and generic test ideas are
not. Square Deal keeps the two apart:

- **On your device (private).** The extension reads only the checkout tab you choose, when you click.
  It is designed to use Chrome's built-in Gemini Nano through Firebase AI Logic in `ONLY_ON_DEVICE` mode
  to propose facts from the page. A guard checks the on-device model is usable *before* the model is
  created. If it isn't, the extension falls back to deterministic rules. It never falls back to the
  cloud. A pure, deterministic engine (no AI) then computes every outcome from validated facts.
- **In the cloud (public).** A separate web app, the *policy studio*, sends only allowlisted synthetic or
  public policy text to a cloud Gemini model through Firebase AI Logic with App Check. It turns validated
  output into a reusable **test pack**: a data-only JSON file with a digest.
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
| Extension | `apps/extension` | MV3 side panel, content script, service worker |
| Web | `apps/web` | Fictional test store (`/store/`) and policy studio (`/studio/`) for Firebase Hosting |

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

Of the 50 feature IDs, STATUS records one PASS at hackathon scope (F24, the solver core, CI). Several are
PARTIAL or IN_PROGRESS, and the rest are NOT_STARTED. Known gaps are listed in
[`docs/known-limitations.md`](docs/known-limitations.md).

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
- `apps/web/dist/`: the store and the studio.

**Load the extension:** `chrome://extensions` → Developer mode → *Load unpacked* → choose
`apps/extension/dist/test` (or `dist/release` once it exists). Clicking the toolbar icon opens the side panel.

**Run the fictional store and studio locally:**

```sh
pnpm --filter @sd/web dev
```

Then open `/store/` (and `/studio/`) at the address Vite prints. The studio shows "Cloud not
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

`pnpm eval:real` is declared in `package.json`, but at this commit the script file it points to
(`scripts/eval-real-instructions.mjs`) is not in the repository. Real on-device evaluation is the
owner-run harness described in [`docs/owner-runbook-g0b.md`](docs/owner-runbook-g0b.md).

The last recorded full run in STATUS (commit `79e5c40`, clean checkout): unit 625/625,
property 19/19, Playwright 204/204. These are CI results with fake model adapters where AI is involved.
They are not inference results.

## Privacy model

Full statement: [`docs/privacy-statement.md`](docs/privacy-statement.md). Threat model:
[`docs/privacy-threat-model.md`](docs/privacy-threat-model.md).

- The extension reads a page only when you click **Check this page**. It reads visible text and control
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
All merchants, prices and policies in this repository are fictional.
