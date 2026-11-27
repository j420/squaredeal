# WP3 round 6 proof (B1 final: closed rule for evidenced absence)

Synthetic, fictional data only. No model inference (rules + pure engine). Merged
origin/claude/sharp-mendel-4xqboq at 01ec3f7 first (merge e04c755).

Gate at c3b9b8c, 27 Nov 2026, in this container:
- typecheck, lint, check:boundaries, check:secrets, build: exit 0 (`static-checks.txt`).
- vitest unit + unit-browser-sdk + studio + property, --maxWorkers=2: 179 files, 2598 passed,
  3 expected fail (F28 known-gap it.fails), 2 skipped, 0 failed (`vitest-summary.txt`).
- playwright --workers=2 --trace off, full suite: 649 passed, 0 failed, 0 flaky; the only ✘ in the
  whole log are main's two F28 KNOWN GAP test.fail tests (`playwright-summary.txt`).
- pnpm test:security: 21/21, exit 0 (`security-summary.txt`).
- Properties: round-5 differential vs main's extractor (2000 runs, never more definite than main);
  round-6 unseen-sentence invariant (2000 runs, word bag with unlisted/invented/foreign words: an
  inserted non-allowlisted sentence never leaves both absences standing).

The rule (packages/extract/src/compile.ts absenceConfirmed; allowlist packages/extract/src/absence-allowlist.ts):
every visible in-scope sentence must be (a) the absence sentence itself, (b) a sentence read for a
determinate fact with only NEUTRAL_WORDS / label words left, or a closed whole-sentence restatement
template whose every slot equals an accepted value, or (c) an exact reviewed allowlist entry.
Otherwise ABSENCE_NOT_CONFIRMED.

Tests that fail on 3f5e006 (`round6-tests-on-3f5e006.txt`): 25 of the 54 then-present wp3-round6
tests, including 18 of 20 trial-base reviewer sentences (the 2 others were already caught in round 5);
member-base cases cannot fail by construction (that base's renewal is never determinate, so it is
never SUPPORTED on main either). The unseen-sentence invariant fails on 3f5e006 (counterexample
"The the!"). In-suite mutation guards: disabling the neutral check, or a prefix match for the
allowlist, lets a rider through.

Outcome changes versus main (main's full Playwright suite at 01ec3f7 in a separate worktree: 647
passed, 2 skipped, only its two F28 test.fail ✘; [observation] outcome fields compared per key):
- All store-pipeline scenarios (crash, due now, minimum, exit plan, latest request) identical,
  including trial-annual-g after c3b9b8c (an earlier run had it at "Depends": fixed with bound
  add-on / order-total restatement templates).
- F28 $5.00 free edit, original page and effective-time + free edit: projection $119.88 → unknown;
  exit plan "Matches" → "Depends". Principled: the edited clause is unread, so the absences are not
  confirmed. The $5.00 is still not modelled (known gap).
- F10 member-monthly-a store test runs (main skips it): fail-closed "Depends".
- promise-unknown (free edit removes the processing bound): still Can't tell ×3; the case now names the
  unconfirmed early-exit fee instead of processing time (the edit is unread text). Principled.
- Wording only otherwise (rounds 1–4).
