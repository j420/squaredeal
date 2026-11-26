# Feature status audit — 26 Nov 2026 (HEAD f2416e0)

Method: read-only two-stage audit. Five auditors judged each feature against `docs/FEATURES.md` and `docs/REVIEW_AND_PLAN.md` §7 from code and tests at f2416e0, and ran the targeted unit/property tests they cited (no Playwright; e2e specs are cited, not re-run at this HEAD). Every proposed PARTIAL/PASS was then re-checked by an independent skeptic told to downgrade on thin evidence; the skeptic's verdict is the recorded state. Rule applied: meeting H acceptance alone makes a feature PARTIAL overall unless the registry scope equals the H scope (REVIEW §7). Not audited here (in review at the time): F08, F16, F19, F32, F34.

Real Nano (G0b) and real cloud (G0c) are NOT RUN; any acceptance that needs them is BLOCKED for that part and never PASS.

## F01 — PARTIAL

- Ledger before audit: NOT_STARTED
- Auditor: PARTIAL; recorded: **PARTIAL**
- Scope: H-core (cancel-timing witness) G1/G2/G3; proof CI + RR for the cloud candidate
- Owner-blocked: G0c real Firebase AI Logic cloud C2 run (RR part of acceptance)
- Skeptic verdict: I agree that PARTIAL is the status I can defend at f2416e0. It is also the highest status available, because REVIEW_AND_PLAN §7 says meeting the H criteria only makes a feature PARTIAL overall. The full FEATURES.md criteria are the definition of PASS. What I confirmed in the code (packages/engine/test/oracle.test.ts, lines 88-155): - **Completion-effective case:** with effectiveOn observed as "completion", the decision is VIOLATION_FOUND, the witness is definite, and deltaSec is 86400. - **Request vs completion readings:** the request reading totals 0. The completion reading totals 0 at 0s and 86399s, and 11988 at 86400s, 86401s and 259200s, with a strict "before" cutoff. That is the $0 to $119.88 flip. The H wording says ">24h", but the test flips at exactly 24h. This matches the closed breakpoint required by the strict-before semantics in REVIEW §3.13, so I do not count it as a defect. - **Honest request-effective fixture:** SUPPORTED_IN_MODEL, no witnesses, coverage.complete true, totals ['0']. - **Missing renewal price:** every world total is null and the decision is UNRESOLVED. - **Missing processing bound:** UNRESOLVED, total null, effective time 'unknown', and the 11988 charge is listed as uncertain. - **Ambiguous wording:** the witness is not definite and its metric is {edits:1, deltaSec:'86400', worldId}. That matches the witness metric in REVIEW §3 item 8 (lexicographic on edits, Σ/Δt/, worldId). UI evidence: - The UI test cases (packages/ui/test/cases.ts) are built from real engine input fixtures. No expected-answer fixtures appear in runtime src, per a grep of apps/extension/src and packages/*/src. - The CrashTestCard and view-model tests assert the conditional text, the 'unknown' total for a missing price (never $0.00), and that unrelated maxima are never…
- Evidence:
  - packages/engine/test/oracle.test.ts 'effectiveOn observed "completion" → VIOLATION_FOUND with a definite witness' (definite recurrence witness, metric.deltaSec 86400)
  - packages/engine/test/oracle.test.ts 'request reading: total 0; completion reading: 0 below 24h, 11988 from 24h with strict "before"'
  - packages/engine/test/oracle.test.ts 'honest request-effective fixture: SUPPORTED with zero witnesses and complete coverage (F01)'
  - packages/engine/test/oracle.test.ts 'missing renewal price → total null, never 0; UNRESOLVED' and 'missing processing bound with effectiveOn completion → UNRESOLVED, renewal uncertain'
  - packages/engine/test/oracle.test.ts 'ambiguous wording → UNRESOLVED with a conditional (non-definite) minimal witness at exactly 24h' (metric {edits:1, deltaSec:'86400'} = §3.8)
  - packages/ui/test/view-model.test.ts 'hero crash test (F01/F04/F05) — ambiguous trial B' block; packages/ui/test/components.test.tsx 'CrashTestCard' block
  - UI wired: packages/ui/src/components/CrashTestCard.tsx via DecisionFlow step 2 in apps/extension/src/panel/App.tsx and apps/web/preview/src/PreviewPanel.tsx
  - e2e (not run by me, last full run passed): tests/e2e/preview-flow.spec.ts 'honest trial: banner, rules-only provenance, Crash test "Conflicts" naming the $119.88 renewal...'; tests/e2e/store-pipeline.spec.ts 'honest trial A: the crash test shows the conflict between a $0 / no-renewal intent and the disclosed $119.88 renewal'
  - Cloud candidate execution exists only as CI fake path: packages/extract/src/pack/hints.ts packToEngineHints + packages/extract/test/pack-hints.test.ts ('a cloud hypothesis can add a MATERIAL conditional witness...', 'a monotone timing probe ... adds ZERO material witnesses'); consumed only by apps/web/studio/src/logic.ts
  - Panel/preview pass pack={null} (App.tsx:207, PreviewPanel.tsx:70): no accepted candidate tests are run against the private intent in the extension
  - Ran: npx vitest run --project unit packages/engine/test packages/ui/test apps/extension/test/controller.test.ts apps/extension/test/panel-app.test.tsx → 11 files, 284 tests passed; npx vitest run --project property packages/engine/test/engine.prop.ts → 13 passed
- Gaps:
  - Registry: 'execute baseline + accepted cloud candidate tests against confirmed intent' — not wired in the extension panel (pack={null}); only the hosted studio runs packToEngineHints on public synthetic offers
  - Real C2 candidate run (RR) NOT RUN — owner-blocked G0c
  - No panel-side display of candidate-sourced conditional witnesses separate from baseline witnesses
  - docs/STATUS.md line 26 still lists F01 as NOT_STARTED. The ledger needs updating to PARTIAL with proof paths before anyone relies on it.
  - The e2e specs (tests/e2e/preview-flow.spec.ts, store-pipeline.spec.ts) were not re-run at f2416e0 in this check. Treat them as NOT RUN at this HEAD, not as current evidence.
  - The extension panel leaves out onShowOnPage ('G2 highlight path is not implemented'). Evidence appears only as inline quotes, with no on-page link to the source. This only partly meets the registry's requirement to display evidence for each witness.
  - Witness ranking has only been exercised with the single recurrence constraint in oracle B. No test ranks several violating witnesses from different constraints or templates for display, so the registry's 'Rank constraint-violating witnesses' item is only thinly covered.
  - The breakpoint wording is inconsistent. The H acceptance text says the charge flips for a processing delay '>24h', while the tests and UI flip at exactly 24h ('24 h or longer') under strict 'before'. That is correct under REVIEW §3.13, but the acceptance text should be fixed so the two match.
- Next slice: In apps/extension/src/panel/controller.ts, accept an optional bundled-reviewed PolicyPack (static JSON shipped in the extension build, validated with packages/extract pack/validate; no cloud import) and call packToEngineHints({pack, trust:'bundled-reviewed', offer, intent, now, engine:{evaluate, planExits}}) inside #compute; expose hints.candidates/material in PanelState and render a 'Extra tests from the reviewed pack' list in CrashTestCard (conditional witnesses only, baseline state unchanged). Tests: apps/extension/test/controller.test.ts — pack candidate never changes decision state, impo…

## F02 — PARTIAL

- Ledger before audit: NOT_STARTED
- Auditor: PASS; recorded: **PARTIAL**
- Scope: H-core G1/G2; CI only
- Skeptic verdict: The cited evidence exists and does what the auditor says. I reran the six cited unit files with `npx vitest run --project unit` and all 121 tests passed. The engine test in oracle.test.ts calls the real `evaluate()` on the case B fixture, with the request treated as effective immediately and inclusivity unknown. It gets total 0 at 11:59:59Z and 11988 at 12:00:01Z. At exactly 12:00:00Z the total is null and the state is UNRESOLVED. features.test.ts rejects a malformed `now` and a cancel time before purchase with EngineInputError. It also clips a horizon longer than 24 months, giving a cap gap and a null total. The engine has a half-open horizon, and FutureLab.tsx refuses times before purchase or at or after the horizon end. components.test.tsx runs the real engine in a test host, FutureHost. It sets a time with the exact-time input and with Enter, and the live region changes from $0.00 to $119.88 (Conflicts) and back. Invalid, after-horizon and before-purchase inputs each show an inline role=alert and never call onChange. The controller's `setCancelAt` only calls `#compute`, and the controller test checks that the model's `generate` is still called exactly once. FutureLab is wired into DecisionFlow step 2 and receives `onCancelAtChange` from both App.tsx:211 and PreviewPanel.tsx:74. No fake model or runtime answer key stands in for the result: the fixtures are test-only and the engine is pure. So the H acceptance row in REVIEW_AND_PLAN §7, which is CI-provable, is substantially met. It is still not PASS. (1) §7 says that meeting H acceptance only makes a feature PARTIAL overall, and that the FEATURES.md registry stays the E/P definition of PASS. The registry entry asks for "show due-now vs projected/conditional total and explicit horizon". FutureLab shows only a headlin…
- Evidence:
  - packages/engine/test/oracle.test.ts 'F02: moving the request across the cutoff changes the exact total; equality UNK when order unspecified' (11:59:59Z → 0, 12:00:01Z → 11988)
  - packages/engine/test/features.test.ts 'invalid input is rejected with reasons (F02 invalid dates)'; horizon clipping in features.test.ts 'horizon over 24 months is clipped with a cap gap and a null total'
  - packages/ui/src/components/FutureLab.tsx (slider, number input, ±1h/±1day buttons, exact UTC text input, inline role=alert error, sd-text-equivalent paragraph, aria-live result); refuses times before purchase or ≥ horizon end
  - packages/ui/test/components.test.tsx 'FutureLab (F02)': 'moving the request across the cutoff recomputes the exact total via the engine', '±1 h / ±1 day buttons, slider and paired number input all emit exact instants', 'invalid and out-of-horizon dates are rejected inline, without calling onChange', '"Don't cancel" emits null and disables the time controls'
  - packages/ui/test/a11y-markup.test.tsx 'intent form (no intent yet) and FutureLab on their own'
  - apps/extension/test/controller.test.ts 'FutureLab setCancelAt re-runs the engine with the plan cancellation (no model)' and 'intent change re-runs only the engine (no model call) — F02/F11'; apps/extension/test/panel-app.test.tsx uses 'Exact time (UTC)' + 'Set time' through the real App
  - Wired: DecisionFlow step 2 with onCancelAtChange in apps/extension/src/panel/App.tsx:211 and apps/web/preview/src/PreviewPanel.tsx:74
  - Real-browser axe with FutureLab rendered: tests/e2e/preview-flow.spec.ts 'axe: zero serious/critical violations at ${width}px (before and after a check)' (1280 and 390; after confirmIntent → Conflicts), tests/e2e/panel-flow.spec.ts axe on populated panel (not run by me)
  - Ran unit suites above: 284/284 passed
- Gaps:
  - No real-browser e2e actually operates FutureLab controls by keyboard (preview-flow.spec.ts has only a comment 'Just exercise it'); keyboard behaviour is evidenced in jsdom only
  - Registry 'show due-now vs projected/conditional total' inside FutureLab itself relies on TrueTotal elsewhere in step 1; FutureLab result shows headline + conditional sentences only
  - The FutureLab view does not show the explicit horizon; it appears only inside the out-of-horizon error message. The registry requires an explicit horizon.
  - There is no UI-level test of the equality instant (12:00:00Z with unknown inclusivity) showing UNRESOLVED/unknown in the FutureLab live region. Only the engine test covers it.
  - The engine accepts a cancelRequestAt at or after horizonEnd without error; only the UI refuses it. No engine test covers a cancel request beyond the horizon.
  - docs/STATUS.md still lists F02 as NOT_STARTED with no proof paths or tested command.
  - The real-browser axe e2e runs cited (preview-flow, panel-flow) were not executed during this verification and have no recorded result tied to F02. They are NOT RUN for this claim.
- Next slice: Add a Playwright case in tests/e2e/preview-flow.spec.ts on trial-annual-a: after confirmIntent, focus 'Exact time (UTC)', type an instant before and after the modeled renewal minus processing, press Enter, assert the FutureLab aria-live region text changes from the $0.00 to $119.88 outcome, then press Tab to '1 h later' and Enter, and re-run AxeBuilder; also type an out-of-horizon time and assert the role=alert error.

## F03 — NOT_STARTED

- Ledger before audit: NOT_STARTED
- Auditor: NOT_STARTED; recorded: **NOT_STARTED**
- Scope: H-target G1–G3; CI only
- Evidence:
  - grep for 'promise'/'anytime' across packages/engine, packages/extract/src, packages/ui/src finds only disclaimer copy ('not a promise by the merchant') — no promise-claim type, mapping or scenario template
  - Fixture text 'Cancel anytime' exists in tests/fixtures/pages/honest-trial.html and canary-inputs.html but no test classifies it as a promise
  - Underlying primitives exist (engine evaluate/planExits, extract claims/evidence-index, ScenarioCandidateSchema in packages/domain/src/pack.ts) but nothing maps a promise to a finite scenario template
- Gaps:
  - No promise extraction or typed Promise record bound to exact evidence
  - No mapping of 'cancel anytime' to a finite scenario set (request at start / mid-period / just before renewal) evaluated by the engine
  - No hold/fail/unknown case display tied to distinct evidence
  - No matched honest fixture asserting 0 flags
  - No UI in panel/preview
- Next slice: Pure slice: add packages/engine/src/promise.ts (or extract-side mapper if it must stay outside the engine) with a closed enum PromiseKind 'cancel_anytime' bound to an EvidenceRef, producing 3 Plans (cancel at purchase, mid-trial, renewal−1s) and classifying each engine world as hold (SAT, coverage complete), fail (definite VIOL on max_total/recurrence) or unknown; 'cancel anytime' never implies free exit (fee/processing still evaluated). Tests in packages/engine/test/promise.test.ts: Case B completion-effective → at least one fail with the processing evidence ref; honest request-effective fix…

## F04 — PARTIAL

- Ledger before audit: IN_PROGRESS (engine CI; UI pending)
- Auditor: PASS; recorded: **PARTIAL**
- Scope: H-core G1; CI only
- Skeptic verdict: I checked this read-only at f2416e0. All the cited evidence exists and asserts what the auditor says it does. The engine tests compute their expected values directly with the pure engine, with no model, adapter or hidden answer key involved. I ran the unit tests for oracle.test.ts, features.test.ts, review-regressions.test.ts and ui/test/view-model.test.ts: 4 files, 170 tests, all passed. I also ran the property project on engine.prop.ts: 13/13 passed, including I4 (cutoff ± 1 tick for before / at_or_before / unknown, 1000 runs). What is verified: (a) Oracle B shows the 24h boundary at threshold 86400, at 2026-12-03T12:00:00Z, side closed, SAT→VIOL. With at_or_before the side is open (total 0 at 86400 and 11988 at 86401). With unknown inclusivity the side is unknown and the total at 86400 is null. (b) The non-monotone fee fixture gives 0/2500/2000/3000 with SAT/VIOL/SAT/VIOL, no max_total breakpoint, and max_total listed in nonMonotone. (c) SEM-6 reports two thresholds labelled by their adjacent atoms. (d) Case C has a cancelRequestAt breakpoint at 2026-12-05T00:00:00Z, side closed. (e) CrashTestCard.tsx:71 renders v.breakpoint, and the view-model tests check the strict, inclusive and unknown wording. So the H acceptance in REVIEW_AND_PLAN §7 is met in CI. Why PASS is not defensible: §7 says "meeting H only makes a feature PARTIAL overall", and that the full registry criteria in FEATURES.md remain the definition of PASS. CLAUDE.md likewise says PARTIAL if the full feature is not done. The FEATURES.md build approach calls for boundary ± tick candidates for dates, amounts and quantity. delayBreakpoints only handles param 'processingSec', the types allow only 'processingSec' / 'cancelRequestAt', and there are no amount or quantity breakpoints. The auditor names this gap t…
- Evidence:
  - packages/engine/src/breakpoints.ts delayBreakpoints (monotone-only, nonMonotone reported, no global-minimum claim)
  - packages/engine/test/oracle.test.ts 'breakpoint: 24h closed for "before", open for "at_or_before", unknown when inclusivity unknown (F04)' (threshold 86400, side closed/open/unknown; 86400 vs 86401 totals)
  - packages/engine/test/oracle.test.ts Case C: breakpoint param cancelRequestAt threshold 2026-12-05T00:00:00Z side closed
  - packages/engine/test/features.test.ts 'F04 non-monotone outcome: no breakpoint / global minimum claim' → 'fixed exit fee larger than a period charge makes the budget verdict non-monotone in the delay'
  - packages/engine/test/review-regressions.test.ts 'SEM-6 breakpoints are labelled by their adjacent atoms' ('SAT → UNK (range) → VIOL reports two thresholds')
  - packages/engine/test/engine.prop.ts 'I4: boundary ± tick consistency at the cutoff' (ran: 13/13 property tests passed)
  - UI: packages/ui/test/view-model.test.ts 'conditional headline is built from the actual witness, breakpoint and groups' and 'strict vs inclusive vs unknown cutoff wording follows the engine breakpoint side'; rendered by CrashTestCard in panel and preview
- Gaps:
  - E scope only: breakpoints are computed for processingSec and cancelRequestAt; amount and quantity breakpoints (registry build approach) are not implemented
  - No dedicated UI rendering of the nonMonotone list (it is simply omitted)
  - The auditor's gap 'no UI rendering of the nonMonotone list' is wrong as stated. packages/ui/src/view-model.ts:265 turns any nonMonotone entry into the sentence 'The outcome changes more than once as processing time grows, so no single turning point is claimed.' However, no UI test covers this path, so the non-monotone UI wording is untested.
  - The cancelRequestAt breakpoint (packages/engine/src/plan.ts:194) is not computed from verdict monotonicity. It is built from the adjacency of latest-robust and first-failing candidate plans, with below:'SAT' and side:'closed' hard-coded and constraintId 'robust'. Only one test (Case C) checks it, and no test checks its open or unknown side.
  - docs/STATUS.md:29 still lists F04 as IN_PROGRESS with 'UI pending', which is out of date: the UI breakpoint sentence exists and is tested. STATUS needs updating to PARTIAL with the H scope met.
  - Breakpoints are only reported when the differing atoms are exactly 1 second apart. Any other flip produces neither a breakpoint nor a nonMonotone record. This is safe (no false claim) but untested for gaps wider than 1s.
  - Everything is CI-only engine/view-model evidence. Nothing shows the breakpoint sentence in a real-browser panel or web preview (no e2e was run here), so 'rendered in extension panel and web preview' is supported only by the component code.
- Next slice: E extension: add quantity/amount boundary ± tick enumeration in packages/engine/src/breakpoints.ts for intent.quantity and maxTotal thresholds (pure, BigInt), with oracle A tests (quantity eq 1 vs 3 deliveries; budget 6996/6997 tick) and a nonMonotone note line in CrashTestCard ('the outcome does not change in one direction, so no single threshold is shown').

## F05 — PARTIAL

- Ledger before audit: IN_PROGRESS (engine CI; UI pending)
- Auditor: PARTIAL; recorded: **PARTIAL**
- Scope: H-core G1/G2; CI only
- Skeptic verdict: Checked at HEAD f2416e0. The H acceptance in docs/REVIEW_AND_PLAN.md §7 has three parts: (1) show $0 vs $119.88 grouped by cause, with source refs; (2) a missing price gives "unknown" with no numeric max; (3) a property that unrelated maxima are never summed. What I confirmed in the code: - packages/engine/src/uncertainty.ts uncertaintyOf groups worlds by interpretation. A group gets a range only when it is exhaustive, not capped or truncated, and has no summary dependence. overallRange is built as min..max over all world totals, not as a sum. - The oracle test 'F05 uncertainty...' asserts the completion group's outcomes are 0 and 11988 with range 0..11988, the request group's range is 0..0, and overall max is 11988. With an unknown recurring price, every group's range is null and overallRange is null. - In view-model.test.ts, the "unrelated maxima" test and the "missing renewal price" test assert the claimed strings, ranges and null values. CrashTestCard.tsx renders the groups under 'Every modeled outcome, by reading'. - The S1 property in engine.prop.ts only checks that an overallRange never rests on a dependent reading. It does not check that a range is never a sum. - I ran the cited unit tests (vitest unit project, oracle.test.ts and view-model.test.ts filtered to F05, unrelated maxima and missing renewal price): 10 passed. I did not run Playwright e2e. - These tests use deterministic engine fixtures. No fake model adapter stands in for real inference here, because F05 is pure engine logic. What is still missing: - Part (3): no fast-check property asserts that a group range or overallRange max equals some single world total, which is what "never summed" would mean. The only check is one example that the string $239.76 is absent. The code is correct by construction,…
- Evidence:
  - packages/engine/src/uncertainty.ts uncertaintyOf / summaryDependence; types.ts UncertaintyGroup {cause, outcomes, range/null, note} (no evidence refs on the group)
  - packages/engine/test/oracle.test.ts 'F05 uncertainty: $0 vs $119.88 grouped by cause with ranges only for bounded complete groups' (recurring unknown → every group range null, overallRange null)
  - packages/engine/test/review-regressions.test.ts SEM-3, F1, F2, F5 cases assert overallRange null when a reading is unevidenced
  - packages/engine/test/engine.prop.ts 'S1 (final hunt): a numeric minimum, projection or overall range never rests on a calendar, zone, optionality or overlap reading'
  - packages/ui/test/view-model.test.ts 'groups outcomes by reading with ranges only per reading — never a sum of unrelated maxima' (single example: no $239.76) and 'missing renewal price: total "unknown", no numeric maximum, no $0 scenario'
  - packages/ui/test/components.test.tsx 'missing renewal price: shows "unknown", never $0 for the outcome'
  - UI: CrashTestCard 'Every modeled outcome, by reading' details in panel and preview; e2e tests/e2e/store-pipeline.spec.ts 'missing price (${k}): the renewal price is unknown, never $0' and preview-flow.spec.ts 'missing renewal price (trial D): Crash test "Depends", never $0'
- Gaps:
  - H acceptance requires a PROPERTY that unrelated maxima are never summed; only a single example test exists (view-model.test.ts), no fast-check property
  - 'with source refs': UncertaintyGroup carries no evidence refs and CrashTestCard groups show no per-group quote; quotes are only listed once for the whole card
  - docs/STATUS.md still lists F05 as IN_PROGRESS with 'UI pending'. The ledger is stale compared with the UI work that exists, so it should be updated to PARTIAL with the two gaps.
  - Playwright e2e specs cited (store-pipeline.spec.ts, preview-flow.spec.ts) were not run in this check: NOT RUN.
  - Property S1 in engine.prop.ts is about reading dependence, not about summing. It should not be counted toward the 'unrelated maxima never summed' property.
- Next slice: (1) Add to packages/engine/test/engine.prop.ts a property: for any generated case, every group.range.max ≤ max over that group's outcome totals and overallRange.max equals max(group maxima) (never their sum), and overallRange is null if any group range is null. (2) Add refs: EvidenceRef[] to UncertaintyGroup in packages/engine/src/uncertainty.ts, collected from the cause field's fact refs (wording alternatives), and render them per group in CrashTestCard via QuoteList; test in packages/ui/test/components.test.tsx that each group on ambiguous B shows its own quote.

## F06 — PASS

- Ledger before audit: IN_PROGRESS (engine CI; UI pending)
- Auditor: PASS; recorded: **PASS**
- Scope: H-target G1/G2; CI only
- Skeptic verdict: I'd defend PASS for the H-target scope. All four measurable acceptance items in docs/REVIEW_AND_PLAN.md §7 are met by deterministic engine tests, and I ran those tests. No model, fake adapter or fixture answer key is involved: packages/engine/src/clarify.ts is pure, uses fixed QUESTION_TEMPLATES, and ranks by (gating, decisiveAnswers, spread, worldsResolved, field id). - (1) Oracle B: oracle.test.ts L170-187 asserts the exact ordered keys for 3 fields, with cancellation.effectiveOn first (gating, 1 decisive answer). - (2) Missing price: L190-195 asserts option:annual.recurring is gating and is nextQuestion. - (3) Next question changes: L186 only checks `not.toBe('cancellation.effectiveOn')`, which would also pass if nextQuestion were null. I ran my own check outside the repo (scratchpad). With effectiveOn=request, nextQuestion becomes option:annual.quantity, so the change is real. - (4) No probabilities: checked in both the engine and the UI tests (view-model.test.ts L212-224 also checks for % and "likely"). Shared step budget (review-regressions.test.ts L482-492, SEM-5): confirmed. Case C, accessEnd ranked first with 3 decisive answers: confirmed. Panel side: - controller.answer() records a user_report Evidence entry and re-runs only the engine. - panel-app.test.tsx L147-172 asserts sourceKind and captureMethod are user_report, and that extraction.source is 'rules'. Command run: `npx vitest run --project unit` on oracle.test.ts, review-regressions.test.ts, view-model.test.ts, components.test.tsx, panel-app.test.tsx and controller.test.ts. Result: 6 files, 204 tests passed. NOT RUN: the e2e test preview-flow.spec.ts (Playwright). docs/STATUS.md still lists F06 as IN_PROGRESS with "UI pending", which is out of date: the UI and its tests now exist. The FEATURES.md accept…
- Evidence:
  - packages/engine/src/clarify.ts rankClarifications (lexicographic gating, decisiveAnswers, spreadMinor, worldsResolved, stable id; shared step budget)
  - packages/engine/test/oracle.test.ts 'F06: request-vs-completion ranks first among ≥3 candidate fields; resolving it changes the next question' (asserts keys of 3 fields, no /probab/)
  - packages/engine/test/oracle.test.ts 'F06: a missing price is ranked as gating'; Case C 'access end unknown → UNRESOLVED with accessEnd ranked first'
  - packages/engine/test/review-regressions.test.ts 'SEM-5 ... clarification re-runs are counted in steps and stop with a cap gap when the budget is spent'
  - packages/ui/test/view-model.test.ts 'clarification (F06)': 'ambiguous B asks about when cancelling takes effect, with why it matters and no probabilities', 'no question for stale or unavailable results'; components.test.tsx 'Clarification (F06)'
  - apps/extension/src/panel/controller.ts answer(): records user_report Evidence and re-runs the engine (no model); apps/extension/test/panel-app.test.tsx 'answering the clarification question records user_report evidence (never merchant evidence)'; controller.test.ts 'answers are recorded as user_report evidence, never merchant evidence'
  - e2e: tests/e2e/preview-flow.spec.ts 'missing renewal price (trial D): ... Fill the gap asks the top open question' (not run by me)
- Gaps:
  - Panel test does not assert that the NEXT question changes after a user answer (only that user_report evidence is appended)
  - Risk: controller.answer() injects the user's answer as kind 'observed' with a user_report ref, so a decision can reach SUPPORTED_IN_MODEL on the consumer's report alone; engine does not distinguish user_report from merchant evidence (relevant to F15 'consumer report vs merchant fact')
  - The same-currency spread ranking key is never tested with a non-null value: every assertion in the repo has spreadMinor: null. The spread tie-breaker and the 'accounts for up to $X' text are implemented but untested.
  - FEATURES.md says the template question is 'tied to evidence', but the Clarification type (packages/domain/src/decision.ts:70) has only field, question and keys. It carries no evidence refs or quote for the field it asks about.
  - The oracle B 'resolving it changes the next question' test checks only `not.toBe('cancellation.effectiveOn')`, which a null nextQuestion would also pass. My own check outside the repo showed it becomes option:annual.quantity, but the test should assert that value.
  - No negative test for 'over unrelated wording': ranking is tested only among structured fields, not against distractor or unrelated clause text.
  - The panel test does not assert that the question shown changes, or that the decision updates, after the user answers.
  - Correctness risk (shared with F15): controller.answer() injects the answer as kind 'observed', and the engine (packages/engine/src, packages/domain decision) never distinguishes user_report from merchant evidence. The consumer's own answer can therefore lead to SUPPORTED_IN_MODEL with no state-level caveat beyond the 'Your note' source label.
  - docs/STATUS.md is out of date for F06 ('IN_PROGRESS ... UI pending') and should be updated with the commands and tests above; the e2e test preview-flow.spec.ts was NOT RUN.
- Next slice: In apps/extension/test/panel-app.test.tsx extend the answer test to assert the Clarification card topic changes (or disappears) after the answer. Then make a decision resting on a user_report fact carry a visible label: in packages/ui/src/view-model.ts decisionView, when any world trace ref's evidence has sourceKind 'user_report', add a chip 'Based on your note, not the merchant's page' and never use the definite 'Matches' headline wording; unit test in packages/ui/test/view-model.test.ts. Keep the engine pure (decision unchanged; labeling in UI) unless the spec owner decides user reports mus…

## F07 — PASS

- Ledger before audit: PARTIAL (engine CI oracle C + real-store e2e)
- Auditor: PASS; recorded: **PASS**
- Scope: H-core G1/G2 (E: richer schedules); CI only
- Skeptic verdict: The evidence supports PASS for the H-core CI scope only. E-scope richer schedules are still open, and the ledger should say so. I ran `npx vitest run --project unit` on oracle.test.ts, review-regressions.test.ts, ui/test/view-model.test.ts and ui/test/components.test.tsx. All 4 files passed, 189/189 tests. The F07-tagged tests were listed by name and all passed. Each criterion in REVIEW_AND_PLAN §7 checks out against the code: - **Feasible before the cutoff, infeasible at it:** the oracle 'Case C' test asserts latestRobustRequestAt = 2026-12-04T23:59:59Z (S+96h−1s) and firstFailingAfter = 2026-12-05T00:00:00Z. The candidate at that time is non-robust and violates max_total and recurrence. The breakpoint is reported as closed. A separate evaluate() at exactly S+96h gives VIOLATION_FOUND: in the 72h world the cancellation takes effect at 2026-12-08T00:00Z and 999 is charged. - **Access ends on request:** gives NO_SUPPORTED_PLAN with coverage.complete and no recommended plan. - **Access end unknown:** gives UNRESOLVED, nextQuestion = cancellation.accessEnd, decisiveAnswers 3. - **recurrencePolicy:** no_renewal_charge (the fixture default, fixtures.ts:44) and no_auto_enrolment (every candidate violates recurrence) are both tested. recurring_ok is also exercised through planExits in EXIT-1 and EXIT-2, but on a weekly offer rather than Case C. - **No automatic action:** the domain Plan type (decision.ts:12) has only optionId, addOnIds, purchaseAt and cancelRequestAt, so the model has no field that could hold one. The oracle asserts the recommended plan cancels and keeps access (access SAT, total 0). The FEATURES.md acceptance also holds: - The fixture matches the spec: 7-day trial, 72h processing (shown as 259200s), a strict 'before' cutoff and accessUntil S+6d. - The engine…
- Evidence:
  - packages/engine/test/oracle.test.ts 'Case C — exit planning (F07, F09)': 'access through expiry: robust iff r + 72h < E; latest r = S+96h−1s; r = S+96h fails', 'verify at exactly S+96h: the 72h world is effective at E and the renewal is charged (strict before)', 'access ends on request → NO_SUPPORTED_PLAN with complete coverage', 'access end unknown → UNRESOLVED with accessEnd ranked first' (deci…
  - Plan type has only consumer-controlled cancelRequestAt; oracle test asserts recommended plan cancels and keeps access (comment 'no automatic action is modelled')
  - packages/engine/test/review-regressions.test.ts EXIT-1, EXIT-2, FR-7 (cap gap never hidden behind SUPPORTED; latestRobustRequestAt reaches horizon end)
  - packages/ui/test/view-model.test.ts 'exit plan C (F07/F09)': feasible / infeasible / unresolved (accessEnd next question with three plain answers); components.test.tsx 'ExitPlan (F07/F09)'
  - Wired: ExitPlan in DecisionFlow step 3 (panel App.tsx:202 exitPlan=result.plan; PreviewPanel.tsx:65)
  - e2e (not run by me): tests/e2e/store-pipeline.spec.ts 'honest trial A: exit plan latest request = modeled trial end − 72 h − 1 s', 'ambiguous trial C: ... the exit plan "Depends" and offers no latest request time'; preview-flow.spec.ts 'ambiguous trial C: when cancelling takes effect is not stated, so the exit plan "Depends"'
- Gaps:
  - E scope: richer schedules (multiple renewal tiers, partial-period access) not implemented
  - No explicit test that recurrencePolicy 'recurring_ok' on Case C yields a SUPPORTED plan without cancellation (third reading)
  - No explicit assertion that rendered ExitPlan text never contains an action verb implying the extension will cancel (copy-level negative test)
  - E scope (richer schedules: multiple renewal tiers, partial-period access) is not implemented, so record PASS as H-core CI scope, not full-feature.
  - recurring_ok is tested only on weekly offers (review-regressions EXIT-1/EXIT-2), not on Case C itself.
  - The UI has a positive advisory-copy test ('never cancels, buys or changes anything for you') but no negative test that rejects action wording such as 'we will cancel'. BANNED_PHRASES covers only assurance words.
  - React duplicate-key warnings appear when the exit plan C cases render (keys like 'ev_checkout/not applicable per page' from EvidenceQuote.tsx:54, key = evidenceId/quote). React warns that evidence items with duplicate keys can be duplicated or dropped. Minor UI defect.
  - The e2e exit-plan specs (store-pipeline.spec.ts, preview-flow.spec.ts) were NOT RUN in this verification, and they are rules-only (no real Nano, G0b blocked).
- Next slice: Add to packages/engine/test/oracle.test.ts a Case C test with recurrencePolicy 'recurring_ok' (expect robust plans include cancelRequestAt null within budget), and to packages/ui/test/components.test.tsx a negative copy test that ExitPlan for feasible/infeasible/unresolved never matches /we('ll/ will) cancel/cancelled for you/auto-?cancel/i and contains no button/form.

## F09 — PASS

- Ledger before audit: IN_PROGRESS (engine CI; UI pending)
- Auditor: PASS; recorded: **PASS**
- Scope: H-target G1/G2; CI only
- Skeptic verdict: PASS holds for the H-target scope. The measurable acceptance for F09 in REVIEW_AND_PLAN.md §7 has three parts: an earlier cancellation is proposed only when access is retained, the budget is never relaxed (checked as a property), and all tied plans are shown. The only proof §7 requires is CI. Each part has a CI test that calls the real pure engine (planExits/evaluate). F09 runs no AI, so there is no fake adapter and no fixture answer key. packages/ui/test/cases.ts builds every UI case by calling the actual engine. What I checked: (1) oracle.test.ts, Case C. Every world of the recommended plan has access SAT and a total of 0. The ties include 2026-12-04T23:59:59Z. A request at S+96h fails. Access ending on request gives NO_SUPPORTED_PLAN with complete coverage. In 'never relaxes the budget' the intent is unchanged and there are no robust candidates. (2) engine.prop.ts I8 deep-freezes the intent, checks it is unchanged after planExits over 300 generated cases, and requires every constraint, including access and max_total, to be SAT with total ≤ maxTotal in every world of the recommended plan. I ran it and it passed. (3) The F13/F09 test in features.test.ts checks that an add-on is dropped only when it is evidenced as optional. Unknown optionality gives UNRESOLVED, and a mandatory add-on gives NO_SUPPORTED_PLAN. (4) FR-1, FR-4, SEM-1 and SEM-11 in review-regressions exist and cover mandatory add-ons and the order of caller plans. (5) In the UI, view-model and components tests render the recommended plan, the tie list ('Plans that work equally well') and the latest request time. In the infeasible case they show the reason and never suggest raising the budget. ExitPlan.tsx maps every entry in v.ties, so none are dropped. I ran: npx vitest run --project unit over oracle, fea…
- Evidence:
  - packages/engine/test/oracle.test.ts Case C 'access through expiry...' (recommended plan worlds have access SAT and total 0; ties include 2026-12-04T23:59:59Z) and 'the plan search never relaxes the budget (F09)'
  - packages/engine/test/engine.prop.ts 'I8: plan search never relaxes the budget or any intent field' (property; ran 13/13 passed)
  - packages/engine/test/features.test.ts 'F13 / F09 option and add-on rescue' ('removing an optional add-on is proposed only when its optionality is evidenced; unknown blocks a definite answer')
  - packages/engine/test/review-regressions.test.ts FR-1, FR-4, SEM-1 (mandatory add-ons never dropped), SEM-11 'plan-query output is invariant to the order of caller plans'
  - packages/ui/test/view-model.test.ts 'feasible: earliest robust plan, latest request S+96h−1s, tie reported', 'infeasible (access ends on request): reason given, budget never suggested to change'; components.test.tsx 'ExitPlan (F07/F09)' 'feasible: plan, tie and latest request', 'infeasible: no plan, reason, never suggests raising the budget'
  - Wired: ExitPlan 'Plans that work equally well' and 'Every plan we checked' table in panel and preview
- Gaps:
  - Registry 'rank fewest changes then documented tie-break': edits/Δt metric is tested for witnesses, but no explicit test that plan ranking prefers 1-edit over 2-edit plans (e.g., cancel-time only vs cancel-time + add-on removal)
  - Ties are shown in UI but no e2e renders a tied-plan list on the real store
  - No test in the repo asserts that ranking prefers fewer edits (e.g. 1-edit onetime+addon over a 2-edit, cheaper onetime-only plan). I confirmed it only with a throwaway scratch test; a regression test should be added.
  - The F09 row in docs/STATUS.md at HEAD is stale ('IN_PROGRESS ... UI pending') even though ExitPlan is wired and tested.
  - No e2e renders a tied-plan list on the real store. §7 asks only for CI proof, so this does not block PASS for H.
  - Ranking puts fewer edits ahead of a lower worst total, so a pricier plan with fewer changes can be recommended over a cheaper one. This follows the spec but should be documented in the UI text or an ADR.
  - PASS covers the H scope only; the registry tier also lists P1–3.
- Next slice: Add a pure test in packages/engine/test/features.test.ts: offer with an optional evidenced add-on and Case C timing where both 'cancel earlier' (1 edit) and 'cancel earlier + drop add-on' (2 edits) are robust; assert planSearch.recommended has edits 1, the 2-edit plan is not in ties, and ties are ordered by the documented key (Δt then planId). Mirror in packages/ui/test/components.test.tsx that ExitPlan lists exactly the tied plans.

## F10 — PARTIAL

- Ledger before audit: PARTIAL — engine + ReversibilityMap UI, oracle $130/$180/$240; panel wiring only with labelled fake compile; real pages lack minimum-term/exit-fee extraction
- Auditor: PARTIAL; recorded: **PARTIAL**
- Scope: E (G6). Not in H-core/H-target. Section 7: $130/$180/$240 under section 3.13 assumptions; missing fee trigger -> unknown. Registry adds a milestone timeline of refund windows, exit fees, retained access and irreversible cost.
- Skeptic verdict: I checked this at HEAD f2416e0. The cited evidence exists and tests what it claims to test. - **Engine tests:** `packages/engine/test/features.test.ts` lines 60-90 call the real pure `evaluate()` on the fictional `f10Offer`. The totals are exact in minor units: 13000 after 1 paid month, 18000 after 6, and 24000 after 12 with fee `{kind:'none'}`. When the minimum term is unknown, the total is null and the result names `option:monthly.minimumTermPeriods`. When the fee formula is unknown, the total is also null. The `maxExitFee` check gives VIOL. - **UI tests:** `packages/ui/test/reversibility.test.tsx` runs `reversibilityView` on the real engine. The rows read $130.00, $180.00 and $240.00, and one test checks each row against a direct `evaluate()` call. Other tests cover the rounding range, the unknown cases, the accessible table, the stale page and the banned-words check. - **Test run:** I ran `npx vitest run --project unit` on the engine features, UI reversibility and panel-scan test files: 3 files, 40/40 passed. - **Fixtures:** The expected values are in test fixtures, not in runtime code. No fake model is involved; the engine is deterministic. This meets the REVIEW_AND_PLAN §7 CI row for F10 ($130/$180/$240; a missing fee trigger gives unknown). It does not meet the full FEATURES.md registry entry, which asks for "a timeline of known refund windows, exit fees, retained access and irreversible cost by milestone". The map only shows the exit fee and the total for each paid month. The feature also cannot be reached on a real page. In `packages/extract/src/compile.ts` lines 374-375, `minimumTermPeriods` and `exitFee` only ever come out as `not_applicable` or `unknown`. Because of that, `hasExitTerms` never returns true for an extracted offer. The panel test file says it…
- Evidence:
  - packages/engine/test/features.test.ts describe 'F10 minimum term with 50% remaining-charge exit fee': 'exit after 1 paid month: 2000 + 11000 = 13000', 'exit after 6 paid months: 12000 + 6000 = 18000', 'exit after 12 paid months: 24000, no fee', 'missing fee trigger (minimum term unknown) → total unknown', 'missing fee formula → total unknown', 'maxExitFee constraint uses the computed fee'
  - packages/ui/src/components/ReversibilityMap.tsx (each row is a real engine evaluate(); unevidenced rounding shown as a floor..ceil range; unknown amounts never $0)
  - packages/ui/test/reversibility.test.tsx: 'oracle: $130 after 1 paid month, $180 after 6, $240 after 12', 'each row equals a direct engine evaluation of the same plan', 'unevidenced rounding: ... ranges, never the favourable floor', 'missing fee trigger (minimum term unknown) → unknown fee and total', 'stale page: no numbers', 'no banned assurance/accusation words'
  - apps/extension/src/panel/App.tsx:228 renders <ReversibilityMap> when hasExitTerms(offer). apps/extension/test/panel-scan.test.tsx 'panel: F10 ReversibilityMap wiring': not shown for H-extractor offers; shown only with a FAKE compile that returns the engine F10 fixture offer
  - packages/extract/src/compile.ts:374-375: minimumTermPeriods/exitFee are only ever not_applicable (one-time or evidenced absence) or unknown, never observed. So the map never appears on a real captured page
  - Not wired in apps/web/preview (PreviewPanel uses DecisionFlow only). No e2e spec covers it
  - Ran: npx vitest run --project unit (engine features/oracle, records, ui reversibility/components/review-regressions, extension panel-records/panel-scan): 12 files, 229/229 passed
- Gaps:
  - Registry timeline is incomplete: no refund windows, no retained-access column and no 'irreversible cost by milestone'. The map only shows the exit fee and the total per paid month
  - No extractor rule derives an observed minimum term or exit-fee percentage from page text, so the feature cannot appear on any real or fictional store page. Panel proof uses a labelled fake compile
  - No store scenario with a minimum term and exit fee exists, so there is no Chromium e2e
  - The panel proof imports the engine test fixture (packages/engine/test/fixtures.js) into apps/extension/test. This is test-only and acceptable, but it confirms there is no runtime path that produces F10 data.
  - The registry's 'reuse cashflow engine' wording is met, but the refund-window and retained-access milestones (F07/F24 data) are not merged into the map.
  - No real-Chromium or store-scenario proof exists, and none has been attempted for F10.
- Next slice: Add a fictional store scenario 'gym-minimum-term' (apps/web/store/src/scenarios.ts: $20/mo, 12-month minimum term, 'a fee of 50% of the remaining payments if you leave early'). Add narrow extract rules (packages/extract/src/derive.ts + rules.ts) that turn the exact minimum-term and remaining-fraction wording into observed facts with exact quote refs, with unknown rounding. Add extract unit tests (positive, paraphrase-negative, missing-trigger -> unknown) and one store-pipeline e2e case asserting the panel table shows a $130 / $180 range / $240 band. Retained-access/refund-window columns stay…

## F11 — PARTIAL

- Ledger before audit: NOT_STARTED
- Auditor: PASS; recorded: **PARTIAL**
- Scope: H-target (manual per-session) at G2: two manually entered intent profiles give different results on the same offer; no profile persisted in H. E: encrypted persistent profile, revisions, delete/reset, optional N3 interpretation.
- Skeptic verdict: The cited H-scope evidence is real, but it does not support an overall PASS. REVIEW_AND_PLAN.md §7 says: "The full registry criteria (FEATURES.md) remain the E/P definition of PASS; meeting H only makes a feature PARTIAL overall." FEATURES.md line 77 names F11 as an H thin implementation that may be PARTIAL. CLAUDE.md says "PARTIAL if full feature not done." The registry criteria still unmet are a local encrypted profile, per-purchase overrides, revisions, delete/reset (and proof that it removes app-managed data), and confirmation of N3 natural-language ambiguity. All of these are NOT_STARTED, and the auditor's own gap list says so. What I checked at f2416e0: (1) packages/ui/src/components/IntentForm.tsx exists. It has budget, horizon, access-until, renewal-policy and quantity fields, then Review and Confirm. confirm() validates again and parses with IntentSchema. Any field change calls set(), which puts the form back in 'edit' and clears the preview. (2) I ran `npx vitest run --project unit packages/ui/test/components.test.tsx -t IntentForm`: 4 tests passed. The two-profile test runs the real domain `evaluate` on the caseB engine fixture (test-only, not a runtime answer key). The strict profile from the form gives VIOLATION_FOUND and the relaxed profile gives SUPPORTED_IN_MODEL. (3) In apps/extension/src/panel/controller.ts, `#intent` is a private in-memory field, setIntent throws if the intent is not explicitlyConfirmed, and it re-runs only the engine. (4) A grep for chrome.storage, localStorage, sessionStorage and indexedDB in apps/extension/src and packages/ui/src finds nothing. (5) tests/e2e/panel-flow.spec.ts has the confirm-intent → engine verdict flow. I did not run it (Playwright is out of scope for this check). So the H acceptance in REVIEW §7 is met at CI le…
- Evidence:
  - packages/ui/src/components/IntentForm.tsx: manual requirement fields (budget, horizon, access-until, renewal policy, quantity). Emits an Intent only after a separate Review + Confirm step and only when it passes IntentSchema with explicitlyConfirmed: true. Any edit after review returns to editing
  - packages/ui/test/components.test.tsx describe 'IntentForm (F11/F12)': 'cannot emit an unconfirmed intent: review alone never calls onConfirm; editing after review cancels it'; 'review + confirm emits a schema-valid, explicitly confirmed intent that the engine accepts' (F11: on the same offer, the strict profile gives VIOLATION_FOUND and the relaxed profile gives SUPPORTED_IN_MODEL); 'invalid amou…
  - apps/extension/src/panel/controller.ts:71,146-151: intent is held in a private field in memory only, setIntent refuses an unconfirmed intent, and an intent change re-runs only the engine. grep finds no chrome.storage/localStorage/sessionStorage/indexedDB use in apps/extension/src or packages/ui/src (IndexedDB appears only in packages/records/src/store.ts, which the panel does not enable)
  - Wired in the extension panel and the web preview via DecisionFlow (packages/ui/src/components/DecisionFlow.tsx). e2e: tests/e2e/panel-flow.spec.ts 'capture → rules-only extraction → confirmed intent → real engine decision ...'; tests/e2e/store-pipeline.spec.ts runs the trial/meal-kit/'needs access 6d' intents against the same pages
- Gaps:
  - No automated test asserts non-persistence (for example, a fresh panel after reload has no intent, or a storage spy sees zero writes). Today this rests on code inspection plus grep
  - The panel e2e never changes the profile on one captured page and checks that the rendered outcome changes (the two-profile proof is unit-level only)
  - E scope NOT_STARTED: encrypted persistent profile, revisions, delete/reset, per-purchase overrides, N3 natural-language interpretation with confirmation
  - The 'relaxed' second profile in the unit test is built in code by spreading the confirmed intent ({...i, maxTotal: undefined, recurrencePolicy: 'recurring_ok'}). It is not entered and confirmed through IntentForm, so the claim 'two manually entered profiles' is only partly shown through the UI.
  - The two-profile difference uses the engine fixture caseBOffer, not an offer captured or extracted in the panel. No e2e shows one captured page giving two different rendered verdicts.
  - No automated non-persistence check (no storage spy, no reload check). It rests on grep and code inspection only, and only covers apps/extension/src and packages/ui/src.
  - I did not run panel-flow.spec.ts or store-pipeline.spec.ts in this check, so the e2e wiring claims are NOT RUN here.
  - STATUS.md still shows F11 as NOT_STARTED, which does not match the code. The correct entry is PARTIAL (H manual per-session scope, CI only).
  - E-scope registry criteria are not started: encrypted persistent profile, revisions, delete/reset that removes app-managed data, per-purchase overrides, and N3 natural-language interpretation with a confirmation step.
- Next slice: Add to apps/extension/test/panel-app.test.tsx a test that confirms intent A on the honest-trial fixture (expect 'Conflicts'), uses 'Change requirements' to confirm intent B (recurring OK, no budget; expect a different pill), then remounts the panel and asserts the intent form is empty. Add spies on chrome.storage, localStorage and indexedDB.open asserting zero calls. That closes the H evidence; E persistence waits for F33 panel enablement.

## F12 — PASS

- Ledger before audit: IN_PROGRESS — engine side CI (oracle A); UI pending
- Auditor: PASS; recorded: **PASS**
- Scope: H-core (G1/G2): oracle A $69.97 with three deliveries fails a one-box/<=$25 intent; a missing recurrence fact prevents a match; an honest one-time offer passes with coverage complete. Registry scope is H P1–2.
- Skeptic verdict: I checked this against HEAD f2416e0 and made no edits. F12 can be called PASS for its stated H scope (H-core, proof type CI). It should not be read as proof of real-page behaviour. The two requirement texts say the same thing. FEATURES.md line 20 and REVIEW_AND_PLAN §7 line 285 both ask for three results, and the CI tests cover each: - $69.97 across three deliveries fails a one-box, $25-or-less intent. - A missing recurrence fact prevents a match. - An honest one-time offer passes with coverage complete. Because the H criterion and the full criterion match, the §7 rule that "meeting H only makes PARTIAL" does not lower the status here. What I confirmed in packages/engine/test/oracle.test.ts: - **Case A, selected intro option:** asserts `state === 'VIOLATION_FOUND'`, total minor 6997, cash flows 999/2999/2999, definite witnesses exactly `['max_total','quantity']`, coverage `{complete:true,gaps:[]}`, and that 4298 never appears in the output. - **Missing recurrence:** a one-time option with `recurring: unk()` gives `state === 'UNRESOLVED'` and a recurrence verdict of `UNK`. - **One-time option at a $30 budget:** `evaluate` gives `SUPPORTED_IN_MODEL` with total 2699. In engine/src/aggregate.ts:152, that state is only returned when `coverage.complete && allSat`, so "within coverage" is enforced by the code. - **Extra negatives:** an incomplete option list gives UNRESOLVED; unknown extra fees give UNRESOLVED with a null total. The inputs come from test-only files (packages/engine/test/fixtures.ts and packages/ui/test/cases.ts). The engine is pure and deterministic, with no AI or fake adapter involved, so this is not a fixture answer key standing in for inference. I ran `npx vitest run --project unit` on oracle.test.ts, view-model.test.ts and review-regressions.test.tsx: 3 f…
- Evidence:
  - packages/engine/test/oracle.test.ts 'Case A — meal kit': 'selected intro option: VIOLATION_FOUND on quantity and budget, total 6997 exactly' (coverage complete, witnesses max_total + quantity); 'user raises budget to $30: the $26.99 one-time option is SAT and recommended' (evaluate -> SUPPORTED_IN_MODEL, total 2699); 'missing recurrence evidence prevents a match (F12)' (UNRESOLVED, recurrence UNK…
  - Distinct unacceptable, unresolved and supported states: VIOLATION_FOUND / UNRESOLVED / SUPPORTED_IN_MODEL, rendered as Conflicts / Depends / Matches (packages/ui/test/view-model.test.ts state labels)
  - UI: packages/ui/src/components/CrashTestCard.tsx shows the state pill, conflicts and requirement rows; packages/ui/test/review-regressions.test.tsx '9 — F15 expectations vs terms' > 'meal kit: budget and quantity mismatch; renewal consistent; unset requirements omitted'
  - Panel: apps/extension/src/panel/controller.ts:189 runs evaluate/planExits/trueTotal on the captured offer and the confirmed intent. e2e tests/e2e/store-pipeline.spec.ts 'meal kit A/B: no "saving" across unequal quantities ...' (crash pill is never 'Matches' for the $25 / exactly-1 intent) and 'honest trial A: the crash test shows the conflict ...'. tests/e2e/preview-flow.spec.ts 'honest trial: ..…
  - Ran: unit 229/229 passed (includes oracle.test.ts and features.test.ts)
- Gaps:
  - The meal-kit e2e asserts only that the pill is not 'Matches'; it does not assert 'Conflicts' or the budget and quantity mismatch rows in real Chromium
  - No real-page e2e of an honest one-time selection reaching 'Matches' (the store's one-time option is not selected in any pipeline case)
  - STATUS.md row is stale (says UI pending)
  - STATUS.md line 116 says the meal-kit '$25-or-less intent conflicts', but the store-pipeline e2e only asserts the pill is not 'Matches'. Either the real-page claim is overstated or the test is too weak. Either way, real-Chromium evidence of VIOLATION_FOUND/'Conflicts' for the captured meal-kit page is missing.
  - The e2e evidence in STATUS (31 tests, 3/3 runs) was recorded at 5e72d38, not at HEAD f2416e0, and I did not re-run it here.
  - The F12 row in STATUS.md (line 37) still says IN_PROGRESS / 'UI pending' and needs updating, with this PASS limited to the CI engine scope.
  - I ran only the 3 cited unit files (84/84 passed). I did not re-run the full suite to confirm the cited 229/229.
  - No real-page or e2e case selects the store's honest one-time option, so the SUPPORTED_IN_MODEL/'Matches' path is shown only in engine CI, never in the panel on a captured page.
- Next slice: In tests/e2e/store-pipeline.spec.ts, tighten the meal kit A test: expect o.crash.pill === 'Conflicts' and expectations containing 'Mismatch Your budget' and 'Mismatch The quantity you want'. Add a 'mealkit-intro-a [one-time selected, $30]' case via the store's option control asserting 'Matches'. Then update the STATUS row.

## F13 — IN_PROGRESS

- Ledger before audit: IN_PROGRESS — engine side CI; UI/F32 pending
- Auditor: PARTIAL; recorded: **IN_PROGRESS**
- Scope: H-target (simple), G1/G2: $26.99 one-time matches only after the user edits the budget to $30; an incomplete option list is labelled; an unknown discount dependency gives no definite recommendation. E: multi-control dependencies; F32 verifies the selected state.
- Skeptic verdict: I checked this at HEAD f2416e0 without editing anything. The engine evidence is real. The tests in packages/engine/test/oracle.test.ts (around lines 31-65) and the 'F13 / F09 option and add-on rescue' test in packages/engine/test/features.test.ts (line 117) exist and assert what the claim says: at $25 with a complete option list the result is NO_SUPPORTED_PLAN with recommended null; with an incomplete list it is UNRESOLVED with planSearch.message 'no matching option among inspected choices'; at $30 the one-time option is recommended at a worst-case total of 2699 minor units, and the same search at $25 still recommends nothing; an add-on with unknown optionality gives UNRESOLVED, no recommendation and a missing_field gap. packages/extract/test/e2e.test.ts also covers a compiled capture (optionsComplete false gives UNRESOLVED). All three files pass: 63/63 with `npx vitest run --project unit`. These are deterministic engine tests on synthetic data, not a fake model or a hidden answer key. PARTIAL still claims too much, for four reasons: (1) Nothing reaches the user. apps/extension/src/panel/controller.ts:189 calls planExits(input) without searchOptions, and nothing in apps/ or packages/ui passes it. So no option-change recommendation and no incomplete-list label is ever shown. The copy at packages/ui/src/view-model.ts:600 exists, but no test exercises it. The acceptance wording 'incomplete option list is labeled' is only met at the engine-output level. (2) One acceptance criterion is not modelled at all. 'An unknown discount dependency → no definite recommendation' has no discount or dependency type in the domain. Unknown add-on optionality is a stand-in, not the criterion. (3) The gate is G1/G2, and G2 is the private extension, which is IN_PROGRESS. F13 depends on F12, w…
- Evidence:
  - packages/engine/test/oracle.test.ts: 'option search at $25: NO_SUPPORTED_PLAN when options are complete'; 'option search at $25 with an incomplete option list: UNRESOLVED, no matching option among inspected choices'; 'user raises budget to $30: the $26.99 one-time option is SAT and recommended (budget never auto-relaxed)'; 'option change with an incomplete option list is not SUPPORTED even when S…
  - packages/engine/test/features.test.ts 'F13 / F09 option and add-on rescue': removing an add-on is proposed only when its optionality is evidenced; unknown optionality -> UNRESOLVED, no recommendation; mandatory -> NO_SUPPORTED_PLAN
  - packages/ui/src/view-model.ts:600 has copy for the incomplete-option message ('No option we could see on the page fits ...'), but no UI test exercises it (grep for searchOptions or 'inspected choices' in packages/ui/test and apps/extension/test finds nothing)
  - apps/extension/src/panel/controller.ts:189 calls planExits(input) WITHOUT searchOptions, so option search never runs in the panel or preview
  - packages/extract/src/compile.ts:28,570: optionsComplete is always false for captured offers
- Gaps:
  - Not user-visible: the panel and preview never call planExits with searchOptions:true, so no option-change recommendation or incomplete-list label is ever rendered
  - No UI or component test of an option-switch recommendation or of the incomplete-option label
  - 'Discount dependency' is not modelled in the domain (no discount/dependency type in packages/domain/src/offer.ts). Only add-on optionality stands in for it
  - F32 selected-state verification is not involved (F32 NOT_STARTED)
  - Real captures always set optionsComplete false (packages/extract/src/compile.ts:28,570), so once search is wired in, a captured page can never get a SUPPORTED option-change recommendation. The '$26.99 matches at $30' result can only be reached with hand-built offers where optionsComplete is true, never from a capture.
  - Dependency F12 is IN_PROGRESS in STATUS.md, and F09 (same shape: engine only, UI pending) is IN_PROGRESS. Marking F13 PARTIAL would rank it above its own dependency and its peers.
  - No property test specific to F13 checks that the budget is never relaxed during option search. The engine.prop.ts tests use searchOptions:true for other properties, and the never-relax-budget property is credited to F09.
- Next slice: In apps/extension/src/panel/controller.ts #compute, call planExits({ ...input, searchOptions: true }) (engine only; the result already carries optionsComplete:false -> UNRESOLVED). Make sure ExitPlan/decisionView renders 'Switch to <option>' plus the incomplete-list reason. Add a packages/ui/test component test (oracle A at $25 incomplete -> label shown, no recommendation; at $30 complete -> 'Switch to One-time box') and a store-pipeline e2e on mealkit-intro-a asserting the label. Modelling a discount dependency is a separate domain-schema change, coordinated first.

## F14 — NOT_STARTED

- Ledger before audit: NOT_STARTED
- Auditor: NOT_STARTED; recorded: **NOT_STARTED**
- Scope: E (G6): registry criteria — a neutral read-only F30 view where the consumer selects or confirms choices independently, compared with the F12 original selection; no preselection, no merchant change, accessible opt-out, no manipulation score from a single user.
- Evidence:
  - grep -rniE 'consent ?replay/F14/neutral selection' over packages/*/src, apps/extension/src, apps/web/preview/src and apps/web/store/src finds nothing
  - Prerequisites present: F30 PlainLanguageView (packages/ui/src/components/PlainLanguageView.tsx, IN_PROGRESS) and the F12 engine with offer.selectedOptionId / addOns[].initiallySelected in the domain
- Gaps:
  - No neutral replay view
  - No independent selection capture
  - No comparison against the original page selection
  - No explanation of a differing choice
  - No test of 'price/terms unchanged' or of accessible opt-out
- Next slice: Add packages/ui/src/components/ConsentReplay.tsx: lists the inspected options and add-ons from the Offer with NO preselection (all unchecked radios/checkboxes), quote-first via PlainLanguageView. On confirm, compare the user's selection with offer.selectedOptionId and initiallySelected add-ons in a pure view-model function (no engine change, no merchant DOM writes). Show 'You chose X; the page had Y selected' or 'Same as the page'. Add jsdom tests: different selection explained, same respected, totals unchanged (trueTotal of the original offer identical), skip/opt-out button, no score wording…

## F15 — PARTIAL

- Ledger before audit: IN_PROGRESS — engine side CI; UI pending
- Auditor: PASS; recorded: **PARTIAL**
- Scope: H-target (G1/G2): a confirmed 'no renewal' belief vs an evidenced recurrence clause shows a mismatch; an unknown clause shows uncertainty; the text never attributes intent. E: richer neutral replay (F14).
- Skeptic verdict: I checked the evidence at HEAD f2416e0. The H-scope behaviour is real, but I would not call F15 PASS. What holds up: (1) packages/engine/src/index.ts:134 reconcileExpectations is pure and deterministic. It returns 'mismatch' only when a definite witness exists in the relevant worlds (the recommended or baseline plan, or every plan for a per-plan check). It returns 'consistent' only when coverage is complete and the state is SUPPORTED_IN_MODEL, VIOLATION_FOUND or NO_SUPPORTED_PLAN. In every other case it returns 'uncertain'. (2) The test packages/engine/test/features.test.ts:133-139 runs the real evaluate() on synthetic case-B fixtures. With recurrencePolicy 'no_auto_enrolment' and an evidenced completion-effective recurrence, recurrence is 'mismatch'. With recurring unk(), it is 'uncertain'. packages/engine/test/review-regressions.test.ts:179 (FR-5) checks that an incomplete decision never gives 'consistent'. (3) The UI calls expectationsView, which uses fixed templates only ('The terms conflict with your renewal preference.' and similar) and the CONSTRAINT_LABELS ('your renewal preference'). No model text reaches these rows, so the wording is neutral and keeps the user's expectation separate from the merchant's terms. CrashTestCard renders them under 'What you asked for vs what the terms say', and DecisionFlow uses CrashTestCard. (4) Expectations are explicitly confirmed: the domain IntentSchema requires explicitlyConfirmed: z.literal(true), and validate.ts enforces it. (5) The UI tests in packages/ui/test/cases.ts use real engine outputs, not a hand-made answer key. (6) I ran `npx vitest run --project unit` on the engine features test, the engine regressions test, the UI regressions test and the UI components test: 181/181 passed. I did not re-run the full set of 229…
- Evidence:
  - packages/engine/src/index.ts reconcileExpectations (neutral wording; 'consistent' only with complete coverage and a decisive state)
  - packages/engine/test/features.test.ts 'F15 expectation reconciliation' > 'confirmed "no renewal" vs an evidenced recurrence → mismatch; unknown clause → uncertain'
  - packages/ui/src/view-model.ts expectationsView (only requirements the user set; labelled 'Your …'; Consistent / Mismatch / Unclear) rendered by packages/ui/src/components/CrashTestCard.tsx
  - packages/ui/test/review-regressions.test.tsx '9 — F15 expectations vs terms': 'meal kit: budget and quantity mismatch; renewal consistent; unset requirements omitted'; 'ambiguous trial: budget is "Unclear", never mismatch'
  - packages/ui/test/components.test.tsx 'banned assurance words and raw enums never render' (BANNED_PHRASES in packages/ui/test/cases.ts)
  - e2e real Chromium: tests/e2e/store-pipeline.spec.ts 'honest trial A: the crash test shows the conflict between a $0 / no-renewal intent and the disclosed $119.88 renewal' asserts expectations include 'Mismatch Your renewal preference'
  - Wired in the extension panel and the web preview (both via DecisionFlow -> CrashTestCard)
  - Ran: unit 229/229 passed
- Gaps:
  - No explicit test that expectation rows avoid intent-attributing words (e.g. 'misled', 'hid', 'trick'). Only the generic banned-assurance list is checked
  - E: richer neutral replay depends on F14 (NOT_STARTED)
  - STATUS.md row is stale (says UI pending)
  - No UI or e2e test renders the renewal row as 'Unclear' for an unknown recurrence clause. The 'unclear' rendering is only tested on the budget row (ambiguousB).
  - No test checks that expectation rows avoid words that attribute intent. Neutrality rests on reading the fixed templates in view-model.ts expectationsView and copy.ts CONSTRAINT_LABELS.
  - The mismatch row does not link to the evidence quote (F25) that produced the conflicting witness. The comparison with 'F25 evidence' is indirect: the evidence appears elsewhere in the card, not on the expectation row.
  - The e2e result for 'Mismatch Your renewal preference' was not re-run here. It relies on the STATUS record of 3/3 runs at 5e72d38.
  - The STATUS.md F15 row still says IN_PROGRESS / 'UI pending' and needs updating to PARTIAL, with H scope met and E replay blocked on F14.
- Next slice: Add a packages/ui/test assertion that every expectationsView row text for all ALL_CASES excludes an intent-attribution word list (misled/hid/trick/deceiv/intended/on purpose). Update the STATUS row to PASS (H scope, CI + e2e).

## F17 — PARTIAL

- Ledger before audit: IN_PROGRESS — event-sourced status + panel timeline (jsdom + Chromium e2e); persistent encrypted storage off
- Auditor: PASS; recorded: **PARTIAL**
- Scope: H-target (G4): event-sourced status; 'request received' keeps cancellation open; effective evidence advances it; duplicate and out-of-order events idempotent (property). E: reminders and dashboard.
- Owner-blocked: Persistent receipts in the panel wait on the owner G4 real-Chrome restart verification of F33 (not required for F17 H acceptance)
- Skeptic verdict: I checked this at HEAD f2416e0 without editing anything. The H-tier acceptance is met in CI, but an overall PASS can't be defended. Defensible status: PARTIAL. What holds up: - `packages/records/src/status.ts` is a real, pure function that works out status from the event log. It checks every event against the schema, collapses duplicates by `dedupeKey`/id and keeps a conflict when the content differs, resolves correction chains in recording order, and puts events with unknown times in a separate group. It excludes `simulated` events in real mode. A cancellation request never sets the effective flag. - `packages/records/test/status.test.ts` asserts each cited behaviour directly, with no fake adapter and no fixture answer key in runtime code. I re-ran it with the panel test: 26/26 passed. - `packages/records/test/status.prop.ts` has 3 fast-check properties: permutation and duplication invariance (300 runs), completion advanced only by a non-simulated effective event, and correction-chain parity. I re-ran them: 3/3 passed. - The panel test asserts that a cancellation request is stored as `user_report`, shows "Cancel requested (not yet confirmed)", and never shows "cancelled". This meets the H acceptance in REVIEW_AND_PLAN §7, row F17: "request received keeps the cancellation open; effective evidence advances it; duplicates and out-of-order events are idempotent (property)". The proof type there is CI. Why it is not PASS: 1. REVIEW_AND_PLAN §7 says: "The full registry criteria (FEATURES.md) remain the E/P definition of PASS; meeting H only makes a feature PARTIAL overall." 2. FEATURES.md lists F17 as "H P4; E reminders/dashboard". The E part (alarms, reminders, the F38 dashboard) is NOT_STARTED. 3. FEATURES.md line 77 names F17 among the thin H implementations that "may be…
- Evidence:
  - packages/records/src/status.ts (deriveStatus, correction chains, conflict handling)
  - packages/records/test/status.test.ts 'F17 event-sourced status': "'request received' keeps the cancellation open: CANCEL_REQUESTED, never effective"; 'only CANCEL_EFFECTIVE_OBSERVED advances completion; user_report is labelled'; 'duplicates (same dedupeKey, same content) collapse; same key with different content is a reviewable conflict'; 'out-of-order events are sorted by occurredAt; unknown tim…
  - packages/records/test/status.prop.ts 'F17 property: permutation and duplication invariance' (3 properties). Ran npx vitest run --project property: 3/3 passed
  - Panel: apps/extension/src/panel/ReceiptPanel.tsx ('I requested cancellation', 'I saw a cancellation confirmation', 'I saw a charge'); apps/extension/test/panel-records.test.tsx "user-reported cancellation request → 'Cancel requested (not yet confirmed)', never 'cancelled'; stored as user_report"
  - e2e: tests/e2e/panel-records.spec.ts 'save a record → user-reported charges reconciled → draft → .ics download; zero egress; axe clean' (asserts 'Cancel requested (not yet confirmed)' and 'You reported: …')
  - Not in the web preview (PreviewPanel has no record step)
  - Ran: unit 229/229 passed (includes packages/records/test/*)
- Gaps:
  - The panel keeps receipts in memory only ('Records are kept in this panel’s memory only'). The encrypted F33 store exists but is not enabled in the panel, and the owner Chrome restart is NOT RUN
  - The e2e never clicks 'I saw a cancellation confirmation' to show the effective state advancing in real Chromium (covered in unit tests only)
  - E: reminders via alarms and the dashboard (F38) are NOT_STARTED
  - REVIEW §7 says meeting H alone makes a feature PARTIAL overall, so the E scope (reminders, alarms, F38 dashboard) blocks PASS.
  - The registry builds F17 on 'F33 + lifecycle event store'. F33 is PARTIAL, the panel is memory-only, and the owner's desktop Chrome restart test is NOT RUN, so there is no persistent lifecycle store in the product path.
  - The registry phrase 'deadlines/observations derived from commitments' has no deadline output in deriveStatus. Deadline logic exists only in ics.ts and receipt.ts (F42/receipt), not in the F17 status derivation.
  - When a user reports seeing a confirmation, the panel pill reads 'Cancellation confirmed on page', with a separate 'Everything below is what you reported.' label. The pill wording could read as an observed status rather than a user report; worth a UX review against 'no back-end status claim'.
  - The e2e test never clicks the effective-cancellation button in real Chromium; only jsdom covers that step.
  - STATUS.md currently lists F17 as IN_PROGRESS, not PARTIAL or PASS.
- Next slice: Extend tests/e2e/panel-records.spec.ts (or panel-records.test.tsx) by one step: after 'I requested cancellation', click 'I saw a cancellation confirmation' and assert the pill changes to the effective-observed wording, still labelled as a user report. Click it twice and assert one timeline entry (duplicate collapse in the UI). Then update the STATUS row.

## F18 — PARTIAL

- Ledger before audit: IN_PROGRESS — reconciliation pair merged; zone-fallback fix in flight
- Auditor: PASS; recorded: **PARTIAL**
- Scope: H-target (G4): the oracle D pair (modelConsistency, intentConsistency) is correct for 4 cases: disclosed rise, one-time charged again, different plan, unknown date. Registry scope is H P4.
- Skeptic verdict: I can confirm the narrow §7 oracle in CI, but not the full F18 row in FEATURES.md, so the defensible status is PARTIAL, not PASS. What holds: - packages/records/src/reconcile.ts implements REVIEW §3.12 as written. A charge is consistent only on the same currency and the exact minor-unit amount. Currency is never converted. Plan, merchant, date and zone are checked. The modeled day window is widened only by an evidenced posting delay. The result is the pair (modelConsistency, intentConsistency) and is never merged. - packages/records/test/reconcile.test.ts covers all 4 oracle D cases from IMPLEMENTATION_PLAN §6.7: - disclosed rise: $14.99 is consistent (recurring#0), intent SAT; - one-time charged again: a discrepancy candidate; - different plan, unknown plan and other merchant: unresolved; - unknown date and unknown amount: unresolved. It also has negative cases: currency mismatch, a date with no zone, no evidenced posting delay, outside the horizon, a duplicate charge, and a saved decision with no evidenced zone (coverage gap: unresolved, never a discrepancy). - The fixtures build saved decisions by running the real pure engine (evaluate). There are no hand-written worlds, and the expected answers live only in the test files. There is no fake adapter and no runtime answer key. - I ran `npx vitest run --project unit` on reconcile.test.ts and panel-records.test.tsx: 34/34 passed. - The panel jsdom tests assert that the pair is shown as two statements and that the draft is read-only and grounded. Why not PASS: 1. FEATURES.md F18 says reconciliation compares saved intent, modeled worlds, observed invoice AND cancellation events. In packages/records/src/status.ts, only CHARGE_OBSERVED events go to reconcileAll. A reported CANCEL_EFFECTIVE_OBSERVED (cancelEffectiveAt) is ne…
- Evidence:
  - packages/records/src/reconcile.ts (reconcile, reconcileAll; exact amount match, explicit zone handling, currency never converted)
  - packages/records/test/reconcile.test.ts 'F18 oracle D': 'disclosed rise: $14.99 during the disclosed period → consistent (recurring#0), intent SAT'; 'the pair is never merged: user intended no renewal charge → consistent with the model, VIOL for the intent'; 'one-time charged again: discrepancy candidate once the purchase charge is accounted for'; 'different plan → unresolved; unknown plan → unre…
  - Panel: apps/extension/test/panel-records.test.tsx: "charge matching the disclosed renewal → 'matches terms' (pair shown as two statements)"; "one-time purchase charged again → 'doesn't match what you saved' + a grounded, read-only draft"; "merchant zone not stated → mismatching charge stays unresolved (never a discrepancy)"
  - e2e real Chromium tests/e2e/panel-records.spec.ts: a $119.88 charge on the renewal day -> 'Compared with the terms you saved: this matches' AND 'Compared with what you asked for: it doesn’t fit' (registry: inside the modeled worlds but outside intent)
  - Ran: unit 229/229 passed
- Gaps:
  - Charges are user-reported only (no invoice/email capture, by design in H)
  - Not in the web preview
  - STATUS.md row is stale (the 'zone-fallback fix in flight' is merged with regression tests)
  - Reported cancellation events (CANCEL_REQUEST/CANCEL_EFFECTIVE) are not used in charge reconciliation (status.ts sends only CHARGE_OBSERVED to reconcileAll). A charge after a user-reported effective cancellation still shows 'matches terms', so the 'cancellation events' scope of the FEATURES.md row is unmet.
  - There is no saved proof or log for the panel-records e2e run in real Chromium. test-results/.last-run.json covers only store-pipeline tests, so the e2e claim cannot be independently confirmed.
  - When the merchant zone is not evidenced, modeledWindow falls back to the UTC day to decide 'consistent'. A charge near midnight could be called consistent even though the actual merchant-zone day differs. Only the discrepancy side is fail-closed (coverage gap: unresolved).
  - The dependencies F17 (Living Receipt) and F12 (Intent Matching UI) are still IN_PROGRESS, and encrypted persistence is off until owner verification.
- Next slice: No H code gap. Update the STATUS row to PASS (H scope, CI + panel e2e) citing the tests above. Optional: one jsdom test asserting a 'different plan' user report renders "can't be matched yet".

## F20 — PARTIAL

- Ledger before audit: NOT_STARTED
- Auditor: PARTIAL; recorded: **PARTIAL**
- Scope: H-target (G4): a disclosed renewal is classed as consistent; an unexplained charge gives a clarification, not an accusation; an unsupported model sentence is rejected by the ADR-007 filter. Proof CI + RR C3. P: real compliant cloud.
- Owner-blocked: G0c real cloud (Firebase project + App Check) for the C3 synthetic review part; real compliant private cloud is P
- Skeptic verdict: I checked this at HEAD f2416e0. The cited files exist and the code is real, deterministic and local. It is not a fake adapter or a fixture answer key. packages/records/src/draft.ts buildRequestDraft builds a fixed-template draft from the reconciliation verdict (modelConsistency is consistent, discrepancy or unresolved, from reconcile.ts). It runs checkDraftGrounded on every draft and throws DraftGroundingError on failure. approveDraft/isApprovalCurrent bind approval to a sha256 of the exact text. I ran `npx vitest run --project unit packages/records/test/draft.test.ts apps/extension/test/panel-records.test.tsx`: 2 files, 19 tests, all passed. The tests assert the claimed behaviour: the disclosed renewal comes out consistent with 'appears to match' and the saved quote, with no wrong/overcharge wording; the unexplained one-time re-charge comes out as a discrepancy with a clarification request and no BANNED_DRAFT_WORDS or accusatory pattern; unresolved asks which plan; ungrounded $3.00 or '5 Mar 2027', 'fraud', 'law' and links are all rejected; label smuggling is blocked; editing the text breaks the approval. The panel jsdom test and the e2e spec (tests/e2e/panel-records.spec.ts, which I did not run, per the instructions) assert the read-only 'Ask the merchant' draft and no fraud/scam/illegal wording. So acceptance criteria 1 and 2 are met in CI for the local-template scope. Criterion 3 ('An unsupported model sentence is rejected by the ADR-007 filter', from REVIEW_AND_PLAN section 7 line 293 and FEATURES line 28) is not met. docs/ADR has only 0001–0006. There is no model path: grep for C3 in packages/ai-cloud/src and apps/web/studio/src returns nothing. The filter is lexical only (digits, banned words, links), so a non-numeric false factual sentence would pass. The real…
- Evidence:
  - packages/records/src/draft.ts buildRequestDraft (local template from reconciliation facts; self-checks via checkDraftGrounded; approveDraft/isApprovalCurrent bind approval to the exact text)
  - packages/records/test/draft.test.ts 'F37/F20 local request draft': 'disclosed renewal: no false claim, quotes the saved terms, asks for confirmation'; 'unexplained charge: asks for clarification, never accuses'; 'unresolved (unknown plan, unknown date): asks which plan the charge relates to'; 'only facts' digits appear'; 'the grounding filter rejects an ungrounded amount/date and legal or accusat…
  - Panel: apps/extension/test/panel-records.test.tsx "one-time purchase charged again → ... grounded, read-only draft with Copy"; e2e tests/e2e/panel-records.spec.ts asserts the 'Ask the merchant' draft text and no /fraud/scam/illegal/cancelled/
  - docs/ADR contains only 0001–0006; there is no ADR-007
  - No C3 prompt or route exists: grep for C3 in packages/ai-cloud/src and apps/web/studio/src finds nothing
- Gaps:
  - The 'unsupported model sentence' filter is lexical only (checkDraftGrounded rejects ungrounded digits, banned words and links). A model sentence with an unsupported non-numeric factual claim (e.g. 'You never disclosed the renewal.') would pass. There is no sentence-to-fact grounding
  - ADR-007 (the filter spec) does not exist
  - No model path at all: no C3 synthetic cloud review prompt, schema or validator in packages/ai-cloud or the studio. A real C3 run is BLOCKED on G0c
  - Not in the web preview
  - docs/STATUS.md line 45 still lists F20 as NOT_STARTED with '—'. The ledger is stale and does not match the code and tests, so it needs updating with a test command and proof paths.
  - In the panel, the disclosed-renewal (consistent) case shows no 'Ask the merchant' button (panel-records.test.tsx line 150). The 'consistent, no false claim' draft is therefore covered only by the unit test, not end to end in the UI.
  - I did not run the Playwright e2e spec tests/e2e/panel-records.spec.ts in this check. The e2e claim rests on reading the spec only.
  - In checkDraftGrounded, grounding fact strings shorter than 3 characters are ignored, and the banned-word list is a fixed regex. Paraphrased accusations (e.g. 'you took my money without telling me') are not caught. That is fine for a fixed template, but it is not enough for model output under the F20 criterion.
- Next slice: Write docs/ADR/0007-draft-grounding.md defining the filter: each sentence must be a known template sentence or carry only fact-list spans. Implement checkSentencesGrounded(text, facts, allowedTemplates) in packages/records/src/draft.ts (pure, no AI), rejecting any sentence that is neither an exact template line nor composed of quoted fact strings. Add tests: an injected 'You never disclosed the renewal.' is rejected, the existing templates pass, and quotes are allowed only verbatim. The C3 synthetic prompt and validator in packages/ai-cloud (studio-only, synthetic facts) come after, gated on…

## F21 — IN_PROGRESS

- Ledger before audit: IN_PROGRESS
- Auditor: PARTIAL; recorded: **IN_PROGRESS**
- Scope: H-core G0/G3. H acceptance (REVIEW §7): real cloud C1 on public/synthetic policy + real local N1 on private fixture with correct inferenceSource (RR); irrelevant FAQ rejected; missing local model fails closed (G0a).
- Owner-blocked: G0b real Nano (N1 on device) and G0c real cloud C1 + App Check; both NOT RUN
- Skeptic verdict: The cited evidence is real. Every cited file and test name exists at f2416e0, and the CI tests pass: `vitest --project unit` on packages/ai-cloud plus extract review-regressions gave 3 files, 72/72 passed; `--project unit-browser-sdk` gave 12/12 passed. They test what is claimed. The guarded adapter returns capability_missing or model_unavailable without reaching the SDK or making a fetch. The node build refuses with sdk_adapter_absent. The cloud adapter refuses text that is not on the public-document allowlist. The UK Monthly FAQ is not applied as an Annual fact. The depcruise rules local-not-cloud, cloud-not-local, extension-no-cloud and web-no-local-ai are present. PARTIAL is still not defensible under the repo's own rules. REVIEW_AND_PLAN §7 says "meeting H only makes a feature PARTIAL overall", so PARTIAL requires the H acceptance criteria to be met. F21's H acceptance (§7 row F21, Proof = RR) requires a real cloud C1 run on a public or synthetic policy and a real local N1 run on a private fixture, each with the correct inferenceSource. FEATURES.md likewise requires "Real cloud analysis + real local extraction on distinct contexts". Neither was done: G0b (real Nano) is BLOCKED because container availability() returns unavailable, and G0c (real cloud with App Check) is BLOCKED pending the owner's Firebase project. All the cloud and local AI evidence uses fake fetch or a fake model, which by the STATUS legend is logic only, never inference. Of the four H criteria, only two (irrelevant FAQ rejected, missing model fails closed) are proven in CI. The feature's core function is also missing from the private product. The panel passes pack={null} (apps/extension/src/panel/App.tsx:207), so "apply validated public facts to private plan/region with F25 and F24" exists only i…
- Evidence:
  - Local lane: apps/extension/src/panel/adapters.ts + main.tsx wire GuardedLocalModel (packages/ai-local/src/guarded-adapter.ts) and rules extraction; tests/e2e/panel-flow.spec.ts 'capture → rules-only extraction → confirmed intent → real engine decision; page change → STALE; zero egress; axe clean' (cited, not run)
  - Missing model fail-closed: packages/ai-local/test/guarded-adapter.browser-sdk.test.ts 'LanguageModel missing → capability_missing, SDK never reached, zero fetches', 'availability unavailable → model_unavailable, no create, zero fetches'; node-sdk-build.test.ts 'refuses with sdk_adapter_absent...'; tests/security/egress.spec.ts 'guarded adapter refuses before the SDK when LanguageModel is missing;…
  - Cloud lane separate: apps/web/studio (logic.ts, firebase.ts) + packages/ai-cloud (cloud-adapter.ts, prompts/c1.ts); cloud-adapter.test.ts 'refuses any text that is not byte-identical to an allowlisted public document (zero fetches)'; prompts.test.ts 'edited or private text never leaves (zero fetches)'; studio app.test.tsx 'cloud not configured: honest status, C1 disabled...' — all FAKE fetch/model
  - Boundary: .dependency-cruiser.cjs rules extension-no-cloud, local-not-cloud, cloud-not-local, web-no-local-ai
  - Irrelevant FAQ: packages/extract/test/review-regressions.test.ts 'store trial-H FAQ "On the Monthly plan for UK customers..." is not an Annual fact' and 'UK FAQ (H) and clipped injection (I) do not change the honest outcome'; tests/e2e/store-scenarios.spec.ts 'trial-annual-h: FAQ scoped to another plan and region'
  - Ran: npx vitest run --project unit (pack/ai-cloud/domain/engine paths) → 12 files, 234 passed; --project unit-browser-sdk --project studio → 4 files, 21 passed
- Gaps:
  - No real cloud C1 run with inferenceSource 'in_cloud' recorded (G0c NOT RUN)
  - No real local N1 run with inferenceSource 'on_device' recorded (G0b NOT RUN; container availability=unavailable)
  - Validated public facts are not applied to the private plan in the extension: panel passes pack={null} (apps/extension/src/panel/App.tsx:207), so the F21 'apply public facts to private plan/region' path exists only in studio logic/unit tests
  - H acceptance in REVIEW_AND_PLAN §7 is RR-only (real C1 and real N1 with the correct inferenceSource), so the CI fake-adapter tests cannot satisfy it on their own.
  - The panel-flow and store-scenarios Playwright specs are cited but were not run in this verification, so the real-Chromium zero-egress and FAQ e2e claims are NOT RUN here.
  - Nothing in the extension shows the cloud C1 output (a validated public pack) going through F23 import and then being applied to the private intent. The two lanes are proven only in isolation, not as a hybrid flow.
  - The independent separate-build check (ensuring the built extension bundle contains no ai-cloud code or Firebase cloud backend) was not verified here beyond the depcruise source rules.
- Next slice: Owner-independent slice: wire the F23 bundled-pack path into the panel (see F23 next_work) so validated public facts reach the private offer locally via packToEngineHints; then, when owner runs G0b/G0c, commit synthetic-only harness JSON reports under evidence/ (inferenceSource on_device / in_cloud, model id, SDK version) and cite them in STATUS.

## F22 — PARTIAL

- Ledger before audit: IN_PROGRESS
- Auditor: PARTIAL; recorded: **PARTIAL**
- Scope: H-core G3. H acceptance: real C2 run returns candidates (RR); invalid evidence/template/out-of-range values rejected with logged reasons (CI); witness count vs baseline reported incl. 0 (CI).
- Owner-blocked: G0c real Firebase cloud C2 call NOT RUN
- Skeptic verdict: Acceptance in FEATURES.md and REVIEW_AND_PLAN §7 has three parts. (1) "A real Firebase C2 call generates candidates" (RR): NOT met. STATUS.md lists G0c (real cloud + App Check) as BLOCKED pending the owner's decision and a Firebase project, and every C2 output so far is FAKE_C2 from apps/web/studio/test/fake-generator.ts, which is labelled test-only. No non-test file imports the fake generator or FAKE_C2, so no fixture answer key reaches runtime. (2) Invalid evidence, template or out-of-range values are rejected with reasons: met in CI. pack-validate.test.ts asserts an exact reason list (unknown_template, processing_exceeds_stated_bound, out_of_range, schema, hypothesis_value_not_in_enum, prose_forbidden_content, quote_not_found, anchor_not_supported_by_quote, duplicate). It also covers over_max_count, processing_not_derivable and quotes taken from another document. (3) Material witness count versus the fixed baseline, including 0: met in CI against the real deterministic engine. pack-hints.test.ts asserts material {count:1} for the accessEnd hypothesis and {count:0, pairs:[]} for the monotone timing probe. It also has a fast-check property that imported candidates never change state and never produce a definite witness. I re-ran the unit tests for pack-validate, pack-hints and ai-cloud prompts: 3 files, 28 tests passed. I did not re-run the studio tests myself. The deterministic half is done and tested, and the real-generation half is not, so PARTIAL is the strongest defensible status. PASS is ruled out. STATUS.md still says IN_PROGRESS and should be updated to PARTIAL, with the note that real cloud generation is blocked on G0c.
- Evidence:
  - packages/ai-cloud/src/prompts/c2.ts, packages/extract/src/pack/validate.ts (validateScenarioCandidates), packages/extract/src/pack/hints.ts (packToEngineHints material count)
  - packages/extract/test/pack-validate.test.ts 'rejects unknown templates, out-of-range values, extra keys, bad hypotheses, forbidden prose, duplicates', 'processing probes need a stated bound when no validated fact exists', 'caps the number of accepted candidates...over_max_count', 'quotes must come from the document being validated'
  - packages/extract/test/pack-hints.test.ts 'a cloud hypothesis can add a MATERIAL conditional witness the deterministic baseline lacks (counted honestly)' and 'a monotone timing probe the baseline already explores adds ZERO material witnesses (reported as 0)'; 'property: arbitrary imported candidates never change the state and never yield a definite witness'
  - packages/ai-cloud/test/prompts.test.ts 'C2 sends the document plus enum-only fact tokens', 'C2 envelope → validator end to end on fake output', 'c2Extra carries only key=value enum/integer tokens'
  - apps/web/studio/test/logic.test.ts 'C1 → C2 (enum-only extra) → validator → pack (imported-candidate) → local comparison with honest counts'; app.test.tsx 'with a (FAKE, test-only) ready model: ... validator ✓/✗ with reasons, pack digest and comparison'
  - Ran: vitest unit + studio projects (pack-validate, pack-hints, ai-cloud, studio) → all passed
- Gaps:
  - No real Firebase C2 call has generated candidates (G0c NOT RUN); all C2 outputs so far are fake
  - Rejection reasons are shown in studio UI but no persisted synthetic run log/evidence file of a real run exists
  - The real-cloud part of acceptance is blocked by an external dependency (G0c: owner's billing/App Check decision and Firebase project), not just unrun, so F22 cannot reach PASS until G0c clears
  - STATUS.md line 47 still says IN_PROGRESS and needs to be reconciled to PARTIAL
  - 'Logged reasons' are only in-memory verdicts shown in the studio UI. No saved proof file (proof directory) of a validator run, even a synthetic one, exists
  - The studio tests (logic.test.ts, app.test.tsx) were not re-run in this verification; only the unit project was
- Next slice: When G0c is unblocked: run studio C2 on one allowlisted public-corpus document (packages/ai-cloud/src/public-corpus.ts), export a synthetic-only JSON report (accepted/rejected candidates with reasons, material count vs baseline, inferenceSource, model id) into evidence/, and add a unit test that replays that recorded envelope through validateScenarioCandidates + packToEngineHints to pin the counts. Until then status stays PARTIAL/BLOCKED for the RR part.

## F23 — PARTIAL

- Ledger before audit: IN_PROGRESS
- Auditor: PARTIAL; recorded: **PARTIAL**
- Scope: H-core G3. H acceptance: same reviewed pack → different results for 2 intents; version and digest visible; stale/invalid/>256KB rejected; imported pack forced to candidate. E: curated distribution.
- Owner-blocked: Human review sign-off for a bundled pack (manifest entry) and, for a cloud-derived pack, G0c
- Skeptic verdict: I checked this at HEAD f2416e0. The pack library is real, and its tests check the behaviour the auditor described. I ran npx vitest run --project unit on pack-import, pack-hints and pack-review-regressions: 3 files, 50 tests, all passed. What the tests check: in importPack (packages/extract/src/pack/import.ts), the MAX_PACK_BYTES (256 KB) check comes before decoding and parsing, and the test passes invalid JSON that is over the limit and expects exactly 'oversize'. A wrong digest gives 'digest_mismatch'. The forbidden keys __proto__ and constructor, invalid UTF-8, an unknown schema version and extra fields are all rejected. A stale pack gives 'scope:stale' and a wrong region gives 'scope:region_mismatch'. A missing validTo, or validity longer than 366 days, is rejected. Trust comes only from the manifest: a pack is 'bundled-reviewed' only when packId, version and digest all match a manifest entry. A pack that declares reviewState:'reviewed' itself is still 'imported-candidate'. Two tests together show the reviewed case works. The round-trip test shows a pack listed in a test manifest gets 'bundled-reviewed'. The pack-hints test shows that with 'bundled-reviewed' trust, the real deterministic engine gives VIOLATION_FOUND for one intent and SUPPORTED_IN_MODEL for another. That test uses no model and no answer key. The fake model id appears only as a metadata string when building the pack. Version and digest are shown by ProvenanceStrip (unit test) and by the studio (its test uses a FAKE model; the pack build and digest themselves are deterministic). So most of the CI part of the section 7 acceptance is met at library and component level. That is a real subset, more than IN_PROGRESS. It is not PASS: no reviewed pack exists, nothing in the private extension loads a pack, t…
- Evidence:
  - packages/domain/src/pack.ts (MAX_PACK_BYTES = 256*1024, PolicyPackSchema); packages/extract/src/pack/{build,import,jcs,verify,hints,bundledPacks}.ts
  - packages/extract/test/pack-import.test.ts 'rejects oversize input BEFORE parsing', 'rejects a wrong digest', 'rejects stale scope and region mismatch', "a self-declared reviewState:'reviewed' (with a correct digest) is still only a candidate", 'round-trips; trust is imported-candidate unless the digest is in the bundled manifest', 'bundled manifest is well-formed and unique'
  - packages/extract/test/pack-review-regressions.test.ts 'rejects a pack without validTo and one valid for longer than 366 days', 'L-1: an imported scope.zone is refused'
  - packages/extract/test/pack-hints.test.ts 'F23: the same reviewed pack gives different results for two intents, and changes the exit plan vs no pack' (trust 'bundled-reviewed' passed directly as a parameter, not via importPack)
  - packages/ui/test/components.test.tsx ProvenanceStrip test renders pack lane with packId/version/fingerprint (unit only)
  - Studio shows pack digest: apps/web/studio/test/app.test.tsx (FAKE model)
  - Ran: vitest unit pack-* tests → passed
- Gaps:
  - BUNDLED_PACK_MANIFEST is empty (packages/extract/src/pack/bundledPacks.ts) — no reviewed pack exists, so 'reviewed' is only simulated in unit tests
  - Not wired into extension panel or web preview: both pass pack={null} (apps/extension/src/panel/App.tsx:207, apps/web/preview/src/PreviewPanel.tsx:70); no pack loading/import path in apps/extension
  - Version/digest visible only in studio and in a ProvenanceStrip unit test, not in the private panel
  - STATUS cites packages/extract/test/pack-manifest.test.ts, which does not exist (manifest check lives in pack-import.test.ts)
  - importPack and packToEngineHints are used only by apps/web/studio/src/logic.ts. No extension code imports them, so the private side has no pack import or bundle path at all.
  - Because BUNDLED_PACK_MANIFEST is empty, the studio's own round-trip always gives 'imported-candidate'. The case where reviewed facts change the outcome has never been run outside a unit test that sets trust directly.
  - The section 7 'RR pack' real-run check has not been done (NOT RUN). F26 (Offline Intelligence) needs a bundled pack that does not exist yet.
  - The studio test that shows the digest uses a FAKE model. It proves the UI displays the digest, not that a pack was built from real cloud output.
  - The comment in bundledPacks.ts also points to the missing packages/extract/test/pack-manifest.test.ts, not only STATUS. The manifest check is in pack-import.test.ts, and it passes trivially because the manifest is empty.
- Next slice: Build one synthetic pack with buildPack from an allowlisted public-corpus doc (quotes verbatim), commit it under packages/extract/src/pack/bundled/ with a manifest entry pending owner review sign-off; in apps/extension/src/panel/adapters.ts load it via importPack(bytes, BUNDLED_PACK_MANIFEST) at boot (local, no fetch), have the controller call packToEngineHints for matching merchant/region and pass {packId, version, trust, digest} to DecisionFlow instead of pack={null}. Tests: apps/extension/test/panel-app.test.tsx (jsdom) asserts pack version/fingerprint visible and two intents give differen…

## F24 — PASS

- Ledger before audit: PASS (H scope, CI)
- Auditor: PASS; recorded: **PASS**
- Scope: H-core G1 (H: oracle A–D exact, §3 invariants, deterministic replay, cap trip never SUPPORTED). E: additional primitives (intro tiers, proration, usage) — overall feature remains PARTIAL vs full registry.
- Skeptic verdict: PASS holds for H scope only. I checked it against FEATURES.md F24 ("Reference oracle A–D correct, property tests, deterministic replay, caps produce unresolved. No unknown→zero; no complete claim if evidence/world coverage incomplete") and REVIEW_AND_PLAN §7 ("Oracle A–D exact. All §3 invariants pass. Deterministic replay. A cap trip ⇒ never SUPPORTED. CI"). Everything below I checked myself at f2416e0. (1) Purity. The only non-relative imports in packages/engine/src/* are from @sd/domain. A grep found no fetch, Date.now, new Date(), Math.random, DOM, chrome or storage calls. The .dependency-cruiser.cjs rule 'engine-pure' forbids other packages, apps and firebase, and I ran `pnpm check:boundaries`: "no dependency violations found (168 modules, 515 dependencies cruised)". (2) Oracles. packages/engine/test/oracle.test.ts exists and checks exact minor-unit strings: - Case A: total {USD,'6997'}, cashflows ['999','2999','2999'], definite witnesses ['max_total','quantity']. - A′: total null with totalUnknowns ['option:onetime.extraFees']. - Case B: the processing-delay table 0/86399 → '0', 86400/86401/259200 → '11988'. Breakpoint 86400 is closed for "before", open for "at_or_before", and unknown when inclusivity is unknown. A missing renewal price gives every total null and UNRESOLVED. - Case C: latest robust request 2026-12-04T23:59:59Z, first failing 2026-12-05T00:00:00Z. NO_SUPPORTED_PLAN when access ends on request. UNRESOLVED when access end is unknown. - Oracle D: packages/records/test/reconcile.test.ts 'F18 oracle D' has 6+ cases, and the (modelConsistency, intentConsistency) pair is never merged, per §3.12. The fixtures (packages/engine/test/fixtures.ts) are synthetic Fact inputs. The expected answers are only in the *.test.ts files, and the 'oracle-test-only' depcru…
- Evidence:
  - packages/engine/src/* (pure; depcruise rule engine-pure)
  - packages/engine/test/oracle.test.ts Case A ('selected intro option: VIOLATION_FOUND ... total 6997 exactly', 'A′: one-time option with unknown extra fees → UNRESOLVED, total null'), Case B ('missing renewal price → total null, never 0; UNRESOLVED', 'breakpoint: 24h closed for "before"...'), Case C ('access through expiry: robust iff r + 72h < E; latest r = S+96h−1s')
  - Oracle D: packages/records/test/reconcile.test.ts 'F18 oracle D: (modelConsistency, intentConsistency) pair' (4+ cases)
  - packages/engine/test/engine.prop.ts 'I3: determinism — identical input gives byte-identical JSON', 'I7: a cap trip never yields SUPPORTED; SUPPORTED implies complete coverage', 'I1: replacing a determinate amount with unknown never yields SUPPORTED nor a non-null total'
  - packages/engine/test/features.test.ts 'world cap trip → coverage gap, never SUPPORTED', 'evaluate twice → byte-identical JSON'
  - Ran: vitest --project unit packages/engine packages/domain (included in 234 passed); vitest --project property → 3 files, 19 passed (137 s)
- Gaps:
  - E-scope primitives (intro tiers, proration, usage) not built — PASS is H scope only
  - PASS covers H scope only. The E 'additional primitives' (richer intro tiers, proration, usage) are not built, so F24 cannot be called complete beyond H.
  - Oracle D (the reconciliation relation) is implemented and tested in packages/records, not in the pure engine package. It still matches §3.12, but the F24 evidence spans two packages.
  - The acceptance evidence is CI unit and property tests only, as §7 specifies. I did not re-run the extract or records property files in this check, only the engine property file (13 passed).
- Next slice: H scope done. E slice: add an intro-tier price primitive (n periods at price p1 then p2) to packages/engine/src/cashflow.ts with an oracle fixture and a property that unknown tier count yields null total, never SUPPORTED.

## F25 — PARTIAL

- Ledger before audit: IN_PROGRESS
- Auditor: PARTIAL; recorded: **PARTIAL**
- Scope: H-core G1/G2. H acceptance: clicking a material result focuses the exact quote, OR shows saved excerpt + STALE; invalid ID/quote rejected; conflicting scopes never merged; UI never claims digest = authentication.
- Skeptic verdict: I checked this at HEAD f2416e0, and PARTIAL holds up as a status. It sits above the ledger's IN_PROGRESS but below PASS. The acceptance criteria are in docs/FEATURES.md:38 and docs/REVIEW_AND_PLAN.md:298. Every cited test exists and asserts what the auditor says. I ran `npx vitest run --project unit` on domain/test/evidence.test.ts, ui/test/components.test.tsx, extract/test/pack-hints.test.ts and engine/test/oracle.test.ts: 4 files, 80 tests, all passed. They use deterministic synthetic registries, with no fake model standing in for real inference and no runtime answer key. What is met: (1) `checkRef` rejects unknown IDs, paraphrases, dropped negations, bad offsets and ambiguous quotes. `scopeApplies` returns does_not_apply when the plan, merchant or validity window is wrong, and unknown when the target plan is unknown. (2) Conflicting scopes are never merged: a pack fact that disagrees with checkout evidence becomes a conflict (pack-hints test), and the oracle test 'conflict on a relevant field is never SUPPORTED' passes. (3) EvidenceQuote shows the quote first, shows the saved excerpt with a "Page changed — saved excerpt" badge when the revision differs, flags hidden (suspicious) evidence, and offers no button when the evidence ID is unknown. All of this is unit-tested in jsdom. (4) The UI copy never says a digest proves anything. `shortDigest` is labelled a fingerprint, and ProvenanceStrip says it "doesn’t prove who wrote it." What blocks PASS: the main acceptance criterion is "Clicking a material result focuses the exact quote." That path does not exist in the product. apps/extension/src/panel/App.tsx:213 deliberately leaves out `onShowOnPage`, so the panel never renders "Show on page". No content-script highlight path exists, and no e2e test clicks a result and ch…
- Evidence:
  - packages/domain/src/evidence.ts; packages/domain/test/evidence.test.ts 'rejects unknown ids, paraphrases, dropped negations and bad offsets', 'rejects ambiguous quotes without offsets', 'scope: wrong plan/region/merchant or stale does not apply; unknown target plan is unknown'
  - packages/ui/src/components/EvidenceQuote.tsx; packages/ui/test/components.test.tsx 'EvidenceQuote (F25)': 'current revision: quote first, source kind, Show on page callback', 'changed revision: saved excerpt + page-changed badge, no Show on page', 'hidden (suspicious) evidence is flagged and never offered as a page highlight', 'unknown evidence id: says so, no button'
  - Panel passes registry + currentRevision (apps/extension/src/panel/App.tsx:204-205) but omits onShowOnPage ('the G2 highlight path is not implemented', App.tsx:213)
  - Conflicts not merged: packages/extract/test/pack-hints.test.ts 'a reviewed fact that disagrees with observed checkout evidence becomes a conflict, never an override'; engine oracle 'conflict on a relevant field is never SUPPORTED'
  - Digest copy: packages/ui/src/format.ts:74 and ProvenanceStrip ('identifies this pack version; it doesn’t prove who wrote it')
  - Quotes rendered in real panel: tests/e2e/preview-flow.spec.ts 'honest trial: ...' checks .sd-quote/blockquote content scope; STALE: 'judge mutation: a preset edit and a free edit mark the result "Page changed — check again"'
- Gaps:
  - 'Show on page' / focus exact quote not implemented in extension panel or web preview (onShowOnPage never passed)
  - No e2e asserting that clicking a material result reveals its exact quote in the running panel; quotes are listed, not linked from the result headline
  - The FEATURES.md spec calls for 'derived trace edges' and an immutable source-record graph, but packages/domain/src/evidence.ts has only an evidence registry (Map) with `checkRef` and `scopeApplies`. No graph or trace-edge structure exists.
  - The STALE e2e test (tests/e2e/preview-flow.spec.ts:188) checks the result-level 'Page changed — check again', not the quote-level 'Page changed — saved excerpt' badge. The saved-excerpt display is proven only in jsdom.
  - The dev preview harness packages/ui/preview/main.tsx:58 passes a no-op `onShowOnPage={() => undefined}`. For quotes from the current revision it renders a dead 'Show on page' button, which contradicts the reasoning in App.tsx:213 for leaving the callback out.
  - docs/STATUS.md:50 still lists F25 as IN_PROGRESS. It needs updating if PARTIAL is adopted, with the CI scope and the missing click-to-quote path stated.
- Next slice: Implement onShowOnPage in apps/web/preview/src/PreviewPanel.tsx first (same document): find the unique exact text match in the store root for the current revision, select it with a Range and the CSS Custom Highlight API + scrollIntoView (no DOM writes), focus the containing element; add a preview-flow e2e 'Show on page focuses the exact renewal quote; after mutation only the saved excerpt + STALE shows'. Then mirror it in the extension via a typed panel→content-script message {evidenceId, quote, revision} validated in apps/extension/src/content (revision check, read-only), keeping content-egr…

## F26 — IN_PROGRESS

- Ledger before audit: NOT_STARTED
- Auditor: IN_PROGRESS; recorded: **IN_PROGRESS**
- Scope: H-core G3. H acceptance: with network disconnected after init the bundled-pack fixture re-evaluates with 0 sink hits; without a model → labelled rules-only; cache version and age shown. RR: Nano offline (G0b).
- Owner-blocked: G0b offline re-run on real Nano
- Evidence:
  - Rules-only labelling exists: tests/security/egress.spec.ts 'renders with zero console errors ... and zero leaks; reports rules-only when unavailable'; tests/e2e/preview-flow.spec.ts 'honest trial: banner, rules-only provenance, ...; zero egress'
  - Local logic has no cloud requirement (rules extraction + pure engine; panel-flow zero egress)
  - No test uses context.setOffline / network disconnect after init (grep for offline/setOffline in tests and package tests: no hits)
  - No pack is cached or loaded locally (pack={null} in panel and preview); no cache version/age displayed
- Gaps:
  - No 'network disconnected after initialization → re-evaluate' test
  - No bundled/cached pack in the private path, so no cache version/staleness display (depends on F23 wiring)
  - Real Nano offline re-run NOT RUN (G0b)
- Next slice: After F23 panel wiring: add pack age (now − builtAt, validTo) to packLaneView in packages/ui/src/provenance.ts with a unit test for stale labelling; add tests/e2e/panel-offline.spec.ts (or a case in panel-flow.spec.ts): load panel + store, run check, then context.setOffline(true), mutate/re-check trial A, assert same outcome, rules-only label, pack version + age visible, and 0 sink hits via tests/security/sink.ts.

## F27 — PARTIAL

- Ledger before audit: PARTIAL
- Auditor: PARTIAL; recorded: **PARTIAL**
- Scope: H-core G0a + every release. H acceptance: G0a canary suite incl. control-fail test; release blocked on any leak; real-Chrome canary in G0b (RR).
- Owner-blocked: G0b real-Chrome canary run with real Nano on owner device
- Skeptic verdict: PARTIAL is right. F27's acceptance in docs/FEATURES.md (line 40) and its registry row (line 300) ask for the G0a canary suite including the control-fail test, release blocking on any leak, and a real-Chrome canary in G0b. The CI half exists and asserts what the auditor says it does. The G0b real-Nano half is not done, so PASS cannot be defended. Evidence checked at f2416e0: 1) tests/security/egress.spec.ts is a real Playwright run: real Chromium, the real unpacked extension, the bundled firebase SDK, and a TCP+UDP sink that every hostname resolves to, compared against a measured no-extension baseline. - The manifest test checks that the CSP matches the normative string exactly and that the control build has no CSP. - The CONTROL test requires all 12 TCP channels, WebRTC STUN over UDP, SNI firebasevertexai.googleapis.com from the raw ONLY_ON_DEVICE SDK, and service-worker fetch to reach the sink. It also requires the same oracle used in the test build to report leaks. - In the test build: - The guarded adapter refuses with capability_missing/unavailable and the sink sees nothing. - The raw SDK is blocked by a connect-src violation. - All CSP-governed channels, service-worker egress, navigation and WebRTC are blocked. - STATUS records an actual run of this suite: security 10 passed. 2) tests/security/content-egress.spec.ts exists and asserts what is claimed: - capture plus MutationObserver across 7 canary fixture pages, checked against the sink and the merchant-origin request log; - an ISOLATED-world control whose deliberate egress must reach the sink; - a scan of the built content.js for forbidden constructs; - an ESLint sensitivity probe. So the ledger's "not yet: content-script canaries" is stale. However, I found no recorded run result for this spec in STATUS and cou…
- Evidence:
  - tests/security/egress.spec.ts: 'test build carries the exact normative CSP; control build has none', 'deliberate probes and the raw SDK cloud fallthrough reach the sink' (CONTROL), 'guarded adapter refuses before the SDK when LanguageModel is missing; zero sink hits', 'raw SDK fallthrough is attempted but blocked by CSP', 'all nine CSP-governed egress channels ... blocked', 'service worker egress…
  - tests/security/content-egress.spec.ts (content-script canaries, newer than the ledger): 'capture + live MutationObserver on canary-laden pages: zero sink hits beyond baseline (TCP+UDP)...', 'CONTROL: deliberate egress from the content-script (ISOLATED) world reaches the sink', 'built content.js: self-contained classic IIFE with no network...'
  - Unit: guarded-adapter.browser-sdk.test.ts 'availability throws → error state, refuses', 'oversized input is refused before any session is created', 'LanguageModel removed after model creation → refused before the SDK call', 'audit events never contain payload text'; apps/extension/test/panel-boot-guard.test.ts link guard
  - Stale navigation: panel-flow.spec.ts 'page change → STALE'; controller.test.ts
  - Release gating: scripts/verify-release.mjs (CSP equality, SDCANARY- marker scan, manifest key allowlist); .github/workflows/ci.yml runs playwright --project security (workflow not executed here)
  - Ran: unit-browser-sdk project → passed (part of 21 passed)
- Gaps:
  - Real-Chrome canary with real Nano (failed init/timeout/offline on device) NOT RUN (G0b)
  - verify:release itself does not run the security Playwright suite; release blocking on leak relies on CI workflow which has not been executed on GitHub
  - content-egress.spec.ts has no recorded pass in docs/STATUS.md and was not run in this verification (only the unit tests were); content-script canary coverage is in code but has no recorded passing run
  - STATUS F27 row and G0a row are stale (still say content-script canaries not yet done); ledger needs updating with the content-egress run command and result
  - Failed-init/timeout/availability-throws evidence uses a fake LanguageModel stand-in (appropriate for CI fail-closed, but not real-Nano evidence)
  - pnpm test:security exists, but scripts/verify-release.mjs does not call it, so a local release check passes even if a leak regression exists
- Next slice: Have verify-release (scripts/verify-release.mjs) require a fresh passing security-suite result file (e.g. playwright JSON report for --project security matching the current source hash) and fail otherwise; add a unit test for that check. Owner: run docs/owner-runbook-g0b.md canary section and commit the synthetic JSON report.

## F28 — PARTIAL

- Ledger before audit: PARTIAL
- Auditor: PARTIAL; recorded: **PARTIAL**
- Scope: H-core G3. H acceptance: 3 mutations (effective time, access clause, missing price) change outcome; paraphrase holds; missing price → unknown; arbitrary edits processed only in the extension (ADR-014); hosted cloud route accepts only enums. Proof CI; RR.
- Owner-blocked: G0b real Nano on mutated/edited text; hosted deploy (F43) NOT RUN
- Skeptic verdict: All the cited evidence exists and checks what the auditor says it checks. In apps/web/store/src/scenarios.ts, MUTATIONS defines paraphrase, effective-time, access-clause, remove-price and change-total. MutationLab in apps/web/store/src/App.tsx provides both preset edits and free edits, and its note says edits stay on the page. tests/e2e/store-pipeline.spec.ts runs the real built store through the real extension, real content-script capture, rules-only @sd/extract and the pure engine, with no fakes. Its tests check that: (a) The rendered outcome tuple (crash pill and headline, exit pill and headline, latestAt) differs from unmutated A for both the effective-time mutation and the access-clause mutation with the 6-day access intent. (b) The engine sees the mutation. The 'When cancelling takes effect' paraphrase changes, the exit-candidate breakpoints move from renewal−72h−1s to renewal−1s, and the access-clause case shows 'Conflicts with the date you need access until' with latestAt null. (c) The paraphrase case renders the same outcome tuple as unmutated A. (d) For trial-annual-d and trial-annual-a + remove-price, the renewal price shows as not stated or unknown, every figure is 'unknown', and no $0 renewal text appears. preview-flow.spec.ts covers stale marking and re-checking after a preset edit and after a free edit. tests/e2e/store-privacy.spec.ts scans the built bundle, the first-party source and the rendered DOM of every scenario for answer-key markers and decision-state names. I ran packages/ai-cloud/test/cloud-adapter.test.ts and prompts.test.ts with vitest: 15 of 15 passed. They show that non-allowlisted or modified text is refused with zero fetches, and that the extra fields cannot override the document or carry free text. The extension imports only the guarded…
- Evidence:
  - apps/web/store/src/scenarios.ts MUTATIONS (paraphrase, effective-time, access-clause, remove-price, change-total) + MutationLab in App.tsx (free edit)
  - tests/e2e/store-pipeline.spec.ts 'F28: changing the effective-time or access clause changes the rendered outcome vs unmutated A', 'F28 (engine level): the mutated clause reaches the engine — the exit plan candidates change', 'F28: a same-meaning paraphrase keeps the rendered outcome of unmutated A', 'missing price (trial-annual-a + remove-price): the renewal price is unknown, never $0'
  - tests/e2e/preview-flow.spec.ts 'judge mutation: a preset edit and a free edit mark the result "Page changed — check again"; re-check updates'
  - Hidden oracle separate: tests/e2e/store-privacy.spec.ts 'built store bundle: no answer-key markers, no decision states...', 'rendered DOM in every scenario carries no answer key or decision state'
  - Cloud only allowlisted/enum: packages/ai-cloud/test/cloud-adapter.test.ts 'refuses any text that is not byte-identical to an allowlisted public document (zero fetches)', 'review M-5: extra can never override the document...'; prompts.test.ts 'c2Extra carries only key=value enum/integer tokens'
  - Last full Playwright run on this commit reported passing (cited, not re-run)
- Gaps:
  - Real Nano on mutated/free-edited text NOT RUN (G0b) — only rules-only extraction exercised
  - Hosted public route not deployed, so 'hosted cloud route accepts only enums' is verified at adapter level only
  - The free-edit e2e test (preview-flow 'judge mutation') only checks stale marking and that a re-check renders. It logs the crash outcome but does not assert that a free edit (e.g. renewal $5.00) changes the computed result, so free-edit-to-outcome is not tested.
  - The change-total preset is defined but no assertion covers its outcome.
  - Cloud adapter tests use a recording fetch and a synthetic Firebase config, so no real cloud call was made (G0c RR is NOT RUN).
  - The e2e results are cited from an earlier Playwright run on this commit and were not re-run in this check.
- Next slice: Add mutation fixtures (A, A+effective-time, A+access-clause, A+paraphrase as synthetic text) to the G0b nano-harness (apps/extension/test-pages/nano-harness.ts) so the owner run records N1 k/N and outcome deltas per mutation into evidence/; optionally add a preview-flow assertion that remove-price shows 'unknown' to cover the no-install path.

## F29 — PARTIAL

- Ledger before audit: PARTIAL — H categories (preselected optional add-on; renewal not near price) with pure detectors; other 4 categories and N2 NOT STARTED
- Auditor: PARTIAL; recorded: **PARTIAL**
- Scope: H-target (narrow) · G2: renewal-disclosure + preselected add-on, positive/honest/unknown fixtures classified by rules, observed fact vs suspected pattern displayed separately (CI; RR N2). Other 4 categories = E.
- Owner-blocked: N2 real Nano classifier evaluation: G0b
- Skeptic verdict: I checked this at HEAD f2416e0 and the claim holds. docs/FEATURES.md:47 defines F29 as six categories, using DOM evidence plus rules plus an N2 classifier. Full E acceptance needs positive, honest and unknown fixtures for all six. REVIEW_AND_PLAN.md:302 narrows the H target to two of them: renewal disclosure and preselected add-on, "classified correctly by rules", with observed facts and the suspected pattern shown separately. Verification is listed as "CI; RR N2". The cited code exists and is real. packages/extract/src/patterns/scan.ts (212 lines) holds pure deterministic detectors. They use no IO, clock or model, and they contain no fixture answer key. Quotes are checked to be exact and unique. Hidden snippets are never used as a premise. Incomplete or conflicting evidence gives 'unknown' with suggestedPattern null. A preselected finding needs a first read of the same URL with the same label. Findings are bound to the capture revision. The copy stays neutral and carries no score. packages/extract/test/patterns.test.ts has 22 tests: 10 for (a), 8 for (b) and 4 contract tests. They cover exactly the positive, honest, unknown, negation, conflict and hidden-text cases the auditor listed. packages/ui/test/scan.test.tsx has 5 F29 ScanFindings tests. apps/extension/test/panel-scan.test.tsx has 5 F29 panel tests, not the 3 the auditor cited. Those use the real extract adapters and the real scanPatterns. Only the capture orchestrator is faked, with synthetic CaptureResults, and the header says so. apps/extension/src/panel/App.tsx lines 153-158 and 225 keep the in-memory firstSeen map and render ScanFindings. I ran npx vitest run --project unit on patterns.test.ts, scan.test.tsx and panel-scan.test.tsx: 3 files, 34 tests passed. The narrow H rules slice is reasonably met in CI…
- Evidence:
  - packages/extract/src/patterns/scan.ts, types.ts, index.ts (pure detectors)
  - packages/extract/test/patterns.test.ts: 'F29(a) preselected optional add-on' (positive, store-shaped, still observed after untick, honest unticked, unknown no initial observation / different page / label changed, negation 'Not optional'/'Required', conflicting wording → unknown, hidden snippets never used); 'F29(b) renewal not stated near the price' (positive fine-print only, honest price/total l…
  - packages/ui/src/components/ScanFindings.tsx; packages/ui/test/scan.test.tsx 'F29 ScanFindings' (quotes first then observation then neutral sentence; unknown suggests no pattern; honest 'nothing to note'; stale notice; no accusation/score/raw ids)
  - apps/extension/src/panel/App.tsx renders ScanFindings after DecisionFlow with in-memory firstSeen map; apps/extension/test/panel-scan.test.tsx 'panel: F29 ScanFindings wiring (real extract + detectors)' (3 tests)
  - NOT wired in web preview: apps/web/preview/src/PreviewPanel.tsx renders only DecisionFlow (no ScanFindings)
  - No Playwright spec asserts scan findings in real Chromium (grep of tests/e2e finds none)
  - Ran: npx vitest run --project unit packages/extract/test/patterns.test.ts packages/ui/test apps/extension/test ... → 16 files, 254 tests passed
- Gaps:
  - N2 local classifier not started; RR N2 NOT RUN (BLOCKED G0b)
  - E: other 4 categories (late mandatory fee, resetting countdown, guilt decline, forced account) NOT STARTED
  - Not shown in the no-install web preview, so judges without the extension cannot see F29
  - No real-Chromium e2e on store scenario trial-annual-g (preselected add-on) asserting the finding renders
  - The panel tests use a faked capture orchestrator with synthetic CaptureResults. No test runs the real content-script DOM capture into the scan detectors, in jsdom or Chromium.
  - Firing for 'preselected' depends on the panel's in-memory firstSeen map. That map is lost when the panel reloads, which then gives unknown, and no test persists it across panel sessions.
  - Minor miscount: the auditor cited 3 panel F29 tests, but there are actually 5 (plus 2 F10 tests in the same file).
  - No grep hits for ScanFindings or scanPatterns in apps/web or tests/e2e. This confirms F29 is absent from the web preview and has no e2e coverage.
- Next slice: Add ScanFindings to apps/web/preview/src/PreviewPanel.tsx (same firstSeen-per-URL Map pattern as App.tsx, calling scanPatterns from @sd/extract) and add a Playwright case in tests/e2e/preview-flow.spec.ts (and/or store-pipeline.spec.ts) for trial-annual-g asserting the add-on finding with its quote and for trial-annual-a asserting the honest 'nothing to note'. ~2-3 h. Then E: one more category (late mandatory fee) with positive/honest/unknown fixtures in patterns.test.ts.

## F30 — PARTIAL

- Ledger before audit: IN_PROGRESS — PlainLanguageView (quote-first, conservative)
- Auditor: PARTIAL; recorded: **PARTIAL**
- Scope: H-target · G2: typed-fact set of reformulation equals source facts; negation-token check; uncertain → quote unchanged; nothing overlaid on merchant page (CI). E polish.
- Skeptic verdict: I checked HEAD f2416e0 and the evidence holds up. In packages/ui/src/view-model.ts (lines 658-719), plainLanguageView/paraphraseOf build each restatement from a fixed template using the typed fact, with no model call. Every item keeps the original quote refs. Alternatives, conflicts, facts with no template, a negation mismatch, or a number in the restatement that is not in the quote all set paraphrase to null and give a reason for the doubt. Unknown facts show 'Not stated on the page.' PlainLanguageView.tsx shows the QuoteList before the 'In plain words' line and says the restatement is a template, not AI. DecisionFlow.tsx:106-110 puts it inside a native <details>/<summary>, so it is in the panel, keyboard-reachable and read-only. Nothing in it overlays the merchant page. I ran npx vitest run --project unit on packages/ui/test/view-model.test.ts and packages/ui/test/components.test.tsx: 2 files and 70 tests passed. The tests named in the claim exist and check what the claim says: a restatement appears when numbers and negation agree; ambiguous wording, or a date missing from the quote, gives quote only; the meal-kit negation mismatch gives quote only with a 'flip the meaning' doubt; negation on both sides gives 'Does not renew.'; and the quote appears before the restatement in the rendered component. The fixtures are test-only synthetic offers, not a runtime answer key. tests/e2e/store-pipeline.spec.ts:186-187, 237 and 291 do assert the paraphrases, but I did not run them (Playwright excluded), so that real-Chromium evidence is NOT RUN for this check. That matters less here because F30 needs no AI inference. PASS cannot be defended, because the REVIEW_AND_PLAN section 7 criterion 'the typed-fact set of the reformulation equals the source facts' is only approximated. Th…
- Evidence:
  - packages/ui/src/view-model.ts plainLanguageView/paraphraseOf (fixed templates, NEGATION regex parity, numbers-in-paraphrase ⊆ numbers-in-quote, alternatives/conflict → quote only)
  - packages/ui/src/components/PlainLanguageView.tsx (quote list first, 'not AI' note)
  - packages/ui/test/view-model.test.ts 'plain-language view (F30)': restates only when numbers in quote and negation agrees; negation mismatch → quote only; negation both sides → restatement
  - packages/ui/test/components.test.tsx 'plain-language view shows the original quote unchanged before the restatement'
  - Wired in DecisionFlow step 1 <details> → rendered in both extension panel and apps/web/preview
  - tests/e2e/store-pipeline.spec.ts 'honest trial A: the crash test shows the conflict...' asserts paraphrase 'Renews automatically at $119.88 every year.' and processing '72 h' from real Chromium; 'hidden injection I' asserts same paraphrase
  - Panel-only, read-only: no content-script overlay code exists (apps/extension/src/content/* only captures)
- Gaps:
  - 'Typed-fact set equals source facts' is only approximated: numbers in paraphrase must be a subset of quote numbers; period/unit/currency words (e.g. 'every year' vs '/month', 'automatically') are not checked against the quote, and extra quote numbers are not required to appear
  - No property/fuzz test that the restatement never misrepresents an amount or period
  - N5 optional model explanation not built (registry, E)
  - Period and unit wording is not checked against the quote. A quote of '$119.88/month' with a typed period of year, or '72 business hours' restated as '72 h', would pass the number-subset check and show a wrong restatement.
  - Restatement wording such as 'automatically' is not checked against the quote. 'Renews automatically' is shown even when the quoted text never says the renewal is automatic.
  - plainLanguageView skips every 'addon:' field (view-model.ts line 699), so add-on terms never get a plain-language entry or quote. This may conflict with FEATURES.md 'no omitted negation/term'.
  - Numbers are matched as bare digit strings. A '7' in the restatement matches any '7' in the joined quotes, even one in an unrelated quote for the same field. There is no check that the amount, currency or period are bound together.
  - The e2e assertions in store-pipeline.spec.ts were not run during this verification (Playwright excluded), so the real-Chromium evidence rests on earlier recorded runs only.
  - No test checks the 'neutral phrase' or 'source-linked totals' parts of the F30 description within F30 itself.
- Next slice: In packages/ui/src/view-model.ts add a typed-fact equality check: extract (amount minor, currency, period token, count) from the quote via a small pure tokenizer and require exact equality with the paraphrase's typed fact, else doubt → quote only. Add negative fixtures in packages/ui/test/view-model.test.ts (quote '/month' with fact period year; quote '$119.88 + tax'; double negation) and a fast-check property over generated offers that paraphrase numbers/periods equal the fact. ~3 h.

## F31 — PASS

- Ledger before audit: PARTIAL — Engine CI + real-store e2e: trial due now $0.00, meal-kit minimum $69.97; unknowns named, never $0
- Auditor: PASS; recorded: **PASS**
- Scope: H-core · G1/G2 (registry delivery is H P1–2 only): 999+2×2999=6997; selected optional fee reflected; tax unknown → unknown; mixed currency rejected; horizon labelled (CI).
- Skeptic verdict: PASS holds for the stated CI scope. F31's registry delivery is only "H P1–2", with no separate E or P criteria, and REVIEW_AND_PLAN §7 lists its proof as CI only (no real-runtime step). So H acceptance and registry acceptance are the same here, and §7's rule that meeting H alone leaves a feature PARTIAL does not apply. I checked each acceptance item against code and tests at HEAD f2416e0: (1) 999+2×2999=6997. In features.test.ts, trueTotal on oracle A returns dueNow 999, minimum 6997 and projection 6997 with no unknowns, computed as BigInt sums in packages/engine/src/total.ts. The UI tests (components.test.tsx TrueTotal, view-model.test.ts) render $9.99, $69.97 and $69.97. The real-store e2e asserts Minimum $69.97. (2) A selected optional add-on raises due now to 1499 and the projection to 7497, while the minimum stays 6997. A mandatory add-on puts the minimum at 7497. (3) Unknown extraFees (tax): due now, minimum and projection are all null, and the field appears in unknowns. The UI shows "unknown" plus "Unknown amounts are not counted as zero". The e2e for a missing price asserts every figure is 'unknown'. (4) Currency: an EUR intent against a USD offer gives evaluate a definite currency VIOL with max_total UNK, and trueTotal sets currencyMismatch true and does no conversion. An offer mixing currencies gives a null world total. (5) The horizon label has an explicit end-exclusive boundary, and no projection goes past intent.horizonEnd. There is no fake adapter or model involved: the engine is deterministic and pure, and the fixtures live only under test/. I ran `npx vitest run --project unit` on features, oracle, components, view-model and review-regressions: 5 files, 147/147 passed. I also ran a throwaway probe test from the scratchpad (repo untouched): - Mixed-curre…
- Evidence:
  - packages/engine/src/total.ts (BigInt sums, no projection beyond horizon, no currency conversion)
  - packages/engine/test/features.test.ts 'F31 True Total': '999 + 2×2999 = 6997 minimum committed; due now 999; horizon labelled'; 'a selected optional add-on is reflected in due now and the projection, not in the minimum'; 'unknown tax is listed as unknown, never 0'; 'currency mismatch (intent EUR vs offer USD)'; 'mixed currencies inside one offer are a currency violation and the total is null'
  - packages/engine/test/oracle.test.ts 'selected intro option: ... total 6997 exactly'; engine.prop.ts I1/I5/S1
  - packages/ui/test/components.test.tsx 'TrueTotal — meal kit: $9.99 now, $69.97 minimum and projected, horizon labelled, live region'; view-model.test.ts 'true total 999 + 2×2999 = $69.97', 'SP-6 ... never puts an unknown component in today’s charge'; review-regressions.test.tsx 'UNAVAILABLE engine result: no totals anywhere'
  - tests/e2e/store-pipeline.spec.ts 'meal kit A: minimum commitment is $69.97 ($9.99 + 2 × $29.99)', 'honest trial A: True total shows due now $0.00', 'missing price (...): the renewal price is unknown, never $0', 'meal kit A/B: ... B (shipping later) never claims a complete total'
  - Rendered in DecisionFlow step 1 → extension panel and web preview
  - Ran targeted unit: features.test.ts + ui tests passed (part of 254/254)
- Gaps:
  - Minor (not an acceptance item): real-store trial G (preselected add-on) shows due now unknown — conservative, consistent with unknown≠0
  - The committed mixed-currency test asserts evaluate() (world total null), not trueTotal(). I confirmed only through an uncommitted scratch probe that trueTotal returns all-null totals with unknowns ['currency_mix']. A regression test should assert this directly.
  - The UI shows the 'currency_mix' unknown as the vague label 'a term on the page'. Nothing in the UI tests checks currencyNote. For an EUR intent the note says 'totals across currencies are not shown' while USD totals are still shown, which is technically accurate but could confuse.
  - On the real-store path, the selected optional add-on check (trial G, preselected add-on) gives due now unknown rather than a value that reflects the add-on. The 'selected optional fee reflected' criterion is shown only by the engine CI test, not end-to-end.
  - I did not re-run the Playwright e2e for store-pipeline.spec.ts. The real-store figures ($69.97, $0.00, unknown-never-$0) come from STATUS.md (3/3 stable runs at 5e72d38), not from this verification.
  - STATUS.md currently lists F31 as PARTIAL without saying which criterion is missing. If it is upgraded, it should read PASS (H, CI scope) and cite these tests.
- Next slice: None required for H. Optional: add a store-pipeline assertion for trial-annual-g that the add-on line appears in 'What makes up this total' once the page-level due-today binding covers add-ons (tests/e2e/store-pipeline.spec.ts). E primitives (intro tiers, proration) belong to F24 backlog.

## F33 — PARTIAL

- Ledger before audit: PARTIAL — AES-GCM store with AAD + hash chain; real-Chromium restart/tamper spec PASS (CI); owner desktop Chrome NOT RUN; panel uses in-memory store only
- Auditor: PARTIAL; recorded: **PARTIAL**
- Scope: H-target · G4: save/restart/decrypt on real Chrome; modified ciphertext, wrong key, hash-chain truncation rejected; IndexedDB plaintext canary scan; failure ⇒ ephemeral-only (CI; RR restart).
- Owner-blocked: G4 owner real-Chrome restart verification before enabling persistence
- Skeptic verdict: I checked this against HEAD f2416e0, and PARTIAL is the status I can defend. The library side of F33 is real. The product does not deliver it yet, so PASS is not defensible. What I confirmed: - packages/records/src/store.ts and envelope.ts exist. - packages/records/test/store.test.ts uses fake-indexeddb, which is a test-only stand-in for browser storage, together with Node's real WebCrypto. No AI and no fixture answer keys are involved. Its tests do assert the claimed behaviour: - a single bit flip in the ciphertext gives decrypt_failed - the wrong key is rejected - moving a record to another id or store (AAD swap) gives decrypt_failed - truncating the hash chain, deleting a middle event, rolling back to a stale head, or moving an event to another receipt gives an integrity error - a coordinated rollback is NOT detected; this is documented as review L-1 - a canary scan of the raw stored records finds nothing - deleteReceipt and deleteAll (crypto-erase) work - export is plain JSON and carries a NOT-encrypted warning - when IndexedDB or crypto is unavailable, the store falls back to ephemeral (memory only) with zero rows written - I ran `npx vitest run --project unit packages/records/test/store.test.ts`: 22 of 22 passed. - The real-browser spec (records-restart.spec.ts) closes Chromium and relaunches the persistent context with the same user-data-dir. Its proof file (2026-11-26-records-restart.txt, Chromium 158) records: decryptOk true, canaryHits empty, modifiedCiphertext, wrongKey and aadSwap all decrypt_failed, truncatedChain integrity, and 0 page errors. I did not re-run Playwright; that proof is a recorded artefact. - The receipt UI shows a locked "What you saw" snapshot of the original evidence, not a generated summary. It also states "the merchant has not confirme…
- Evidence:
  - packages/records/src/store.ts (openEncryptedStore, EphemeralRecordStore, openRecordsWithFallback, exportReceipt with EXPORT_WARNING, deleteReceipt/deleteAll), envelope.ts, receipt.ts
  - packages/records/test/store.test.ts: 'receipt records are immutable; exact duplicate events are idempotent', 'no canary plaintext anywhere in the raw stored records', 'modified ciphertext is rejected (single bit flip)', 'hash chain: truncation, deletion..., stale-head rollback and cross-receipt moves are detected', 'documented limit (review L-1): coordinated rollback NOT detected', 'deleteReceipt…
  - packages/records/test/browser/records-restart.spec.ts 'records survive a real browser restart; tampering, wrong key, AAD swap and truncation are rejected' with proof packages/records/test/browser/proof/2026-11-26-records-restart.txt (Chromium 158, decryptOk true, canaryHits [], modifiedCiphertext/wrongKey/aadSwap decrypt_failed, truncatedChain integrity)
  - apps/extension/src/panel/main.tsx line 61: new EphemeralRecordStore('real') — panel never persists; App.tsx shows 'Records are kept in this panel’s memory only'
  - apps/extension/src/panel/ReceiptPanel.tsx 'What you saw' locked snapshot + saved quotes; apps/extension/test/panel-app.test.tsx 'saving a record writes to the in-memory store and says it is not persistent'; tests/e2e/panel-records.spec.ts 'save a record → ... → .ics download; zero egress; axe clean'
  - Ran store.test.ts in targeted unit run → passed
- Gaps:
  - RR: save/restart/decrypt on owner desktop Chrome NOT RUN (G4 owner step)
  - Extension panel does not use the encrypted store at all (ephemeral only), so persistence is not delivered to users
  - No user-facing delete or export controls in the panel (library only)
  - Retention/export hardening (E) not done
  - Coordinated rollback of a single receipt (old head plus its old events) is undetected by design (review L-1); a monotonic counter or anchor would be needed for full anti-rollback
  - The unit-level tamper and canary tests use fake-indexeddb; real-IndexedDB coverage relies on one recorded Chromium spec run, which I did not re-execute in this verification
  - The panel's ephemeral mode is deliberate (persistence not switched on until owner verification), not a crypto-failure fallback, so the 'if crypto fails, ephemeral only' path is exercised in the library but not wired through openRecordsWithFallback in the extension
- Next slice: Behind a build flag defaulting off, wire openRecordsWithFallback({db:'sd-private'}) in apps/extension/src/panel/main.tsx, and add 'Delete this record' / 'Delete all records' buttons in ReceiptPanel.tsx calling deleteReceipt/deleteAll with confirmation; add jsdom tests in apps/extension/test/panel-records.test.tsx (fake-indexeddb) for delete and for fallback banner when crypto unavailable; extend records-harness for the owner G4 restart run. ~4 h; flag flips only after owner Chrome restart evidence.

## F35 — PARTIAL

- Ledger before audit: IN_PROGRESS — BeforeYouPay rendered in panel e2e; stale/unavailable honesty fixes pending lane E push
- Auditor: PARTIAL; recorded: **PARTIAL**
- Scope: H-core · G2: three plain statements + cost, unknowns and stale warning; no Pay interception verified by DOM listener audit; evidence one click away (CI).
- Skeptic verdict: I checked this at HEAD f2416e0 and PARTIAL holds up. What is in place: - `packages/ui/src/components/BeforeYouPay.tsx` renders three numbered statements, a cost line, an unknowns line and a status area for the stale warning. The page text sits behind a `<details>` element ('See the page text behind this'). The component has no form, and its copy says Square Deal does not touch the merchant's Pay button. - `beforeYouPayView` (`packages/ui/src/view-model.ts`, around line 751) returns early for unavailable and stale pages with no statements and no cost. So the stale and unavailable fixes that `docs/STATUS.md` lists as 'pending' are already in the code. - `DecisionFlow.tsx` line 130 renders the component when both a total and an offer exist. - The cited unit tests exist and assert what the auditor says they assert. The inputs come from engine `evaluate()` on synthetic test fixtures, not from a model adapter or a fixture answer key. - `components.test.tsx`: exactly 3 statements, the unknown cost and unknowns text, and no `<form>`. The stale case shows only the warning, with 0 statements and no `.sd-cost`. - `review-regressions.test.tsx`: the unavailable case renders no `$` figure, and a changed page shows no totals or statements. - `view-model.test.ts`: mandatory follow-on charges are never called cancellable. - I ran `npx vitest run --project unit` on those 3 files: 97/97 passed. Why it is not PASS: `docs/REVIEW_AND_PLAN.md` §7 requires 'No Pay interception, verified by a DOM listener audit', and no such test exists. A grep of `apps/extension/src/content` finds no `preventDefault`, `stopPropagation` or `.click()`. The only listeners are a capture-phase document `change` listener and `pagehide` in `capture.ts`, but that is only a grep, not an audit test. There is also no re…
- Evidence:
  - packages/ui/src/components/BeforeYouPay.tsx; packages/ui/src/view-model.ts beforeYouPayView (stale/unavailable → no statements or cost)
  - packages/ui/test/components.test.tsx 'three statements, cost and unknowns; no form element', 'stale: warning only — no statements or totals from the old page'
  - packages/ui/test/view-model.test.ts 'before-you-pay never calls mandatory follow-on charges cancellable'; packages/ui/test/review-regressions.test.tsx 'BeforeYouPay renders nothing numeric when unavailable', 'changed page: no ... totals'
  - Rendered in DecisionFlow step 4 → extension panel and web preview; evidence via <details> 'See the page text behind this'
  - Stale/unavailable fixes noted as pending in STATUS are present in code (beforeYouPayView early returns)
  - No Playwright spec asserts 'Before you pay' content (grep tests/e2e for 'Before you pay'/'sd-before' → none)
  - No DOM listener audit test; content script apps/extension/src/content/capture.ts adds a capture-phase document 'change' listener (observation for staleness) — not audited for preventDefault/click interception
- Gaps:
  - 'No Pay interception verified by a DOM listener audit' — no such test exists
  - No real-Chromium e2e asserting the three statements/cost/unknowns on store scenarios (e.g. trial A, meal kit A, trial D)
  - docs/STATUS.md claims 'BeforeYouPay rendered in panel e2e', but no e2e spec checks any Before You Pay content, so that STATUS note overstates the evidence
  - STATUS still shows IN_PROGRESS with the stale and unavailable fixes 'pending', but both fixes are already in the code; the ledger is out of date
  - No e2e test checks that the stale warning appears in the real extension panel after a page change; panel-flow changes the page but does not check the Before You Pay card
- Next slice: Add a Playwright test in tests/e2e/store-pipeline.spec.ts (extend store-pipeline/observe.ts to collect .sd-before statements/cost/unknowns) asserting 3 statements + cost on trial A and 'Unknown' with no numeric max on trial D. Add a listener audit in tests/security/content-egress.spec.ts (or a new tests/e2e spec): wrap EventTarget.prototype.addEventListener before content-script injection, run a capture, assert no click/submit/keydown listeners are registered by the extension and that the store's Buy button click still reaches the page handler (defaultPrevented false). ~3-4 h.

## F36 — NOT_STARTED

- Ledger before audit: NOT_STARTED
- Auditor: NOT_STARTED; recorded: **NOT_STARTED**
- Scope: E (G6), proof RR; deps N7 + F17. No H scope; registry criteria are the E definition.
- Owner-blocked: N7 real on-device classification needs G0b real Nano; rules-only slice is not blocked.
- Evidence:
  - grep for N7 / cancel-screen / cancel-flow / escape-hatch across packages/ apps/ tests/ (excluding node_modules/dist): no hits. No F36 code or tests exist.
  - apps/web/store/src/scenarios.ts only has cancellation *policy clauses* (processing/effective/access wording, lines 138-175). There is no fictional cancel-flow page with steps for guidance to classify.
  - Related substrate (not F36): packages/records/src/status.ts derives CANCEL_REQUESTED vs CANCEL_EFFECTIVE_OBSERVED (request != effective), tested in packages/records/test/status.test.ts (ran: 2 files / 37 tests passed together with store.test.ts). apps/extension/src/panel/records-view.ts has the pill text 'Cancel requested (not yet confirmed)' vs 'Cancellation confirmed on page'.
  - Command run: npx vitest run --project unit packages/records/test/store.test.ts packages/records/test/status.test.ts -> Test Files 2 passed, Tests 37 passed.
- Gaps:
  - No fictional cancellation flow page to guide on (registry: 'actual fictional flow guidance works').
  - No observed-step classifier (rules or N7) and no step-guidance UI in apps/extension/src/panel.
  - No 'unclear step asks user' path, no test proving no fabricated link/step count.
  - No test proving no automated click/cancellation on a cancel page.
  - N7 real Nano classification: NOT RUN (G0b owner-blocked).
- Next slice: Rules-only slice: (1) add a 2-3 step fictional cancel flow to apps/web/store (e.g. account -> 'Cancel plan' -> retention offer -> confirm screen with request-received vs effective wording), synthetic text only; (2) add a pure classifier packages/extract/src/cancel-step.ts mapping captured snippets to an enum {account_page, retention_offer, confirm_request, request_received, effective_confirmation, unknown} with exact evidence refs and unknown on ambiguity; (3) panel component in apps/extension/src/panel showing 'what this screen appears to be' + quoted evidence, never a step count or link, an…

## F37 — PARTIAL

- Ledger before audit: IN_PROGRESS — Local request draft merged; label-grounding fix in flight. Synthetic cloud C3 NOT STARTED
- Auditor: PARTIAL; recorded: **PARTIAL**
- Scope: H-target · G4: local template from facts only; synthetic C3 with exact semantic payload preview, frozen, re-approval after any edit; ungrounded fact/date draft rejected (CI; RR C3).
- Owner-blocked: G0c real cloud (Firebase project/App Check) for RR C3
- Skeptic verdict: I checked this at HEAD f2416e0. The FEATURES.md and REVIEW_AND_PLAN.md §7 acceptance for F37 has two halves: (1) a local template built from facts only, where a draft with an ungrounded fact or date is rejected; (2) a synthetic C3 cloud review that shows the exact semantic payload preview, freezes it, and requires re-approval after any edit. H scope is "template + synthetic C3". Half (1) is real and tested. packages/records/src/draft.ts builds plain text from a fixed template, typed facts and original evidence quotes. It uses no model and no network. checkDraftGrounded runs on every draft and throws DraftGroundingError on failure. I ran packages/records/test/draft.test.ts: 8/8 passed. The tests cover these cases: - A disclosed renewal is classed 'consistent' and the draft has no wrong/doesn't-match wording. - A discrepancy asks for clarification and does not accuse. - An unresolved charge leaves out the unknown date. - Every digit in a draft appears in the fact strings. - The filter rejects an added '$3.00', an added date, 'fraud', 'consumer law … must refund' and a URL. - Labels are flattened to one line. - Review M-3: labels cannot carry amounts or law wording, and a one-character label cannot ground digits. So the "in flight" label fix is present. - approveDraft/isApprovalCurrent: a sha256 match holds on the same text and fails after an edit. I ran apps/extension/test/panel-records.test.tsx: 11/11 passed. The draft is in a readOnly textarea. Copy writes exactly the draft text to the clipboard, and if the clipboard API is missing it selects the text instead. Amounts and dates in the draft are checked against the facts, and there is no send action or link. The capture orchestrator in that test is labelled FAKE, but the draft and reconciliation it exercises are the rea…
- Evidence:
  - packages/records/src/draft.ts buildRequestDraft, checkDraftGrounded, BANNED_DRAFT_WORDS, labelUsable, approveDraft/isApprovalCurrent (sha256 of text)
  - packages/records/test/draft.test.ts 'F37/F20 local request draft': disclosed renewal no false claim; unexplained charge asks, never accuses; unresolved omits unknown; only facts' digits appear; grounding filter rejects ungrounded amount/date and legal/accusatory wording; untrusted labels flattened; 'review M-3' labels cannot smuggle amounts; 'approval is bound to the exact text: any edit requires…
  - apps/extension/src/panel/ReceiptPanel.tsx 'Ask the merchant' → read-only textarea + Copy, no send/links
  - apps/extension/test/panel-records.test.tsx 'one-time purchase charged again → ... a grounded, read-only draft with Copy', 'a charge before the saved purchase → ... draft available, no accusation'; tests/e2e/panel-records.spec.ts 'save a record → user-reported charges reconciled → draft → .ics download; zero egress; axe clean'
  - Label-grounding fix noted as in flight is present (review M-3 test)
  - No C3 prompt: packages/ai-cloud/src/prompts has only c1.ts, c2.ts; studio has no case-file/payload-preview UI
- Gaps:
  - Synthetic C3 cloud review NOT STARTED (no prompt, no studio surface); RR C3 BLOCKED G0c
  - No 'exact semantic payload preview' + freeze UI; approveDraft/isApprovalCurrent not used by any UI
  - Edited facts → re-approval not exercised end to end
  - STATUS.md row for F37 is stale: it still says the label-grounding fix is 'in flight', but the review M-3 fix and its test are already at HEAD.
  - Approval and re-approval exist only as a library helper over the draft text. Nothing binds approval to a 'semantic payload' (structured facts). The edit flow does not exist because the panel textarea is read-only.
  - The panel never offers a draft for a consistent (disclosed renewal) charge: the 'Ask the merchant' button is absent. So 'disclosed renewal not false claim' in the draft is checked only at library level.
  - Evidence quotes (untrusted merchant text) count as grounding facts, so digits inside a saved quote can appear in the draft. That is by design, since quotes are original evidence, but quote length is capped at 300 characters and only up to 3 quotes are used.
  - The e2e spec tests/e2e/panel-records.spec.ts was NOT RUN in this verification.
  - No ADR-007 post-filter is applied to model prose for C3, because no C3 model output exists yet.
- Next slice: Public-side only: add packages/ai-cloud/src/prompts/c3.ts (typed DraftFacts-shaped semantic payload schema, output schema = draft text) and a studio pane in apps/web/studio/src/App.tsx that shows the exact JSON payload built from a synthetic fixture, freezes it via approveDraft (digest over canonical JSON), disables send when isApprovalCurrent is false after edit, and runs the returned draft through checkDraftGrounded before display. Tests with the existing fake generator in apps/web/studio/test (app.test.tsx): edit → re-approval required; ungrounded date rejected. No extension changes. ~4 h;…

## F38 — NOT_STARTED

- Ledger before audit: NOT_STARTED
- Auditor: NOT_STARTED; recorded: **NOT_STARTED**
- Scope: E (G6), proof CI; deps F17 F31. Registry criteria are the E definition.
- Evidence:
  - No dashboard/aggregation code: grep for subscriptions/portfolio/monthly/yearly totals found nothing in packages/ or apps/.
  - Panel only reports a saved count: apps/extension/src/panel/App.tsx:182 setSave({ kind: 'saved', count: (await records.listReceiptIds()).length }); ReceiptPanel.tsx renders a single receipt.
  - Substrate present and tested: packages/records/src/store.ts listReceiptIds/deleteReceipt/deleteAll; packages/records/test/store.test.ts 'deleteReceipt removes the receipt, head, events and evidence (verified in raw storage)' and 'deleteAll crypto-erases ...'; packages/records/test/status.test.ts 'duplicates (same dedupeKey, same content) collapse ...' and 'out-of-order events are sorted by occurr…
  - ReceiptRecordSchema (packages/records/src/receipt.ts:83-109) carries currency, terms.recurring, terms.fixedCharges, cancellation.cutoff as facts with unknown kinds, enough to derive next charge/cutoff.
  - Ran: npx vitest run --project unit packages/records/test/store.test.ts packages/records/test/status.test.ts -> 37 passed.
- Gaps:
  - No list of all saved receipts in the panel (no per-receipt view, filter or delete control).
  - No next known charge/cutoff derivation across receipts.
  - No monthly/yearly modeled vs observed totals; no currency partition (currencies must not be combined).
  - No test that duplicate events are not double-counted in totals, that unknown dates/totals are shown as unknown (not 0), or that deletion/refresh updates the ledger.
- Next slice: Pure function packages/records/src/ledger.ts: buildLedger(receipts: LoadedReceipt[], now: Instant) -> per-receipt rows {label, nextCutoff / unknown, nextModeledCharge / unknown, observedCharges (from deriveStatus active, deduped)} and totals partitioned by currency (BigInt minor) for modeled monthly/yearly vs observed, with an explicit unknownCount so any unknown amount makes the total 'at least X, N unknown' rather than summing 0. Tests in packages/records/test/ledger.test.ts: duplicate CHARGE_OBSERVED counted once, USD+EUR never combined, missing recurring -> unknown, deleteReceipt then reb…

## F39 — PARTIAL

- Ledger before audit: IN_PROGRESS — Panel privacy log counts (on-device runs, guard refusals, blocked attempts) from content-free events
- Auditor: PARTIAL; recorded: **PARTIAL**
- Scope: H-core (minimal) · G0/G2: meter shows recorded source, duration, run count and blocked attempts from instrumented log; never global '0 bytes'; log contains no private text (canary scan) (CI; RR figures).
- Owner-blocked: Real Nano figures: G0b
- Skeptic verdict: I checked every cited file at HEAD f2416e0 and they exist and do what the claim says. packages/ui/src/provenance.ts privacyMeterView counts on-device runs, guard refusals and blocked attempts from PrivacyEvent, and it returns a scope statement with no "0 bytes" claim. PrivacyMeter.tsx renders those counts, the last on-device duration and the scope text. apps/extension/src/panel/main.tsx:25 wires GuardedLocalModel onEvent to PrivacyLog.push, and App.tsx:208 passes the log to DecisionFlow. I ran the cited tests and they pass. The ui view-model and components tests passed under the unit project. panel-app.test.tsx passed under the unit project; it uses jsdom, a fake capture and the real guarded adapter with no LanguageModel, and asserts '0 on-device AI runs' and '1 run refused before the model started'. guarded-adapter.browser-sdk.test.ts is in the unit-browser-sdk project, not the unit project. 'audit events never contain payload text' passed there (12/12). That test scans the events with the canary checker and uses a fake LanguageModel, which the test itself labels 'logic only, NOT real inference'. That is fine for proving the log holds no payload text, but it is not real Nano evidence. The minimal acceptance in REVIEW_AND_PLAN section 7 is not fully met. It asks for 'blocked attempts from the instrumented log', but grep finds egress_blocked and securitypolicyviolation only in provenance.ts, the view-model test and apps/extension/test-pages/sdk-probe.ts. Nothing in the shipped panel produces them, so blocked egress is never counted. FEATURES.md also asks for 'approved semantic field bytes' and the source per run. inputChars is logged but never shown, and the meter shows only aggregate counts. The meter has no assertion in real Chromium. IN_PROGRESS in STATUS.md is also…
- Evidence:
  - packages/ui/src/provenance.ts privacyMeterView + PrivacyEvent; packages/ui/src/components/PrivacyMeter.tsx (scoped copy, last on-device duration)
  - apps/extension/src/panel/App.tsx PrivacyLog fed by GuardedLocalModel onEvent (apps/extension/src/panel/main.tsx line 25)
  - packages/ui/test/view-model.test.ts 'privacy meter counts from the content-free log and never claims "0 bytes"'; components.test.tsx 'privacy meter: counts + scoped copy, no "0 bytes"'
  - apps/extension/test/panel-app.test.tsx 'provenance shows Rules only ... the guard refusal is logged' asserts '0 on-device AI runs' and '1 run refused before the model started'
  - packages/ai-local/test/guarded-adapter.browser-sdk.test.ts 'audit events never contain payload text' (canary scan of events)
  - Web preview passes privacyEvents=[] (rules only, no model) — meter shows zero runs with scope copy
  - No producer of 'egress_blocked' events anywhere in apps/ (grep): 'blocked attempts' counts only discarded non-local runs; no securitypolicyviolation listener in panel
- Gaps:
  - Blocked egress attempts are never recorded: no securitypolicyviolation → egress_blocked producer, so CSP-blocked attempts are invisible to the meter
  - Source per run is not displayed (only aggregate 'on-device runs'); approved semantic field bytes not shown (registry)
  - No real-Chromium e2e assertion of the meter; RR figures with real Nano NOT RUN (G0b)
  - The scope copy shown to users states 'Square Deal's pages are blocked from sending network requests (tested in Chrome)'. That is a claim inside the meter that its own log does not back, because no egress_blocked events are ever recorded. The supporting real-Chrome test needs to be cited, or the copy hedged.
  - The 'blocked or discarded attempts' line counts run events whose source is not on_device under the same label as CSP blocks. Only the discard half is ever produced, so the label promises more than is measured.
  - The canary test for payload-free events uses a fake LanguageModel. Nothing checks that real Nano run events stay content-free (G0b, NOT RUN).
  - The meter has no 'clear log' control or test. FEATURES.md acceptance asks for 'Clear logs'.
- Next slice: In apps/extension/src/panel/boot.ts (or main.tsx) add a document 'securitypolicyviolation' listener that pushes {type:'egress_blocked', channel: e.effectiveDirective, at} (directive only, never blockedURI) into PrivacyLog; add a unit test in apps/extension/test/panel-app.test.tsx dispatching a synthetic SecurityPolicyViolationEvent and asserting '1 blocked or discarded attempt' and no URL in events; add an assertion in tests/security/egress.spec.ts (test build) that after the probe the panel meter count is ≥1. ~3 h.

## F40 — PARTIAL

- Ledger before audit: IN_PROGRESS — Provenance strip from actual extraction outcome (rules vs on_device); real on_device metadata NOT RUN
- Auditor: PARTIAL; recorded: **PARTIAL**
- Scope: H-core · G0/G2: badge driven by returned inferenceSource and rules/unavailable enum; missing/contradictory → 'unknown source'; cloud never shows device label (unit + e2e) (CI; RR).
- Owner-blocked: Real on_device metadata: G0b
- Skeptic verdict: F40 is PARTIAL, not PASS. Checked at HEAD f2416e0 against docs/FEATURES.md:58 and docs/REVIEW_AND_PLAN.md:313. PASS needs real Nano and cloud calls labelled from their returned metadata, and a unit plus e2e proof that a cloud response never gets the device label. Real labelling was never run, and no e2e covers a cloud-sourced result. What exists and does what the claim says: - packages/ai-local/src/guarded-adapter.ts:161-164 reads res.response.inferenceSource. Any result that is not ON_DEVICE is thrown away as source_mismatch, labelled in_cloud if the source says cloud and unknown otherwise. - packages/ui/src/provenance.ts localLaneView only gives the 'Gemini Nano on this device' label to an ok on_device outcome. in_cloud gets 'Cloud — not expected here'; unknown or unavailable with ok:true gets 'Unknown source'; failures get 'On-device AI unavailable' with a reason; rules and not_run are separate. - apps/extension/src/panel/App.tsx localLane gives the device label only when the source is on_device, the model outcome is accepted and the local result is ok and on_device. Anything else shows 'Rules only' with a note about the model. Tests: - view-model.test.ts:269 and components.test.tsx:244 assert the behaviour described above. - controller.test.ts:57 uses a fake outcome of source_mismatch/in_cloud and checks the panel falls back to rules. - I ran npx vitest run --project unit on these files plus the ai-local browser-sdk file: 3 files passed, 80 tests. Only 3 files ran, so the ai-local file is probably in a different vitest project and I did not run it. - The e2e assertions at panel-flow.spec.ts:73-74, preview-flow.spec.ts:116-117 and store-pipeline.spec.ts:155-156 exist, but they only cover the rules-only path. I did not run them (Playwright not allowed in this check).…
- Evidence:
  - packages/ai-local/src/guarded-adapter.ts reads res.response.inferenceSource; non-ON_DEVICE → source_mismatch (in_cloud or unknown), discarded
  - packages/ui/src/provenance.ts localLaneView; packages/ui/src/components/ProvenanceStrip.tsx
  - packages/ui/test/view-model.test.ts 'device label only for an on_device source; cloud never gets it; contradictory metadata is "Unknown source"'; components.test.tsx 'two lanes driven by the actual source; cloud never shows the device label'
  - apps/extension/test/controller.test.ts 'model failure or non-local source falls back to rules with the reason recorded' (fake outcome source_mismatch/in_cloud)
  - apps/extension/src/panel/App.tsx localLane: device label only for accepted on_device extraction
  - e2e: tests/e2e/panel-flow.spec.ts 'capture → rules-only extraction ...' asserts 'Rules only' and no 'Gemini Nano on this device'; tests/e2e/preview-flow.spec.ts 'honest trial: banner, rules-only provenance...'; store-pipeline.spec.ts 'measure *' asserts provenance contains 'Rules only'
  - packages/ai-cloud/src/cloud-adapter.ts rejects non-IN_CLOUD source (studio side)
- Gaps:
  - No unit test of GuardedLocalModel with a mocked SDK returning inferenceSource 'in_cloud' or undefined → source_mismatch (only the controller with a fake outcome)
  - No e2e where a cloud-sourced result is injected and the panel is checked for absence of device label
  - No explicit 'loading' lane state while extracting (lane shows 'Not run yet' during capture/extract)
  - Real Nano metadata labelling NOT RUN (BLOCKED G0b)
  - The ai-local test (guarded-adapter.browser-sdk.test.ts) never exercises the discard path: no test has the SDK return inferenceSource 'in_cloud' or undefined through a passing guard and checks for source_mismatch. grep finds source_mismatch only in the src files and in controller.test.ts.
  - There is no unit test of App.tsx localLane(). The rule that a non-local source falls back to 'Rules only' and never the device label is only checked indirectly, through controller state and a rules-only e2e.
  - In the panel, a discarded in_cloud or unknown result shows as 'Rules only' with a modelNote. The 'Unknown source' and 'Cloud — not expected here' labels are only reachable in the ui package's ProvenanceStrip tests, not in the extension panel. That is consistent with the spec but not demonstrated end to end.
  - There is no explicit loading state while extraction runs ('Not run yet' is shown instead), and the acceptance text lists loading among the required states.
  - The studio-side check in cloud-adapter.ts that rejects non-IN_CLOUD results has no real cloud call run. Real Nano and real cloud labelling are NOT RUN (blocked on G0b).
- Next slice: In packages/ai-local/test/guarded-adapter.browser-sdk.test.ts add two cases using makeFakeLanguageModel plus a stubbed generateContent response with inferenceSource 'in_cloud' and undefined → expect {ok:false, reason:'source_mismatch'} and a run event with ok:false. Add a 'running' LocalLaneInput kind in packages/ui/src/provenance.ts mapped from controller phase 'extracting' in App.tsx localLane, with a unit test in view-model.test.ts and panel-app.test.tsx. ~2-3 h.

## F41 — NOT_STARTED

- Ledger before audit: NOT_STARTED
- Auditor: NOT_STARTED; recorded: **NOT_STARTED**
- Scope: E (G6), proof CI + RR; deps N6 F25; §7 notes it needs the data: CSP ADR.
- Owner-blocked: N6 cropped-image verdict needs G0b real Nano (multimodal) and a data: CSP ADR decision; measured-subset slice is not blocked.
- Evidence:
  - No disclosure-score/rubric code anywhere; grep 'disclosure' finds no implementation.
  - Related measurement only: apps/extension/src/content/visibility.ts implements contrastRatio(), MIN_FONT_PX=8, MIN_CONTRAST=2 etc. as a fail-closed capture filter (verdict 'visible'/'suspicious'), not a prominence comparison. Exercised in tests/e2e/capture-lines.spec.ts (comment line 34: suspicious contrast<2:1 item never merged) and tests/e2e/capture-content.spec.ts with tests/fixtures/pages/hidd…
  - docs/ADR has 0001-0006 only; no data: CSP ADR for cropped images exists.
  - No N6 vision/crop code; no user crop approval UI.
- Gaps:
  - No documented rubric comparing matched prominent vs subordinate terms (font size, contrast, distance, visibility).
  - No per-component explanation UI in panel.
  - No user-approved crop flow, no sensitive-field exclusion test for crops, no data: CSP ADR.
  - N6 local image verdict: NOT RUN (G0b real Nano, multimodal support unverified).
- Next slice: Measured-subset slice without vision: extend the content-script capture to record, for each captured snippet, the already-computed style metrics (font px, contrast ratio, opacity, bounding box) as numbers; add pure packages/extract/src/prominence.ts that, given a matched pair (headline price snippet vs recurring/renewal-term snippet, both with evidence ids), returns component comparisons (size ratio, contrast ratio, vertical distance px, in-viewport) with a documented rubric in docs/ (no single 'fairness' score; unknown component when a metric is missing). Tests: unit fixtures + one new tests…

## F42 — PARTIAL

- Ledger before audit: IN_PROGRESS — ICS builder (RFC 5545, injection tests, earliest-safe cutoff when zone unevidenced) + panel download button tested in jsdom and real Chromium; import into real calendar NOT RUN
- Auditor: PARTIAL; recorded: **PARTIAL**
- Scope: H-target (ICS) · G4: reminder from evidenced cutoff − processing − buffer; correct UTC and deterministic UID; missing date → no event; injection escaped (CI). Alarms/notifications/restart-reschedule = E.
- Skeptic verdict: PARTIAL is the right status. Every cited file exists at HEAD f2416e0 and tests what the claim says. I reran ics.test.ts and panel-records.test.tsx with vitest --project unit: 2 files, 25 tests, all passed. What the code and tests show: - packages/records/src/ics.ts computeReminder calculates the reminder as cutoff − dmax − 1 s (when the cutoff is strictly before) − buffer, using BigInt epoch seconds. It returns no event with a reason when the cutoff is unknown, the processing bound is unknown, the buffer is invalid, or the reminder time has already passed. Unknown inclusivity and unknown effectiveOn both take the earlier reading and add a stated assumption. - reminderInputFromReceipt only uses facts marked observed or derived. With no evidenced zone, zone.ts resolveTimeRef takes the earliest instant over every offset from −12:00 to +14:00 (the review H-1 fix). - buildIcs builds RFC 5545 text from typed fields only: - a fixed allowlist of properties - UTC Z times - a UID that is the SHA-256 of receiptId/kind - TEXT escaping, removal of control characters, and 75-octet folding - a self-check through validateIcs - ics.test.ts asserts concrete values (for example 2026-11-29T11:59:59Z), a CRLF + ATTENDEE injection that creates no property, escaping, folding that never splits a UTF-8 sequence, and that the validator rejects bad input. - The panel tests check the real buildIcs output from the rendered UI: DTSTART 20261128T235959Z, the blob URL comes from the extension's own origin, and validateIcs passes. With no cancellation deadline, or no processing time, there is no button and the reason is shown. The capture orchestrator in these tests is a fake on a synthetic page. That does not affect F42, because the reminder logic is deterministic and is not a model output. - The e2e…
- Evidence:
  - packages/records/src/ics.ts buildIcs, reminderInputFromReceipt; packages/records/src/zone.ts
  - packages/records/test/ics.test.ts: 'cutoff − max processing − 1 s (strict before) − buffer, in UTC'; 'missing cutoff or ... missing processing bound → no event'; 'unknown inclusivity/effectiveOn take the conservative (earlier) reading'; 'from a saved receipt: the evidenced cutoff ... unknown cutoff → no event'; 'review H-1' zone-unevidenced earliest cutoff; 'well-formed: CRLF, allowlisted propert…
  - apps/extension/src/panel/ReceiptPanel.tsx REMINDER_BUFFER_SEC=86400, same-origin blob download, reason text when no reminder
  - apps/extension/test/panel-records.test.tsx 'calendar reminder: download produces an ICS that passes buildIcs validation', 'no cancellation deadline on the page → no reminder button', 'no processing time on the page → no reminder button', 'merchant zone not stated → ... reminder uses the earliest cutoff over all zones'
  - tests/e2e/panel-records.spec.ts 'save a record → ... → .ics download; zero egress; axe clean'; 'the boot.ts guard still cancels an external link click in the real panel'
  - Not in web preview (preview has no records by design)
  - Ran ics.test.ts in targeted unit run → passed
- Gaps:
  - E: chrome.alarms + notification opt-in NOT STARTED
  - E: restart/reschedule reconciliation NOT STARTED (records are ephemeral in panel)
  - Import into a real calendar app NOT RUN (manual)
  - E: no chrome.alarms or notifications usage anywhere in apps/extension/src (confirmed by grep); not started
  - E: restart/reschedule reconciliation of reminders not started; the panel builds the reminder once per load and has no persisted scheduling
  - Importing the .ics into a real calendar app (e.g. Google Calendar, Apple Calendar) was NOT RUN; no proof the alarm fires there
  - The e2e spec tests/e2e/panel-records.spec.ts was not rerun in this verification; its PASS comes from STATUS and CI only
  - docs/STATUS.md still says F42 is IN_PROGRESS; change it to PARTIAL (H scope) so the ledger matches
  - The buffer is fixed at 86400 s (REMINDER_BUFFER_SEC) in the panel; FEATURES.md calls it configurable but users cannot change it
  - The e2e test checks the DTSTART format only, not the exact value; the exact time is checked only in the jsdom and unit tests
- Next slice: Record H as PASS(H, CI) in STATUS. For E: add a pure scheduleReminders(receipts, now) in packages/records/src (returns alarm specs derived from the same ICS reminder time, none for missing dates, past-due → none) with unit tests for reschedule after a corrected event and for restart reconciliation; SW chrome.alarms wiring only after F33 persistence is enabled. ~3 h for the pure slice.

## F43 — PARTIAL

- Ledger before audit: PARTIAL — 12 fictional scenarios, demo clock, mutation lab, axe 0, zero egress; no-install /preview/ 6 Chromium e2e; hosted deploy NOT RUN; due-now/exit values pending SP-1 fix
- Auditor: PARTIAL; recorded: **PARTIAL**
- Scope: H-core · G2–G4: hosted fictional store with honest/ambiguous/missing/mutated cases, visible demo clock and reset; oracle absent from production build (scan); judges run core without account/payment; access verified through 17 Dec 03:30 IST (CI; RR hosting).
- Owner-blocked: O4 hosting deploy (Firebase Hosting, App Check) and access verification through judging; G0b/G0c for real inference
- Skeptic verdict: I agree with PARTIAL, and nothing I found supports PASS. The cited files are at HEAD f2416e0: apps/web/store/src (App.tsx, scenarios.ts, clock.ts, state.ts, money.ts) and apps/web/preview/src. firebase.json has hosting for /store/ and /preview/ with connect-src 'none'. The tests do assert what is claimed: - store-scenarios.spec.ts covers the switcher, trial-annual-a to i, mealkit-intro-a/b and stream-monthly-a, and checks that Buy/Start only shows a notice and does not navigate. - store-controls.spec.ts covers the demo clock, exact-cent totals, the mutation presets and free edit, reset of scenario and clock, and the hash round-trip. - store-privacy.spec.ts scans the built bundle for answer-key markers, decision states, firebase and remote URLs. It checks that store source has no "expected" or "oracle", that the rendered DOM in every scenario has no answer key, and that there are no forms or enabled card fields. - preview-flow.spec.ts shows the 'Rules only' label and checks that a judge mutation shows 'Page changed — check again'. - Commit 5e72d38 (SP-1..SP-4, SP-6 fixes) exists, so the 'pending SP-1 fix' note in STATUS is stale. No fake adapter is passed off as real inference. The preview is labelled as the rules-only fallback, and expected answers stay in the tests. The feature is not complete against FEATURES.md, which lists 'cancellation and invoice simulation' and 'hosted access through judging'. A grep of the store source finds cancellation only as checkout clause wording and no invoice or receipt simulation. Hosted deploy is NOT RUN, so the REVIEW_AND_PLAN section 7 condition 'Access is verified through 17 Dec 03:30 IST' (RR hosting, owner O4) is not met. Real inference is not shown on the store; only the labelled fallback is. I did not re-run the Playwright e2e…
- Evidence:
  - apps/web/store/src/{App.tsx,scenarios.ts,clock.ts,state.ts,money.ts}; apps/web/preview/src/* (store + rules-only panel, connect-src 'none'); firebase.json hosting config present
  - tests/e2e/store-scenarios.spec.ts (switcher, trial-annual-a..i, mealkit-intro-a/b, stream-monthly-a, 'Buy/Start only shows the demo notice; no navigation')
  - tests/e2e/store-controls.spec.ts (demo clock in Asia/Kolkata and America/Los_Angeles, exact-cent totals, F28 mutation lab presets/free edit, 'reset restores the scenario defaults and the clock', hash round-trip)
  - tests/e2e/store-privacy.spec.ts 'zero non-local requests and zero CSP violations...', 'built store bundle: no answer-key markers, no decision states, no firebase, no remote URLs', 'rendered DOM in every scenario carries no answer key', 'no real payment/account collection surface'
  - tests/e2e/store-a11y.spec.ts (axe per scenario and preset; keyboard only)
  - tests/e2e/preview-flow.spec.ts (honest trial, ambiguous C, missing price D, judge mutation → 'Page changed — check again', axe at 1280/390)
  - tests/e2e/store-pipeline.spec.ts real store → extension panel (31 tests); SP-1 fixed at 5e72d38 (STATUS note 'pending SP-1 fix' is stale)
  - scripts/verify-release.mjs scans extension release for oracle markers
- Gaps:
  - Hosted deploy NOT RUN; access through 17 Dec 03:30 IST not verified (owner O4)
  - Registry full scope: cancellation flow and invoice simulation in the store not implemented (only checkout scenarios)
  - Real inference on the store NOT RUN (G0b/G0c); only labelled rules fallback evidenced
  - Playwright e2e results (store-*, preview-flow, store-pipeline) were not re-run in this check; they rest on the STATUS ledger.
  - STATUS row for F43 still says 'pending SP-1 fix' after 5e72d38 merged; the ledger needs updating.
  - The App Check / hosting headers in firebase.json have not been checked on a live deploy (only the config file exists).
- Next slice: Owner-independent slice: add a fictional 'Manage subscription' cancellation page and an invoice view to apps/web/store/src (new scenario route with request-received vs effective confirmation text and a dated synthetic invoice, no forms), plus store-scenarios.spec.ts and store-privacy.spec.ts coverage (no answer key, no form submit). ~4 h. Hosting deploy + access check remains owner-gated (do not deploy without approval).

## F44 — BLOCKED

- Ledger before audit: NOT_STARTED
- Auditor: BLOCKED; recorded: **BLOCKED**
- Scope: P (G7), EXT: external approval required; §7 'remains NOT_STARTED/BLOCKED until authorized. Never mocked as real.'
- Owner-blocked: Owner approval + external privacy/abuse review + Firebase Firestore/Auth configuration (P tier, G7).
- Evidence:
  - No Firestore/Auth rules, no submission code, no aggregation code: find for firestore.rules returned nothing; grep 'collective' no hits.
  - Extension has no cloud path by design (ADR-0002 boundaries; tests/security/egress.spec.ts canary suite), so no report-submission path exists.
- Gaps:
  - Everything: minimized report schema, Firestore/Auth/App Check, server-side validation, moderation, aggregation thresholds, retraction/deletion, abuse tests, external privacy/abuse review.
- Next slice: Only after owner authorization: define a minimized PatternReport zod schema in packages/domain (pattern enum, standardized term enum, count bucket, public source ref; no free text/URL/ids) with rejection tests for free text, personal identifiers and oversize; keep it as a local exportable file (as IMPLEMENTATION_PLAN §8.3 allows) before any Firestore work. No network code in the extension.

## F45 — NOT_STARTED

- Ledger before audit: NOT_STARTED
- Auditor: NOT_STARTED; recorded: **NOT_STARTED**
- Scope: E (G6) local: user-selected saved/public observed offers; P for a wider catalog.
- Evidence:
  - No cross-offer comparison code: grep for compare/rank/optimizer finds only packages/engine/src/clarify.ts rankClarifications (F06) and single-offer option handling (F13).
  - Engine evaluates one Offer per call (packages/engine/src/index.ts); no multi-offer API, no UI in panel or apps/web/preview.
- Gaps:
  - No selection of multiple saved/public offers.
  - No comparability check (currency, scope, duration, quantity, assumptions) and no ranking by selected criteria.
  - No test that non-comparable benefits/currencies/unknown fees stay separate and that no price is invented.
- Next slice: Pure function packages/engine/src/compare.ts (or packages/records if it reads saved receipts): compareOffers(results: {receiptId, currency, horizon, decision totals}[], criterion: 'total_over_horizon') -> {comparable: ranked group per (currency, horizon, quantity), notComparable: [{id, reason: 'currency'/'horizon'/'unknown_total'/'different_scope'}]} using existing engine totals (BigInt minor; unknown total never ranked, never 0). Tests: USD vs EUR separated, 12-month vs 1-month not ranked together, unknown tax/fee kept out of ranking, ties shown. Then a small panel view over saved receipts s…

## F46 — NOT_STARTED

- Ledger before audit: NOT_STARTED
- Auditor: NOT_STARTED; recorded: **NOT_STARTED**
- Scope: E (G6), proof CI; deps F17.
- Evidence:
  - No portfolio/aggregation-across-receipts code (grep 'portfolio' no hits). packages/engine/src/aggregate.ts is per-plan world aggregation for a single offer (REVIEW §3.7-3.8), not cross-receipt.
  - Substrate: encrypted multi-receipt store + deleteReceipt (packages/records/src/store.ts, store.test.ts), event-sourced status with duplicate/out-of-order idempotence (status.test.ts, status.prop.ts), receipt facts for recurring/fixed charges and cutoff (receipt.ts). Ran store+status unit tests: 37 passed.
- Gaps:
  - No horizon/currency-partitioned cashflow aggregation across receipts.
  - No overlapping-cutoff detection/highlighting.
  - No property that unrelated scenario maxima are never summed across receipts.
  - No recompute-on-delete test at portfolio level; no UI.
- Next slice: Build on the F38 ledger: packages/records/src/portfolio.ts buildPortfolio(receipts, horizon) returning per-currency streams split into recurring (modeled), contingent (from decision snapshot worlds, kept as ranges per receipt, never summed as a joint max) and observed (deduped active charges), plus deadlines list with overlap groups (cutoffs within a configurable window, unknown cutoffs listed separately). Tests: two overlapping cutoffs flagged; a receipt with unknown recurring amount yields 'unknown' not 0; property test (fast-check, fixed seed) that the reported total never equals sum of pe…

## F47 — BLOCKED

- Ledger before audit: NOT_STARTED
- Auditor: BLOCKED; recorded: **BLOCKED**
- Scope: P (G7), EXT; never mocked as real.
- Owner-blocked: Owner approval + separate security review before any external port is opened (P tier).
- Evidence:
  - No agent API/port. apps/extension/manifest.base.json:10 sets "externally_connectable": { "ids": [] }, asserted by tests/security/egress.spec.ts:79 (expect(m.externally_connectable).toEqual({ ids: [] })) and scripts/verify-release.mjs:50 ('externally_connectable not locked down'). This is the correct closed state, not F47 progress.
  - No delegated-intent/nonce/expiry code anywhere.
- Gaps:
  - Delegated intent schema bound to merchant/offer revision/expiry/nonce, replay/stale/out-of-scope -> REQUIRE_HUMAN_REVIEW, authorized port, separate security review, real integration for any enforcement claim.
- Next slice: If authorized, start pure and offline: packages/engine/src/guardian.ts precheck(delegation, offerRevision, decision, usedNonces, now) -> 'ALLOW_ADVISORY' / 'REQUIRE_HUMAN_REVIEW' with reasons (stale revision, expired, replayed nonce, amount/merchant/scope out of delegation, any non-SUPPORTED decision). Unit + property tests for replay/tamper/stale. Do not change externally_connectable.

## F48 — BLOCKED

- Ledger before audit: NOT_STARTED
- Auditor: BLOCKED; recorded: **BLOCKED**
- Scope: P (G7), EXT.
- Owner-blocked: Owner approval of a timestamp service's terms/cost and network egress (the extension has no egress by design).
- Evidence:
  - No timestamp/RFC 3161 code (grep no hits). Digest helpers exist only for internal use: packages/records/src/util.ts sha256Hex, used by draft approval (packages/records/src/draft.ts approveDraft).
- Gaps:
  - Salted digest commitment, user approval preview, TSA request/response, token/imprint/trust-chain/time verification, offline unavailable state, service terms/cost approval.
- Next slice: After approval only: pure local salted commitment packages/records/src/seal.ts (random salt kept locally, canonicalJson + sha256Hex over the receipt export) with tests that an altered receipt or salt fails re-derivation; keep TSA networking out until the service and an egress ADR are approved.

## F49 — BLOCKED

- Ledger before audit: NOT_STARTED
- Auditor: BLOCKED; recorded: **BLOCKED**
- Scope: P (G7), EXT (OAuth verification external gate).
- Owner-blocked: Google OAuth scope verification/security assessment and owner approval; N4 needs real Nano (G0b).
- Evidence:
  - No Gmail/OAuth/mail import code (grep 'gmail' no hits).
  - Reconciliation substrate exists for later reuse: packages/records/src/reconcile.ts with packages/records/test/reconcile.test.ts; received != effective in status.ts.
- Gaps:
  - Selected mail import, local N4 parsing, OAuth least-privilege + revocation, dedupe against F17/F34, external OAuth verification.
- Next slice: Pre-OAuth slice the plan prefers: manual paste/file import of a single synthetic renewal email into a local rules parser (packages/extract/src/mail.ts) producing a CHARGE_OBSERVED / CANCEL_REQUEST_OBSERVED user-report event with evidence quote, dedupe via dedupeKey; tests on fictional emails incl. 'request received' not becoming effective. No OAuth, no network.

## F50 — BLOCKED

- Ledger before audit: NOT_STARTED
- Auditor: BLOCKED; recorded: **BLOCKED**
- Scope: P (G7), EXT (device + platform review).
- Owner-blocked: Owner approval, supported Android device, platform review (P tier).
- Evidence:
  - No Android project (find for *.kt / AndroidManifest.xml returned nothing).
- Gaps:
  - Native app, Firebase AI Logic Nano on supported device, crop/redaction/deletion, secure storage, engine parity vectors, native permission tests, platform review.
- Next slice: Before any Android code: export the engine oracle/property fixtures (packages/engine/test/fixtures.ts, oracle A-D) as a versioned JSON parity vector file via a small script so a future Kotlin port or bridge can be checked against the reference engine; record the port-vs-bridge choice as an ADR.
