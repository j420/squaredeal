# WP3 proof: engine and extraction correctness

Synthetic, fictional data only. No model inference was run: there is no fake adapter and no real Nano or cloud call. Every result below comes from deterministic rules and the pure engine.

Base commit: 0ea3c27. Branch: `claude/sharp-mendel-4xqboq-wp3`. Commits are listed in `commits.txt`. The final gate was run at 4319efd.

## Commands, run in this container on 27 Nov 2026
- `pnpm typecheck`, `pnpm lint`, `pnpm check:boundaries`, `pnpm check:secrets` and `pnpm build`: all exit 0 (`static-checks.txt`).
- `vitest run --project unit --project unit-browser-sdk --project studio --project property --maxWorkers=2`: 1764 passed, 2 failed (`vitest-summary.txt`).
- `playwright test --workers=2`, the full suite: 410 passed, 4 failed, 0 flaky (`playwright-summary.txt`).

## Known failures: tests outside WP3's files that assert the old behaviour
The WP3 plan required these behaviour changes. WP3 may not edit these test files.
1. `apps/extension/test/controller-promise.test.ts`: "a paraphrase gives []" and "F19 out-of-order". The `PARAPHRASE` fixture uses "Cancel whenever you like.", which is now a reviewed F03 variant. Suggested fix: use "You are free to stop your membership at any point." as the paraphrase.
2. `tests/e2e/promise-store.spec.ts:125`: "paraphrased terms ("Cancel whenever you like") are not tested". Same cause.
3. `tests/e2e/store-pipeline.spec.ts:441`: three F13 cases assert `optionsComplete === false`. On the fictional meal-kit store the new completeness signal is now true, and at $30 the panel shows "Switch to One-time box and don't cancel." (see the `[observation]` lines). The assertion should follow the engine's value.

## Oracle results (unit, in packages/*/test/wp3-*)
- F04 budget breakpoint: $26.99 one-time gives a 2699 threshold (VIOL below, SAT at and above). The intro plan gives 6997. Quantity `le 3`/`ge 4` give thresholds; `eq` is non-monotone, so no breakpoint is reported. A currency mismatch gives no breakpoint.
- F10 (round 4, integrator decision): the definite extracted min-term/exit-fee path is DISABLED. A term or fee read from page text is recorded as unknown with the reason "stated on the page but not checked", so every in-term cancellation total is null ("Depends") on the trial page, the synthetic no-trial page and WP4's member-monthly-a (real capture). $130 / $180 / $240 remain proven only by the engine oracle on hand-built facts. The Reversibility Map shows unknown fee/term cells.
- F13: an unknown discount dependency gives UNRESOLVED and no recommendation. A complete synthetic meal kit gives "switch to $26.99" at $30 and nothing at $25.
- F28: a $119.88 price line next to a $5.00 terms clause gives `conflict`.
