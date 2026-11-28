# WP3 round 7 proof (B1: closed rule (a) / (b') / (c), residual logic deleted)

Synthetic, fictional data only. No model inference (rules + pure engine). Merged
origin/claude/sharp-mendel-4xqboq at 2681d27 first (merge 1f25c60).

Gate at 92168da, 27–28 Nov 2026, in this container:
- `pnpm typecheck`, `lint`, `check:boundaries`, `check:secrets`, `build`: exit 0 (`static-checks.txt`).
- `npx vitest run --maxWorkers=2` (plain scope: every project in vitest.config.ts, incl. property, studio,
  hybrid, unit-browser-sdk): 198 files, 2752 passed, 3 expected fail (F28 known-gap it.fails), 2 skipped,
  0 failed (`vitest-summary.txt`).
- `npx playwright test --workers=2 --trace off` (full suite): 653 passed, 0 failed, 0 flaky; the only ✘
  in the whole log are main's two F28 KNOWN GAP test.fail tests (`playwright-summary.txt`).
- `pnpm test:security`: 21/21, exit 0 (`security-summary.txt`).
- Properties (in the vitest run): round-5 differential vs main's extractor at 55123db — 2000 runs, never
  more definite than main, candidate definite in 107 (benign insertions added so it is not vacuous);
  round-7 closed-rule invariant — 2000 runs over 4 bases that keep both absences (trial twin, store trial,
  real trial-annual-a, real stream-monthly-b): exact benign entries always keep, unseen sentences and
  in-sentence splices never keep (for the plans they concern); kept per base 74 / 80 / 74 / 65.

The rule (packages/extract/src/compile.ts absenceConfirmed + isRestatement; allowlist
packages/extract/src/absence-allowlist.ts): every visible in-scope sentence AND every add-on sentence must be
(a) the absence sentence itself, exactly; (b') a whole sentence matching a closed template whose every slot
equals an accepted value (no amount template in a snippet under a Cancellation / fees heading); or (c) an
exact reviewed allowlist entry. Being cited by a rule does not count. Otherwise ABSENCE_NOT_CONFIRMED.

Tests on df128a6 (`round7-tests-on-df128a6.txt`, with df128a6's compile.ts, clarify.ts and allowlist):
14 of 18 wp3-round7 tests fail, including all 9 reviewer repros, both heading cases and the tie-break case;
the 4 that pass there are the 2 controls and the 2 binding tests. Binding tests fail when the binding is
removed (mutations: price-list item check → true; renewal date checks dropped): 1 failure each.

Outcome changes versus main 2681d27 (main's full Playwright suite in a separate worktree: 651 passed,
2 skipped, only its two F28 test.fail ✘; [observation] outcome fields compared per key):
- All store-pipeline scenarios (crash, due now, minimum, exit plan, latest request): identical.
- F28 $5.00 free edit (original page; effective-time + free edit): projection $119.88 → unknown; exit plan
  Matches → Depends. Principled (the edited clause is unread → absences not confirmed); $5.00 still not
  modelled (known gap).
- F10 member-monthly-a store test runs (main skips it): fail-closed Depends.
- Wording only otherwise.
Test-expectation changes on non-store wording (principled under the closed rule): hunt-controller F08
("Try 7 days free, then $119.88 per year." is not store wording → state may stay UNRESOLVED; asserts the
effective-time gap is removed instead), promise-unknown (names the unconfirmed fee), wp3-review-f10 control.
