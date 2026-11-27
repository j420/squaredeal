# WP3 proof: engine and extraction correctness

Synthetic, fictional data only. No model inference was run: there is no fake adapter and no real Nano or cloud call. Every result below comes from deterministic rules and the pure engine.

Branch: `claude/sharp-mendel-4xqboq-wp3`. Commits are listed in `commits.txt`. The latest full gate (round 4) was run at d557e3e: the round-4 commit merged with `claude/sharp-mendel-4xqboq` at 55123db. Earlier rounds' logs are kept as `review-fix-*`, `confirmation-fix-*`, `ux-delta-*` and `round3-*`.

## Round-4 gate commands, run in this container on 27 Nov 2026
- `pnpm typecheck`, `pnpm lint`, `pnpm check:boundaries`, `pnpm check:secrets` and `pnpm build`: all exit 0 (`static-checks.txt`).
- `vitest run --project unit --project unit-browser-sdk --project studio --project property --maxWorkers=2`: 159 files, 2254 passed, 2 skipped, 0 failed (`vitest-summary.txt`).
- `playwright test --workers=2 --trace off`, the full suite: 626 passed, 0 failed, 0 flaky. The only ✘ in the whole log is the expected `test.fail` "KNOWN GAP F28 (Remove the price)" (`playwright-summary.txt`).
- `pnpm test:security` (run-security): 21 passed, exit 0 (`security-summary.txt`).

## Results (unit, in packages/*/test/wp3-*)
- F04 budget breakpoint: $26.99 one-time gives a 2699 threshold (VIOL below, SAT at and above). The intro plan gives 6997. Quantity `le 3`/`ge 4` give thresholds; `eq` is non-monotone, so no breakpoint is reported. A currency mismatch gives no breakpoint.
- F10 (round 4, integrator decision): the definite extracted min-term/exit-fee path is DISABLED. A term or fee read from page text is recorded as unknown with the reason "stated on the page but not checked", so every in-term cancellation total is null ("Depends") on the trial page, the synthetic no-trial page and WP4's member-monthly-a (real capture). $130 / $180 / $240 remain proven only by the engine oracle on hand-built facts. The Reversibility Map shows unknown fee/term cells; the plain view says "Stated on the page, but not checked, so no total relies on it." An insertion property (fast-check, 2000 runs, seed 20261127) over every snippet of both F10 fixtures found no definite in-term total.
- F13: an unknown discount dependency gives UNRESOLVED and no recommendation. A capture never marks the option list complete, so complete-list switch advice is not given from page text (documented in docs/known-limitations.md).
- F28: a $119.88 price line next to a $5.00 terms clause gives `conflict`.
- F03: a small reviewed set of "cancel anytime" rewordings (e.g. "Cancel whenever you like") is tested as the same promise; other paraphrases are skipped.
