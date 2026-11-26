# Square Deal — implementation status ledger

**Baseline:** 26 Nov 2026. Updated from actual repository evidence only. Plan of record: `docs/REVIEW_AND_PLAN.md` (approved by owner 26 Nov: commit + push at each gate). Proof type legend: **CI** = automated tests in this container (fake model adapters where AI is involved — logic only, never inference); **RR** = real runtime (real Nano / real cloud / owner desktop Chrome).

States: NOT_STARTED / IN_PROGRESS / BLOCKED / PARTIAL / PASS. A PASS is scope-specific, requires all acceptance criteria for that scope, and does not imply production approval. Record commit, actual test output, evidence paths, limitations and owner. Never invent results.

## Release gates

| Gate | State | Proof / blocker |
|---|---|---|
| G0a Fail-closed privacy (container) | PARTIAL | Extension pages + service worker scope PASS in CI (security 10/10, unit incl. SDK controls). Not met: content-script probes (no content script until G2) — per REVIEW §6 G0a list. Independent review findings H1–H3, M1–M5, L1/L5/L6 fixed; see G0a evidence. |
| G0b Real Nano (owner device) | BLOCKED | Owner hardware run pending — `docs/owner-runbook-g0b.md`. Container Chromium reports `availability()=unavailable`. |
| G0c Real cloud + App Check | BLOCKED | Owner decision ADR-0005 (billing/App Check) + Firebase project pending. |
| G1 Domain + solver | IN_PROGRESS | Engine built (65c883f) and adversarially reviewed: 4 lenses, independent brute-force reference fuzzing ~45k cases, 0 core verify/plan disagreements; 31 edge-case findings (1 critical false-SUPPORTED) fixed in f859bc9 with 65 regression tests (55 fail on pre-fix engine). unit 157/157, property 10/10 (seed 20261126), security 10/10. Re-verification of fixes running; PASS pending it. |
| G2 Private extension | NOT_STARTED | — |
| G3 Public hybrid collaboration | NOT_STARTED | — |
| G4 Lifecycle + redress | NOT_STARTED | — |
| G5 Hackathon evaluation + release | NOT_STARTED | — |
| G6 Extension complete | NOT_STARTED | — |
| G7 Production integrations | NOT_STARTED | — |

## Feature status (all 50)

| ID | Feature | State | Verified scope / proof / blocker |
|---|---|---|---|
| F01 | Consent Crash Test | NOT_STARTED | — |
| F02 | FutureLab | NOT_STARTED | — |
| F03 | Promise Tests | NOT_STARTED | — |
| F04 | Commitment Breakpoint Discovery | IN_PROGRESS | Engine side CI: oracle B 24h breakpoint with closure; per-pair breakpoints; nonmonotone → no global claim. UI pending. |
| F05 | Financial Uncertainty Mapping | IN_PROGRESS | Engine side CI: grouped outcomes, ranges only for exhaustive bounded spaces. UI pending. |
| F06 | Minimum Clarification Engine | IN_PROGRESS | Engine side CI: lexicographic ranking keys, template questions, shared step budget. UI pending. |
| F07 | Exit Before Entry | IN_PROGRESS | Engine side CI: oracle C (latest r = S+96h−1s; equality fails), on_request → NO_SUPPORTED_PLAN, unknown access → UNRESOLVED. UI pending. |
| F08 | Evidence Hunter | NOT_STARTED | — |
| F09 | Decision Rescue | IN_PROGRESS | Engine side CI: plans never relax budget; ties reported; mandatory add-ons never dropped. UI pending. |
| F10 | Reversibility Map | IN_PROGRESS | Engine side CI (E feature, early): $130/$180/$240 under explicit assumptions; unevidenced rounding → range. |
| F11 | Private Consumer Digital Twin | NOT_STARTED | — |
| F12 | Intent Matching Engine | IN_PROGRESS | Engine side CI: oracle A (no inspected match; $30 budget → one-time SAT; optionsComplete false → UNRESOLVED). UI pending. |
| F13 | Offer Configuration Optimizer | IN_PROGRESS | Engine side CI: option search only with optionsComplete; unknown optionality blocks recommendation. UI/F32 pending. |
| F14 | Consent Replay | NOT_STARTED | — |
| F15 | Consent Reconciliation | IN_PROGRESS | Engine side CI: reconcileExpectations uses relevant worlds and complete coverage only. UI pending. |
| F16 | Promise Differential | NOT_STARTED | — |
| F17 | Living Receipt | NOT_STARTED | — |
| F18 | Expected-vs-Actual Reconciliation | NOT_STARTED | — |
| F19 | Continuous Commitment Verification | IN_PROGRESS | Panel controller CI (7b77886): revision change → STALE / interrupted; out-of-order results discarded. Capture lane (C) merge pending. |
| F20 | Evidence Review Engine | NOT_STARTED | — |
| F21 | Private Policy Engine | IN_PROGRESS | Local half: guarded adapter + fail-closed proven (CI). Real local call (RR G0b) and cloud half (G0c/G3) not done. |
| F22 | Adversarial Test Generator | NOT_STARTED | — |
| F23 | Reusable Intelligence Packs | NOT_STARTED | — |
| F24 | Personal Commitment Solver | PARTIAL | CI (pure, synthetic): oracle A, A′, B, C, F10, F31 exact; properties I1–I8 + Z1; caps/conflict/unsupported/zone never SUPPORTED. Pending: fix re-verification; case D lives in records (G4). |
| F25 | Evidence Graph | NOT_STARTED | — |
| F26 | Offline Intelligence | NOT_STARTED | — |
| F27 | Privacy Firewall | PARTIAL | CI PASS for extension pages + SW: missing API, unavailable, raw-SDK fallthrough blocked by CSP, 9 CSP-governed channels, navigation + WebRTC disabled by runtime hardening, control build leaks all 12 TCP channels + UDP STUN (`tests/security/egress.spec.ts`). Not yet: content-script capture canaries (G2), failed-init/offline/timeout on real Nano (G0b RR). |
| F28 | Checkout Mutation Lab | NOT_STARTED | — |
| F29 | Scan | NOT_STARTED | — |
| F30 | Honest View | NOT_STARTED | — |
| F31 | True Total | IN_PROGRESS | Engine side CI: 999+2×2999=6997, unknown tax → unknown, currency mismatch rejected, minimum includes exit exposure. UI pending (lane E merge). |
| F32 | Disarm | NOT_STARTED | — |
| F33 | Promise Receipt | NOT_STARTED | — |
| F34 | Drift Watch | NOT_STARTED | — |
| F35 | Before You Pay | NOT_STARTED | — |
| F36 | Escape Hatch | NOT_STARTED | — |
| F37 | Case File | NOT_STARTED | — |
| F38 | My Subscriptions | NOT_STARTED | — |
| F39 | Live Privacy Meter | IN_PROGRESS | Content-free event log + panel counts (CI: no canary in events). No real-run figures yet. |
| F40 | Inference Source Badge | IN_PROGRESS | Source read from SDK `inferenceSource`; non-`on_device` results discarded (CI, fake model). Badge UI + real metadata (RR) pending. |
| F41 | Disclosure Score | NOT_STARTED | — |
| F42 | Renewal Reminders | NOT_STARTED | — |
| F43 | Interactive Test Store | NOT_STARTED | — |
| F44 | Collective Pattern Intelligence | NOT_STARTED | — |
| F45 | Cross-Merchant Commitment Optimizer | NOT_STARTED | — |
| F46 | Commitment Portfolio | NOT_STARTED | — |
| F47 | Agent Purchase Guardian | NOT_STARTED | — |
| F48 | Timestamp Seal | NOT_STARTED | — |
| F49 | Gmail Renewal Watch | NOT_STARTED | — |
| F50 | Android Snap Check | NOT_STARTED | — |

## Actual environment (fill during G0)

- Repository/branch: `j420/squaredeal`, branch `claude/sharp-mendel-4xqboq` (commits listed in git log).
- Build container: Linux, 4 CPU, 15 GB RAM, no GPU; Node 22.23.5; pnpm 10.28.0; TypeScript 6.0.3; Vite 8.3.8; Vitest 5.1.0; Playwright 1.63.0 with Chrome for Testing 158.0.8127.36 (headless, `channel: 'chromium'`).
- Firebase JS SDK: `firebase@13.4.0` / `@firebase/ai@3.1.0` (exact pin). Issue #10635 reproduced in Node and in a real extension page (ADR-0003).
- Container `LanguageModel.availability(text-only)`: `unavailable` (observed in test 7) — real Nano impossible here.
- Owner Chrome/OS/Nano model version/hardware: NOT YET REPORTED (G0b).
- Firebase project / App Check / billing / model access: NOT CONFIGURED (ADR-0005 pending).
- Private egress regression (container): RUN — PASS 9/9 (see G0a evidence).
- Actual Nano call: NOT RUN (BLOCKED, owner device).
- Actual cloud call: NOT RUN (BLOCKED, owner project).
- Hackathon rules text: NOT VERIFIED verbatim (devpost/firebase/chrome docs hosts blocked in container).

## G0a evidence (26 Nov 2026, container)

Commands run and actual results (re-run after independent-review fixes, 26 Nov):
- `pnpm test:unit` → 5 files, 29 tests passed (domain money/time/evidence; ai-local guard on the SDK browser build incl. control leak test; ai-local Node-build refusal test).
- `pnpm build` → test + control variants built; **release BLOCKED** (owner public web config `apps/extension/firebase.web-config.local.json` absent).
- `npx playwright test --project security` → 10 passed: manifest; control build leaks all of fetch/beacon/ws/img/css/font/iframe/prefetch/sse/window.open/tabs.create/anchor + WebRTC STUN (UDP) + raw SDK TLS SNI `firebasevertexai.googleapis.com` + SW fetch, and the test-build leak oracle fires on it; test build: guard refuses, raw SDK blocked by CSP, 9 CSP channels blocked incl. a CSP-oracle check for the baseline host, SW blocked, navigation + WebRTC disabled, panel and harness render with zero console errors; differential baseline host = `accounts.google.com` only.
- Release-audit attack (manual, 26 Nov): release built with synthetic config → FAIL; mutated permissions (`nativeMessaging`, `downloads`, host perms) → FAIL; source changed after build → stale FAIL; config removed → stale release tree deleted, BLOCKED.
- Lint sensitivity (manual): a scratch file with 10 egress constructs (`open`, `chrome.tabs.create`, `location.href=`, `window.location.assign`, `self.fetch`, `RTCPeerConnection`, `a.href=`, `setAttribute('href')`, `sendNativeMessage`) → 10 errors.
- `node scripts/verify-release.mjs` → test build OK; release BLOCKED (exit 1, reported as not a pass).
- `tsc --noEmit`, `eslint`, `depcruise` (no violations; sensitivity proven by a deliberate violation), `secretlint` → clean.
- NOT RUN: real Nano (G0b), real cloud + App Check (G0c), GitHub Actions CI (workflow file added, not executed here).

## ADR and blockers

ADRs: `docs/ADR/0001`–`0005`. Blockers: G0b owner device run; G0c owner billing/App Check decision + Firebase project; hackathon rules verification (owner to paste or allow hosts).

Document architecture deviations, owner decisions, unresolved security issues and exact test evidence. Keep historical release snapshots.
