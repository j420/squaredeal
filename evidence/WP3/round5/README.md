# WP3 round 5 proof (integrator blocking review of 4f60d51: B1, B2, B3)

Synthetic, fictional data only. No model inference was run (rules + pure engine only).

Gate run at 6c8c553 in this container on 27 Nov 2026 (an earlier identical-result run at e32aa3a):
- `pnpm typecheck`, `lint`, `check:boundaries`, `check:secrets`, `build`: all exit 0 (`static-checks.txt`).
- `vitest run --project unit --project unit-browser-sdk --project studio --project property --maxWorkers=2`:
  161 files, 2316 passed, 3 expected fail (F28 known-gap `it.fails` guards), 2 skipped, 0 failed (`vitest-summary.txt`).
- `playwright test --workers=2 --trace off` (full suite): 626 passed, 0 failed, 0 flaky. The only ✘ in the whole
  log are main's two F28 KNOWN GAP `test.fail` tests (`playwright-summary.txt`); the "original page" one is back
  because the B3 change was reverted (main has the same two).
- `pnpm test:security`: 21 passed, exit 0 (`security-summary.txt`).
- Differential property (`packages/extract/test/wp3-round5.prop.ts`, 2000 runs, seed 20261127) against a
  test-only verbatim copy of main's extractor at 55123db: candidate never more definite than main; candidate
  was definite in 298 of the 2000 cases, each with main's state and total (`differential-property.txt`).

Decisions
- B1: an evidenced "no minimum term" / "no cancellation fee" holds only when no other visible in-scope text
  carries an exit or commitment signal (see docs/known-limitations.md). Otherwise unknown (ABSENCE_NOT_CONFIRMED).
- B2 and B3: reverted to main's behaviour (option ii). No new regex allowlist.

Mutation / revert checks (re-run on the final code, `wp3-round5.test.ts` = 48 tests, property file = 3 tests):
- M0, 4f60d51's compile.ts + evidence-index.ts restored: 42 of 48 fail; the differential property fails
  (counterexample "Ending your membership costs $15.").
- M1, residual check on read sentences disabled: 4 fail (the "rider inside a read sentence" cases).
- M2, broad check on unread sentences disabled: 32 fail; the property fails.
- M3, absence check bypassed: 36 fail; the property fails.
- F03: the four new negatives fail on 4f60d51's promises.ts.

Outcome changes versus main (main's full Playwright suite run at 55123db in a separate worktree: 624 passed, 2
skipped, only its two F28 test.fail ✘; observation lines compared field by field):
- All 17 store scenario outcomes (crash pill, due now, minimum, exit plan, latest request) are identical.
- F28 free edit of the renewal clause to $5.00 (original page, and with effective-time): projection
  $119.88 → unknown, exit plan "Matches" → "Depends". Principled: the page now carries an amount the rules
  do not read, so the evidenced absences are not confirmed (B1). The $5.00 is still not modelled (gap).
- F10 member-monthly-a store test runs (main skipped it): fail-closed "Depends", never $130/$180/$240.
- Wording only (rounds 1–4): F13 cap note; trial G plan row label; F35 "No total or minimum is shown";
  "(your time: …)" removed from instants; "none found." punctuation; F03 "Cancel whenever you like" tested.
