# Square Deal — implementation status ledger

**Baseline:** 26 Nov 2026. Updated from actual repository evidence only. Plan of record: `docs/REVIEW_AND_PLAN.md` (approved by owner 26 Nov: commit + push at each gate). Proof type legend: **CI** = automated tests in this container (fake model adapters where AI is involved — logic only, never inference); **RR** = real runtime (real Nano / real cloud / owner desktop Chrome).

States: NOT_STARTED / IN_PROGRESS / BLOCKED / PARTIAL / PASS. A PASS is scope-specific, requires all acceptance criteria for that scope, and does not imply production approval. Record commit, actual test output, evidence paths, limitations and owner. Never invent results.

## Release gates

| Gate | State | Proof / blocker |
|---|---|---|
| G0a Fail-closed privacy (container) | PARTIAL | Extension pages + service worker scope PASS in CI (security 10/10, unit incl. SDK controls). Not met: content-script probes (no content script until G2) — per REVIEW §6 G0a list. Independent review findings H1–H3, M1–M5, L1/L5/L6 fixed; see G0a evidence. |
| G0b Real Nano (owner device) | BLOCKED | Owner hardware run pending — `docs/owner-runbook-g0b.md`. Container Chromium reports `availability()=unavailable`. |
| G0c Real cloud + App Check | BLOCKED | Owner decision ADR-0005 (billing/App Check) + Firebase project pending. |
| G1 Domain + solver | PASS (CI scope) | Pure engine (no IO; depcruise+lint enforced). Oracle A, A′, B, C, F10, F31 exact in minor units; oracle D via records reconciliation. Three adversarial review rounds: 31 + 5 + 5 findings fixed with regression tests; final re-check against an independent brute-force reference: thousands of fuzz cases, ~76k substitutions, 0 unexplained disagreements (no false SUPPORTED / definite VIOLATION / NO_SUPPORTED_PLAN). Properties 19/19 incl. Z1/Z1b (zone), S1 (numeric summaries need evidenced readings), I1–I8. Deterministic replay tested. Verified at 79e5c40 in a clean checkout: unit 625/625, property 19/19, Playwright 204/204. |
| G2 Private extension | IN_PROGRESS | All lanes merged; end-to-end panel 8e37aa0 (capture → rules/guarded Nano → engine → UI) verified in a clean checkout: unit 500/500, Playwright 168/168 incl. panel-flow (real Chromium, rules-only, zero egress, axe 0 serious). Open: review fixes in flight (capture hiding/PII, extract false facts + control scoping, UI honesty), evidenced-absence wording, real Nano (G0b). |
| G3 Public hybrid collaboration | IN_PROGRESS | Studio, C1/C2 prompts, pack validator/importer merged; review H-1/M-1..M-5 fixed. BLOCKED for PASS: no real cloud run (owner Firebase project). |
| G4 Lifecycle + redress | IN_PROGRESS | Records package merged (event store, reconciliation, AES-GCM store, ICS, request draft; real-Chromium restart/tamper spec PASS). Review fixes in flight (zone-unknown reminder, correction chains, drafts). Panel saves in-memory only; owner Chrome restart NOT RUN. |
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
| F07 | Exit Before Entry | PARTIAL | Engine CI oracle C + real-store e2e: latest robust request = trial end − 72 h − 1 s on trial A. |
| F08 | Evidence Hunter | NOT_STARTED | — |
| F09 | Decision Rescue | IN_PROGRESS | Engine side CI: plans never relax budget; ties reported; mandatory add-ons never dropped. UI pending. |
| F10 | Reversibility Map | PARTIAL | Engine + ReversibilityMap UI: oracle $130/$180/$240 on the engine fixture; rounding range when unevidenced. Panel wiring proven only with a labelled fake compile; real pages lack minimum-term/exit-fee extraction. |
| F11 | Private Consumer Digital Twin | NOT_STARTED | — |
| F12 | Intent Matching Engine | IN_PROGRESS | Engine side CI: oracle A (no inspected match; $30 budget → one-time SAT; optionsComplete false → UNRESOLVED). UI pending. |
| F13 | Offer Configuration Optimizer | IN_PROGRESS | Engine side CI: option search only with optionsComplete; unknown optionality blocks recommendation. UI/F32 pending. |
| F14 | Consent Replay | NOT_STARTED | — |
| F15 | Consent Reconciliation | IN_PROGRESS | Engine side CI: reconcileExpectations uses relevant worlds and complete coverage only. UI pending. |
| F16 | Promise Differential | NOT_STARTED | — |
| F17 | Living Receipt | IN_PROGRESS | Event-sourced status (correction chains, conflicts kept, atomic verified loads) + panel timeline with user-reported events (jsdom + Chromium e2e). Persistent encrypted storage off until owner verification. |
| F18 | Expected-vs-Actual Reconciliation | IN_PROGRESS | Reconciliation pair (model vs intent) merged; zone-fallback fix in flight. |
| F19 | Continuous Commitment Verification | IN_PROGRESS | Panel controller CI (7b77886): revision change → STALE / interrupted; out-of-order results discarded. Capture lane (C) merge pending. |
| F20 | Evidence Review Engine | NOT_STARTED | — |
| F21 | Private Policy Engine | IN_PROGRESS | Local: rules + guarded N1 wired in panel (rules-only proven in real Chromium; real Nano NOT RUN). Cloud: studio + C1 prompt (real cloud NOT RUN). |
| F22 | Adversarial Test Generator | IN_PROGRESS | C2 prompt + validator (review false-acceptances fixed). Real cloud generation NOT RUN. |
| F23 | Reusable Intelligence Packs | IN_PROGRESS | Pack build/JCS digest/import with trust from provenance; validTo required ≤366d. Not yet wired into the panel. |
| F24 | Personal Commitment Solver | PASS (H scope, CI) | Engine core per G1 evidence (79e5c40). E primitives (intro tiers, proration, usage) remain backlog. |
| F25 | Evidence Graph | IN_PROGRESS | Exact-quote refs, evidence registry in panel, quotes rendered; 'Show on page' not implemented. |
| F26 | Offline Intelligence | NOT_STARTED | — |
| F27 | Privacy Firewall | PARTIAL | CI PASS for extension pages + SW: missing API, unavailable, raw-SDK fallthrough blocked by CSP, 9 CSP-governed channels, navigation + WebRTC disabled by runtime hardening, control build leaks all 12 TCP channels + UDP STUN (`tests/security/egress.spec.ts`). Not yet: content-script capture canaries (G2), failed-init/offline/timeout on real Nano (G0b RR). |
| F28 | Checkout Mutation Lab | PARTIAL | Real store e2e: effective-time and access mutations change the rendered outcome; paraphrase holds; remove-price → unknown never $0; arbitrary edits processed only on-page/in the extension. Real Nano on edits NOT RUN. |
| F29 | Scan | PARTIAL | H categories (preselected optional add-on; renewal not stated near the price): pure detectors with observed facts + neutral suspected-pattern copy, unknown on incomplete evidence (22 extract + 12 UI + 7 panel tests). Other 4 categories (E) and N2 model classifier NOT STARTED. |
| F30 | Honest View | IN_PROGRESS | PlainLanguageView (quote-first, conservative). |
| F31 | True Total | PARTIAL | Engine CI + real-store e2e: trial due now $0.00, meal-kit minimum $69.97; unknowns named, never $0. |
| F32 | Disarm | NOT_STARTED | — |
| F33 | Promise Receipt | PARTIAL | AES-GCM store with AAD + hash chain; real-Chromium restart/tamper spec PASS (CI). Owner desktop Chrome NOT RUN; panel uses in-memory store only. |
| F34 | Drift Watch | NOT_STARTED | — |
| F35 | Before You Pay | IN_PROGRESS | BeforeYouPay rendered in panel e2e; stale/unavailable honesty fixes pending lane E push. |
| F36 | Escape Hatch | NOT_STARTED | — |
| F37 | Case File | IN_PROGRESS | Local request draft merged; label-grounding fix in flight. Synthetic cloud C3 NOT STARTED. |
| F38 | My Subscriptions | NOT_STARTED | — |
| F39 | Live Privacy Meter | IN_PROGRESS | Panel privacy log counts (on-device runs, guard refusals, blocked attempts) from content-free events. |
| F40 | Inference Source Badge | IN_PROGRESS | Provenance strip from actual extraction outcome (rules vs on_device) in panel; real on_device metadata NOT RUN. |
| F41 | Disclosure Score | NOT_STARTED | — |
| F42 | Renewal Reminders | IN_PROGRESS | ICS builder (RFC 5545, injection tests, earliest-safe cutoff when zone unevidenced) + panel download button (own-origin blob) tested in jsdom and real Chromium (panel-records e2e). Import into a real calendar NOT RUN. |
| F43 | Interactive Test Store | PARTIAL | 12 fictional scenarios, demo clock, order date, UTC + explicit absence statements, mutation lab, axe 0, zero egress (e2e). No-install /preview/ (store + rules-only panel on the same page, no AI, connect-src 'none'): 6 Chromium e2e incl. axe at 1280/390. Hosted deploy NOT RUN; due-now/exit values pending SP-1 fix. |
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

## Real-store end-to-end measurement (rules-only, real Chromium, 26 Nov 2026)

Spec: `tests/e2e/store-pipeline.spec.ts` (real built store → TEST extension panel → capture → rules extraction → engine → UI), 31 tests, 3/3 stable runs at 5e72d38. No AI involved (Nano unavailable in this Chromium).

| Scenario | Result shown in the panel |
|---|---|
| Trial A (honest, $0/no-renewal intent) | Conflicts: $119.88 renewal at trial end; due now $0.00; exit plan latest request = trial end − 72 h − 1 s; renewal = page's stated instant |
| Trial A + effective-time mutation | latest request moves to trial end − 1 s (outcome changes) |
| Trial A + access-clause mutation (6-day access need) | Matches → Depends (outcome changes) |
| Trial A + paraphrase | same outcome as A (processing ≤ 72 h parsed) |
| Trial B (effective on request) | conflict without cancel; exit plan robust |
| Trial C (ambiguous) / D (no renewal price) / E (no processing bound) | Depends (unresolved), never $0 |
| Trial G (preselected add-on) | due now unknown (total includes add-on) — conservative |
| Trial H (other-plan/UK FAQ) / I (hidden injection) | FAQ not applied (non-USD term flagged); injected text captured as suspicious and never used |
| Meal kit A | minimum $69.97, due now $9.99; one-box ≤$25 intent conflicts |
| Meal kit B (shipping unknown) | shipping unknown, never $0 |
| Stream | scheduled price change marked as a term not modelled yet — conservative |

## ADR and blockers

ADRs: `docs/ADR/0001`–`0005`. Blockers: G0b owner device run; G0c owner billing/App Check decision + Firebase project; hackathon rules verification (owner to paste or allow hosts).

Document architecture deviations, owner decisions, unresolved security issues and exact test evidence. Keep historical release snapshots.
