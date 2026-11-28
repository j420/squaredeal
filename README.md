# Square Deal

Square Deal is a Chrome extension that crash-tests a subscription checkout before you pay. You open a
checkout page and tell it what you want, for example "I don't want to pay anything" or "I need access
until 2 December". It reads the page on your device and models what the offer commits you to. Then it
shows you a **Crash Test**: the concrete case where the offer goes against what you asked for. For
example, "if cancellation only counts once it has been processed and processing takes 24 hours or
longer, the modeled total is $119.88". It also shows an **exit plan**, such as the latest moment a
cancellation request still works in every modeled case. Each figure comes with the exact sentence from
the page that it rests on. On your click, **Show on page** selects and scrolls to that sentence on the
page when it can be found exactly once (F25, read-only; limits below). If something is missing or
unclear, Square Deal says so. It does not guess.

Square Deal does not buy, cancel or submit anything. Its results describe a model built from the page
text and stated assumptions. They are not legal advice, not a merchant guarantee and not a
recommendation to buy.

> **Project status: hackathon work in progress.** Large parts are built and tested in CI, in rules-only
> mode, and most features are PARTIAL. What has **not** been run:
>
> - **Real Gemini Nano: NOT RUN** (G0b, needs the owner's hardware).
> - **Real Firebase AI Logic cloud response: NOT RUN** (G0c IN_PROGRESS: the owner's Firebase project exists and AI Logic is enabled; one synthetic request sent without an App Check token was rejected with HTTP 401, so enforcement is on; no request has reached the model yet).
> - **Release extension build:** BLOCKED in a clean checkout (needs the owner's gitignored public Firebase web config); with that config it built and passed `pnpm verify:release` at 8f990b8 (STATUS G0c).
> - **Hosted deploy: NOT RUN** (no hosted URL yet).
>
> Every extension result shown in tests comes from deterministic rules plus the pure engine, never from
> a model. The studio's cloud steps are tested only with labelled fake generators. The studio does
> **not** send Case File (C3) payloads to the cloud: the real cloud adapter refuses them. That is a lead
> decision, and changing it needs owner approval. The test build bundles one policy pack. It is a
> **developer-authored synthetic test fixture** written with an AI coding assistant. It ships in the
> test build and the web preview only, is not cloud output and is **not owner-reviewed**.
> See [Status](#status) and [`docs/STATUS.md`](docs/STATUS.md), the only source of truth.

**Platform:** Web (Chrome): a Chrome Manifest V3 extension plus a web app (fictional store, web
preview and policy studio).

## Value proposition

- **Who it is for:** someone at a subscription checkout (a free trial, an intro price or an
  auto-renewing plan) who wants to know what they are committing to before they pay.
- **The problem:** whether a trial ends at $0 or with a full renewal charge is often decided by a
  processing-time, cutoff or effective-time clause, such as "cancellation takes effect when processing
  is complete" next to "requests are processed within 72 hours". Each sentence is easy to miss, and
  combining them against your own dates and budget is hard.
- **The outcome:** before you pay, a concrete counter-example (the modeled case that goes against the
  requirements you confirmed, with its total) and an exit plan (the latest cancellation request that
  works in every modeled case), each with the exact quote from the page. Where the page is missing
  something, Square Deal says what is missing. Today these results come from deterministic rules and
  a pure engine. The extension is built to use on-device Gemini Nano to propose facts as well, but no
  on-device run has happened yet (G0b NOT RUN).
- **Privacy:** on the extension's private path, the checkout text, your requirements and your records
  are not uploaded (CSP `connect-src 'none'`, checked by the real-Chromium egress tests). The separate
  public policy studio is built to send only allowlisted synthetic or public policy text to the cloud.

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
- **In the cloud (public).** A separate web app, the *policy studio*, is built to send only allowlisted
  synthetic or public policy text to a cloud Gemini model through Firebase AI Logic with App Check. It
  turns validated output into a reusable **test pack**: a data-only JSON file with a digest. *Current state:* no request has reached a cloud model yet (G0c IN_PROGRESS). One owner-approved synthetic request without an App Check token was rejected by App Check enforcement with HTTP 401. The studio's cloud steps are tested only with labelled fake
  generators, and without the owner's config the studio shows "Cloud not configured" and makes no request.
- **App Check.** Firebase AI Logic requires App Check. By design, the extension's `ONLY_ON_DEVICE`
  path makes no Firebase backend request: inference is meant to stay inside Chrome, and the extension
  pages run under `connect-src 'none'`, which the real-Chromium egress tests check. App Check therefore
  applies to the cloud studio, which initializes reCAPTCHA Enterprise App Check before any model call
  (`apps/web/studio/src/firebase.ts`). This is a design claim backed by the CSP and the egress tests,
  not something observed with a real on-device model (G0b NOT RUN).
- **The bridge.** A pack moves public knowledge to the private side, and no private data has to be
  uploaded. Packs are data, never code. A pack without an owner review entry is always a candidate, and
  it cannot make a result stronger on its own. *Current state:* pack building, validation and import are
  implemented and CI-tested. The extension's **test build** loads one bundled pack and runs its candidate
  tests against your confirmed intent, on the device (F01, F23). That pack is the synthetic,
  developer-authored fixture described above, scoped to the test harness's fictional shop, so none of
  its results is definite. Release builds ship no pack. The panel and the web preview can load a pack
  file you choose, always as a candidate only, but no real cloud-built pack exists yet (G0c NOT RUN), so
  the full cloud → device bridge has not been shown end to end.

## Architecture

See [`docs/architecture.md`](docs/architecture.md) (with a diagram). In short:

| Part | Path | What it does |
|---|---|---|
| Domain contracts | `packages/domain` | Money in integer minor units (BigInt), time with explicit precision and zone, evidence, facts, decisions |
| Engine | `packages/engine` | Pure commitment solver: no network, DOM, storage, clock or randomness |
| Extraction | `packages/extract` | Rules extractor, exact-quote validator, compiler, cancel-screen classifier, prompt spec, pack build/validate/import |
| Local AI | `packages/ai-local` | Guarded on-device adapter (Firebase AI Logic, `ONLY_ON_DEVICE`) |
| Cloud AI | `packages/ai-cloud` | Studio-only cloud adapter and C1/C2/C3 prompts; never imported by the extension |
| UI | `packages/ui` | Presentational components: Crash Test card, True Total, FutureLab, exit plan, Promise Tests, Consent Replay, plain-language view, provenance strip, privacy meter |
| Records | `packages/records` | Receipts, reconciliation, encrypted store, calendar (.ics) reminders, request draft, subscriptions ledger and portfolio |
| Extension | `apps/extension` | MV3 side panel, on-click content scripts (capture, selection, Show on page, one demo-store action), service worker |
| Web | `apps/web` | Fictional test store with a fictional cancel flow (`/store/`), no-install web preview (`/preview/`), policy studio with Compare and Case File views (`/studio/`) and the hybrid route on fixed synthetic fixtures (`/hybrid/`), for Firebase Hosting (not deployed) |

Boundaries are enforced by dependency-cruiser, ESLint and a post-build audit (`scripts/verify-release.mjs`).
Decisions are in [`docs/ADR/`](docs/ADR/).

## Status

Summary of the release gates in [`docs/STATUS.md`](docs/STATUS.md). Each state applies to the scope
written there. CI proof uses fake model adapters for logic only, never as inference.

| Gate | State |
|---|---|
| G0a Fail-closed privacy (container) | PARTIAL: extension pages + service worker scope pass in CI |
| G0b Real Gemini Nano (owner device) | **BLOCKED**: owner hardware run pending ([runbook](docs/owner-runbook-g0b.md)) |
| G0c Real cloud + App Check | **IN_PROGRESS**: owner Firebase project and App Check set up (enforcement observed); hosted deploy and a real in_cloud response NOT RUN ([runbook](docs/owner-runbook-g0c.md)) |
| G1 Domain + solver | PASS (CI scope) |
| G2 Private extension | IN_PROGRESS |
| G3 Public hybrid collaboration | IN_PROGRESS (no real cloud run) |
| G4 Lifecycle + redress | IN_PROGRESS |
| G5–G7 | NOT_STARTED |

Of the 50 feature IDs, STATUS records **6 PASS** at their stated hackathon (H) scope with CI proof only
(F06, F07, F09, F12, F24, F31), **39 PARTIAL**, **0 IN_PROGRESS**, **0 NOT_STARTED**
and **5 BLOCKED** (the P-tier integrations F44, F47–F50, which need external approvals). A PASS
here is scope-specific and does not mean production-ready. Known gaps are listed in
[`docs/known-limitations.md`](docs/known-limitations.md).

### What works today, and how far

All of the following is CI-tested in **rules-only** mode (no model), in real Chromium unless the row
says otherwise. None of it has been run with real Gemini Nano or real cloud inference. The extension
tests open the panel as a tab on a fixture origin; the desktop Chrome side-panel flow is NOT RUN.

| Feature | STATUS | What is done | What is not done |
|---|---|---|---|
| Crash test, True Total, exit plan, FutureLab, clarifications (F01, F02, F04–F07, F09, F12, F31) | PASS or PARTIAL (H scope) | Pure engine with exact minor-unit money; conditional witnesses, breakpoints, exit plans; FutureLab operated by keyboard in real Chromium | Accepted real cloud candidate tests NOT RUN (G0c, F01); E-scope items such as amount/quantity breakpoints (F04) |
| Bundled test-pack tests (F01, F23) | PARTIAL | Test build and web preview: the panel (and the preview) runs one bundled pack's candidate tests against your confirmed intent, on the device; the baseline result is the same with or without the pack | The pack is a developer-authored synthetic fixture (AI coding assistant), **not owner-reviewed**, not cloud output; it is scoped to the test harness's fictional shop; a pack file can be loaded as a candidate, but no real cloud-built pack exists (G0c) |
| Option search (F13) | PARTIAL (H slice) | The panel and preview run the engine's option search; if the engine's candidate cap is hit, a visible note names the options not compared; discount/promo wording makes that option's price unknown (fails closed, no recommendation) | No capture (real pages or the fictional store) can prove a complete option list, so "Switch to <option>" is never suggested; discounted prices themselves are not modelled |
| Promise Tests (F03) | PARTIAL | Exact "cancel anytime" wording for the selected plan, tested at three cancellation times (hold / fail / unknown, each with quotes), in the **web preview and the extension panel**: stream-monthly-b → Holds ×3, stream-monthly-c → Holds, Holds, Fails | A small reviewed set of English rewordings of "cancel anytime" (for example "Cancel whenever you like") is tested as the same promise; other paraphrases are skipped on purpose; region/audience/review words outside the built-in lists still pass |
| Consent Replay (F14) | PARTIAL (E slice) | **Web preview and extension panel**: "Choose for yourself, with nothing preselected" lists options and add-ons unticked with the page's quotes, then states neutrally whether your choice matches what the page had selected | The "could not be read" path is unit-tested only |
| Honest View (F30) | PARTIAL (H slice) | A plain-language restatement only when every word of the cited quotes is accounted for; otherwise the quote alone with a doubt line | English lists only; add-on fields not restated; on-device explanation (N5) not built |
| Show on page (F25) | PARTIAL | Web preview (CSS Custom Highlight, no DOM writes) and extension (sets the page selection and scrolls, no DOM writes), only for a unique exact match of the quote | Not exercised in Chrome's side panel; the merchant page can observe the selection and scroll |
| Before You Pay (F35) | PARTIAL | Three statements, cost and unknowns asserted in real Chromium; a listener audit shows the capture registers no click/submit/key/pointer listeners | Scope: the capture path only |
| Evidence Hunter (F08) | PARTIAL | You select a sentence on the same site, preview it and confirm; it is used only if it is clearly in scope for the checkout plan, and every refusal says why | `title=` tooltips, emoji badges and scope text outside the read window are not read (refused); the on-device model assist is NOT RUN |
| Drift Watch (F34, with F16) | PARTIAL | Re-checks a saved record's page: same renewal amount and billing period → consistent; different → change detected, with both quotes | Page text only; email/receipt sources (F49) not started; ad/confirmation comparison (F16 E scope) not started |
| Disarm (F32) | PARTIAL | Unticks **one optional add-on on the fictional demo store only**, after a preview and your confirmation; checks the page revision and verifies the new total; Undo | Only the demo origin and `/store/` path; style changes made through the CSSOM are not seen; the "optional" classifier is heuristic; never clicks Buy or submits |
| Escape Hatch (F36) | PARTIAL (E slice) | Extension, on the store's fictional 5-screen cancel flow: says what the screen appears to be, with the quote; no link, no step count, no page action; adds a record event only on your explicit click, as your report | English allowlist: most real merchants' wording reads as unknown and the panel asks you; on-device classification (N7) NOT RUN |
| My Subscriptions and portfolio (F38, F46) | PARTIAL (E slice) | Mounted in the extension panel over the in-memory record store; real-Chromium e2e with zero egress | **No persistence** (memory only) |
| Cross-merchant compare (F45) | PARTIAL (E slice) | Pure ranking within one comparable class; **public studio "Compare offers" view on fictional synthetic offers only** | Saved private offers in the extension not built; hosted deploy NOT RUN |
| Case File (F37) | PARTIAL | Public studio "Case File (synthetic)": shows the exact C3 payload for two fictional cases; Approve freezes it; drafts are fixed templates filled with approved facts, never model-written text | **The real cloud adapter refuses C3 sends** (lead decision; owner approval needed); real C3 NOT RUN (G0c) |
| Privacy meter, source badge, offline (F39, F40, F26) | PARTIAL | The meter counts CSP network-directive blocks and hardening refusals, for this panel only; non-on-device results are discarded (mocked-SDK logic tests); an offline re-check gives the same outcome, rules-only; the panel shows the pack's built date, valid-until or out-of-date label | Real Nano figures and real Nano offline NOT RUN (G0b); no persisted pack cache |
| Records, reminders, request draft (F17, F18, F20, F33, F42) | PARTIAL | Receipts, reconciliation, calendar (.ics) file, local request draft | **Records are kept in memory only**; the encrypted store stays off until the owner's desktop Chrome restart test (NOT RUN) |

Disclosure Score (F41) is PARTIAL: a measured-only Prominence card compares the renewal terms with the headline price using the sizes and colours the page's styles declare (labelled as such, with "not measured" for known CSS tricks). The image-based check is not built.

## Quick start (developers)

Requirements: Node 22 (`>=22.12 <23`; CI and `.nvmrc` use 22.23.5) and pnpm 10.28.0
(`corepack enable` picks it up from `package.json`).

```sh
pnpm install --frozen-lockfile
pnpm build
```

`pnpm build` builds the extension variants and the web app:

- `apps/extension/dist/test/`: the **test build**. It has the same code and CSP as a release, plus
  developer test pages such as the owner's Nano harness, and the bundled synthetic fixture pack. Its
  name in Chrome is "Square Deal (TEST BUILD — not for release)".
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

Then open `/store/`, `/preview/`, `/studio/` or `/hybrid/` at the address Vite prints. The Vite dev server does not
apply the hosting headers from `firebase.json`. The studio shows "Cloud not
configured" until the owner provides a Firebase config (see [`docs/owner-runbook-g0c.md`](docs/owner-runbook-g0c.md)).
`/hybrid/` shows "Not configured" in the same case. In that state no cloud request is possible and no AI output is shown.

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
| `pnpm test:e2e` | Build + Playwright e2e, records-browser, studio and hybrid projects |
| `pnpm build` / `pnpm build:release` | Extension variants + web / release build only |
| `pnpm verify:release` | Post-build audit (CSP, manifest allowlist, bundle marker scan, `THIRD_PARTY_NOTICES.txt` regenerated and compared byte for byte) |

Playwright needs its Chromium: `npx playwright install chromium`.

`pnpm eval:real` does not run any model. It prints the owner-run procedures
(`scripts/eval-real-instructions.mjs`). Real on-device evaluation is the owner-run harness in
[`docs/owner-runbook-g0b.md`](docs/owner-runbook-g0b.md), and real cloud evaluation is in
[`docs/owner-runbook-g0c.md`](docs/owner-runbook-g0c.md). Both are NOT RUN.

The latest full run, in a clean worktree at `0d814e8` (all Wave-8 packages and WP3 merged; CI with fake adapters / mocked SDK only, NOT real inference): vitest 2830 passed + 3 expected fail (declared F28 KNOWN GAP `it.fails`), property 69/69, Playwright 663 passed / 0 failed / 0 flaky (the only ✘ are the 2 declared F28 KNOWN GAP `test.fail` tests: the $5.00 free-edit amount is not modelled yet), security 21/21; the release build is BLOCKED in a clean worktree because the owner's gitignored Firebase config is absent. An earlier intermittent browser failure was traced to three tests, and each was root-caused and fixed (STATUS, F03 row). STATUS also records a misreported
run: the F36 run at `ffff00b` had 1 Playwright failure but was reported as clean; it was corrected and
re-verified at `813c7a6`. These are CI results with fake model adapters where AI is involved. They are
not inference results. GitHub Actions CI is configured, but its runs so far ended in startup_failure before any job ran, so no GitHub CI result exists.

## Privacy model

Full statement: [`docs/privacy-statement.md`](docs/privacy-statement.md). Threat model:
[`docs/privacy-threat-model.md`](docs/privacy-threat-model.md).

- The extension reads a page only when you click (**Check this page**, **Check this page again for changes** in Drift Watch, **Use selected text** for a
  selection, or **Read this screen** in the Escape Hatch). It reads visible text and control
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
- The extension writes to a page in one case only: Disarm can untick one optional add-on on the
  fictional demo store, after you preview and confirm it. It never clicks Buy or submits a form.
  **Show on page** (on your click) sets the page's text selection and scrolls, with no DOM writes; the
  page can observe that selection and scroll (threat model T16).
- The extension has no cloud adapter: `packages/ai-cloud` and the Firebase App Check, Analytics,
  Installations and Remote Config modules are banned from `apps/extension` by dependency-cruiser and
  by the post-build scan.
- No telemetry or analytics. The panel keeps records in memory only for now. The Escape Hatch adds a
  record event only when you click, and records it as your own report.
- Scope limits: these tests ran in a container without a usable on-device model. Real-device runs
  (G0b) are still pending, and some channels are outside the harness (DNS, QUIC/DoH). See the threat model.

## AI-assisted development

Square Deal was built with **Claude Code** (Anthropic) as the development tool. The owner provided the
specification kit (`CLAUDE.md`, `docs/IMPLEMENTATION_PLAN.md`, `docs/FEATURES.md`, `docs/BUILD_PROMPTS.md`).
Claude Code worked in parallel agent "lanes", each limited to its own paths (see [`docs/LANES.md`](docs/LANES.md)
and the lane reports in [`docs/lanes/`](docs/lanes/)). An integration session merged the lanes after
independent review rounds. Claude is not part of the product's runtime: all runtime AI goes through
Firebase AI Logic. The bundled test pack's content was also written with Claude Code; it is labelled
`developer-authored` and is not model output from the product. Every claim in this README comes from
[`docs/STATUS.md`](docs/STATUS.md) and the repository's tests.

## Licence

Apache License 2.0. See [`LICENSE`](LICENSE) and [`NOTICE`](NOTICE). Copyright 2026 The Square Deal authors.
The hackathon rules say "Although Apache is preferred, any open source license can be used."
The licences of the open-source packages bundled into each build are listed in
`THIRD_PARTY_NOTICES.txt`, which `pnpm build` writes into every extension and web output and
`pnpm verify:release` checks.
All merchants, prices and policies in this repository are fictional.
