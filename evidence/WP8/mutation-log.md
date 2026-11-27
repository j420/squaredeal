# WP8 mutation checks (27 Nov 2026)

Each mutation: the named implementation line was reverted/altered in the working tree, the named tests were run (`npx vitest run --project …` or Playwright for the e2e item), the result recorded, and the file restored from a backup (`git diff --stat` checked after each restore).

## F01/F04 engine witness order (packages/engine/src/aggregate.ts witnessesFor sort)
- M1 drop deltaSec key → witness.test.ts 'a smaller processing delay wins…' FAIL + engine.prop W1 FAIL
- M2 reverse worldId tiebreak → witness.test.ts 'equal (edits, deltaSec)…' FAIL + W1 FAIL
- M3 deltaSec before edits → all pass: EQUIVALENT MUTANT (within one plan edits and deltaSec are both monotone in the assumed delay; witnesses are per plan)
## F02 engine validate (packages/engine/src/validate.ts)
- isInstant without InstantSchema (regex only) → futurelab-input 'impossible calendar date' + 'impossible clock time' FAIL
- delete 'cancelRequestAt: before purchase' check → futurelab-input 'one second before purchase' FAIL
## F01 witness rows (packages/ui/src/view-model.ts witnessRowsView/compareWitnessRows)
- no ranking sort → witness-rows 'ranks definite conflicts…' + 'stable under any permutation' FAIL
- alternatives field contributes all readings' refs → 2 tests FAIL ('cites only its own reading', jsdom row quotes)
- capped note dropped → 'capped enumeration…' FAIL
- unknown charge ranked last → 'unknown charge is never ranked as 0' FAIL
- definite-first key dropped → same test FAIL
## F15 expectation refs (engine index.ts/cashflow.ts) + rows (view-model.ts)
- engine refs dropped (return []) → 9 tests FAIL across expectation-refs.test.ts + expectation-rows.test.tsx
- no step/field filtering → 3 FAIL (unrelated quotes leak: '$0.00 due today', price quotes on quantity row)
- quantity trace step removed → 2 FAIL
- coverage-only uncertain row cites all worlds → 1 FAIL
- basis always 'page' → 3 FAIL (user-report wording, mixed, jsdom)
- unresolvable ref treated as page → 1 FAIL
- row quotes dropped → 5 FAIL
## F03 legal-truth scope note (PromiseTests.tsx / promise-view.ts)
- scope note removed from the card → promise-legal.test.tsx 3 FAIL (hold/fail/unknown)
- note reworded to legal-verdict copy ("legally binding on the merchant") → 3 FAIL
## F30 keyboard e2e
- ui.css :focus-visible rule removed (rebuilt) → plain-view-keyboard.spec.ts FAIL (outline width 1 < 2)
## F35 side-panel unit test
- TabPicker shown in side_panel mode → panel-app F35 FAIL
- BeforeYouPay removed from DecisionFlow → panel-app F35 FAIL
## F45 compare basis (packages/engine/src/compare.ts)
- region disagreement branch disabled → compare-basis 'US vs GB' FAIL (after adding detail assertion; first run it survived — codes-only check — fixed by asserting the detail)
- region mismatch vs basis ignored → 3 FAIL (incl. order-independence property)
- entitlement check removed → 5 FAIL (engine 3, studio default view, extension jsdom)
- entitlement key = merchant only → 'different option label' FAIL
- planBasis assumption check removed → 'total first: no plan meeting the intent…' FAIL
- searchComplete assumption check removed → 'changes compared: a plan search cut short…' FAIL
## F13 minimal-change ranking (view-model exitPlanView / minimalChangeOrder)
- sort removed → permutation test FAIL (the meal-kit order test alone survived: engine order already by edits there)
- robust tie-break dropped → initially SURVIVED; added synthetic comparator test → FAIL
- unknown worst total ranked first → FAIL
- final plan-id tie dropped → initially SURVIVED; added exact-tie test → FAIL
## F13/F32 selection check (apps/extension/src/panel/controller.ts selectionCheck)
- same-revision confirms → FAIL
- pending suggestion dropped → FAIL (after making the rev2 plan recommend nothing; first version would have survived)
- unobserved selection treated as observed → FAIL
- any observed option confirms → 2 FAIL

## Review round 1 fixes (27 Nov, after 1e1cd0d)
- B3 (F15) structured trace field: reverting expectationRefs to parse `detail.slice(0, indexOf(':'))` → expectation-refs 'quantity alternatives' + 'quantity conflict' FAIL. The recurring and exit-fee alternative tests pass either way, because those quotes also reach the row through cash-flow refs. They are kept as regression guards only.
- B2 (F13/F32) controller keeps the last READY result: reverting to `ready || stale` → selection-check 'PanelController: ready → stale (plan:null) → check → confirmed' FAIL ('changed' instead of 'confirmed').
- B1 (F45) entitlement key: old key (`planId ?? null`) → compare-basis 'review B1' FAIL (both offers ranked, as in the reviewer's probe).
- F01 witnessCharge: max_total unknown→$0 → FAIL (real engine decision); recurrence uncertain ignored → FAIL; exit fee unknown→none → FAIL. The engine cannot produce the last two combinations (it reports UNK there), so those two tests start from a real decision with one labelled world edit.
- F45 re-run one file at a time on a quiet machine (compare-basis, compare, compare-panel, studio compare). Every mutation fails at least one test:
  == region disagreement branch disabled
    packages/engine/test/compare-basis.test.ts:  Failed Tests 1  Tests 1 failed | 10 passed (11)
    packages/engine/test/compare.test.ts: Tests 12 passed (12)
    apps/extension/test/compare-panel.test.tsx: Tests 15 passed (15)
    studio: Tests 8 passed (8)
  == region mismatch vs basis ignored
    packages/engine/test/compare-basis.test.ts:  Failed Tests 3  Tests 3 failed | 8 passed (11)
    packages/engine/test/compare.test.ts: Tests 12 passed (12)
    apps/extension/test/compare-panel.test.tsx: Tests 15 passed (15)
    studio: Tests 8 passed (8)
  == entitlement check removed
    packages/engine/test/compare-basis.test.ts:  Failed Tests 4  Tests 4 failed | 7 passed (11)
    packages/engine/test/compare.test.ts: Tests 12 passed (12)
    apps/extension/test/compare-panel.test.tsx:  Failed Tests 1  Tests 1 failed | 14 passed (15)
    studio:  Failed Tests 1  Tests 1 failed | 7 passed (8)
  == B1: missing planIds match (old key)
    packages/engine/test/compare-basis.test.ts:  Failed Tests 1  Tests 1 failed | 10 passed (11)
    packages/engine/test/compare.test.ts: Tests 12 passed (12)
    apps/extension/test/compare-panel.test.tsx: Tests 15 passed (15)
    studio: Tests 8 passed (8)
  == planBasis assumption check removed
    packages/engine/test/compare-basis.test.ts:  Failed Tests 1  Tests 1 failed | 10 passed (11)
    packages/engine/test/compare.test.ts: Tests 12 passed (12)
    apps/extension/test/compare-panel.test.tsx: Tests 15 passed (15)
    studio: Tests 8 passed (8)
  == searchComplete assumption check removed
    packages/engine/test/compare-basis.test.ts:  Failed Tests 1  Tests 1 failed | 10 passed (11)
    packages/engine/test/compare.test.ts: Tests 12 passed (12)
    apps/extension/test/compare-panel.test.tsx: Tests 15 passed (15)
    studio: Tests 8 passed (8)
  == region assumption unconditional
    packages/engine/test/compare-basis.test.ts:  Failed Tests 1  Tests 1 failed | 10 passed (11)
    packages/engine/test/compare.test.ts: Tests 12 passed (12)
    apps/extension/test/compare-panel.test.tsx: Tests 15 passed (15)
    studio: Tests 8 passed (8)
