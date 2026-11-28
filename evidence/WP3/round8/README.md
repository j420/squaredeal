# WP3 round 8 proof (B1 template slots, B2 fees context, B3 STATUS history, dangling controlId)

Synthetic, fictional data only. No model inference (rules + pure engine).

Gate at 5826837, 28 Nov 2026, in this container:
- `pnpm typecheck`, `lint`, `check:boundaries`, `check:secrets`, `build`: exit 0 (`static-checks.txt`).
- `npx vitest run --maxWorkers=2` (plain scope: every project in vitest.config.ts): 199 files, 2778 passed,
  3 expected fail (F28 known-gap it.fails), 2 skipped, 0 failed (`vitest-summary.txt`). Properties inside
  it: differential vs main's extractor, definite in 108 of 2000, never more definite than main; closed-rule
  invariant, kept per base 74 / 80 / 74 / 65.
- `npx playwright test --workers=2 --trace off` (full suite): 653 passed, 0 failed, 0 flaky; the only ✘ in
  the whole log are main's two F28 KNOWN GAP test.fail tests (`playwright-summary.txt`).
- `pnpm test:security`: 21/21, exit 0 (`security-summary.txt`).

Changes: template slots take plan labels / add-on names only from PLAN_LABELS / ADDON_NAMES
(absence-allowlist.ts); add-on templates are below the money guard; the cancellation/fees context starts
at the first visible snippet in any role whose whole text is a short section title (≤ 6 words, no digit,
no sentence end) naming cancellation, fees or charges, and is never cleared; text whose controlId matches
no radio or checkbox is checked. STATUS: every row is main's text at 2681d27 exactly; WP3 updates are
appended only (F03, F04, F10, F13, F28, F31; checked by diff).

Tests on a413157 (`round8-tests-on-a413157.txt`, a413157's compile.ts): 20 of 26 wp3-round8 tests fail,
including every reviewer repro (6 label renames, 4 add-on renames, 6 role cases, the nested heading, the
ghost controlId) and M7 / M8; the 6 that pass there are the 3 controls and M9 / M5 / M11, whose bindings
already existed. Mutations (each binding removed in turn, scratch r8mut.py): M7, M8, M9, M5, M11 → 1 test
fails each.

Outcome changes versus main 2681d27 (main's full Playwright suite in a separate worktree: 651 passed,
2 skipped, only its two F28 test.fail ✘; [observation] outcome fields compared per key):
- All store-pipeline scenarios: identical. No store page goes to Depends.
- F28 $5.00 free edit (original page; effective-time + free edit): projection $119.88 → unknown, exit plan
  Matches → Depends (principled: unread clause; $5.00 still not modelled).
- F10 member-monthly-a store test runs (main skips it): fail-closed Depends.
- Wording only otherwise.
