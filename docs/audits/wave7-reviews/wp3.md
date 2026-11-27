# Integrator review of wp3

## Conflicts on merge to main
Two conflicts, both resolved in the local merge commit 549d35d.

1. **Text conflict in `packages/ui/src/view-model.ts`, `beforeYouPayView` cost line (around line 1434).**
   - Main (ADR-0010) added a `costHidden` branch: "Unknown — can’t rely on some charges: text that may be hidden is on this page. Known minimum: X." It also double-deduped the unknowns: `uniq(uniq([...]).sort().map(fieldLabel))`.
   - WP3 (F31) guarded against a null `minimumCommitted`: when there is no minimum it says "… No total or minimum is shown." instead of naming one.
   - I kept both. The hidden branch comes first, and each branch now checks `t.minimumCommitted`:
     - hidden with a minimum: "Unknown — can’t rely on some charges: text that may be hidden is on this page. Known minimum: X."
     - hidden without a minimum: "Unknown — can’t rely on some charges: text that may be hidden is on this page. No total or minimum is shown."
     - not hidden: WP3's two strings unchanged.
   - Unknowns use main's double dedupe.

2. **Semantic conflict in `packages/extract/src/compile.ts:784`. Git merged it cleanly, but tsc failed with TS2448/TS2454.**
   - WP3's optionsComplete expression reads `unsupportedList`. Main's ADR-0010 v3 change moved the `unsupportedList` declaration below the offer draft, after the `hiddenOnPage` handling, so the variable is used before it is declared.
   - I changed that line to read the Set directly: `!unsupported.has('selected_option_not_observed')`. This means the same thing, because that tag is added well before this point, and it leaves main's ordering (hidden-text tag added, then the list sorted) untouched.

All other overlapping files merged automatically: `compile.ts` (the rest), `extract/src/index.ts`, `promises.ts`, `CrashTestCard.tsx`.

## Suite
I made the worktree /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp3 detached from main 2c2c55a9fe63ea4b975e84aa3684025e05a69b8e, merged origin/claude/sharp-mendel-4xqboq-wp3 (1e496d8) into it and committed locally as 549d35d. Nothing was pushed and the WP branch was not touched. Logs are in /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp3-logs/.

Results:
- `pnpm install --frozen-lockfile --offline`: exit 0.
- `pnpm build`: exit 0.
- tsc: exit 2 on the first run (the TS2448/TS2454 merge error described under conflicts). Exit 0 after the fix.
- eslint: 0. depcruise: 0. check:secrets: 0.
- vitest, all projects, `--maxWorkers=2`: 13 failed, 1990 passed, 1 skipped (2004).
- Engine property tests re-run on their own (`vitest --project property packages/engine`): 3 files, 20/20 passed.
- Playwright, full, `--workers=2`: 9 failed, 515 passed.
- verify:release: exit 1. The control, web and test checks were OK. The release build is BLOCKED because the owner has not provided the Firebase web config. That is a setup blocker, not a code failure.

**Class (a): old expectations. Each update below was applied locally in the worktree (uncommitted) and the affected tests re-run.** The diff is in rv-wp3-logs/expectation-updates.diff.
1. `apps/extension/test/controller-promise.test.ts:43`, PARAPHRASE, 2 tests (line 91 and the F19 out-of-order test at line 139). WP3 made 'Cancel whenever you like.' a reviewed promise variant. Change PARAPHRASE to wording not on the list, e.g. `page('Leave whenever it suits you.')`. Both tests then pass.
2. `tests/e2e/promise-store.spec.ts:125`. The store's 'paraphrase' mutation (`apps/web/store/src/scenarios.ts:345`) is now a promise that gets tested. Either assert `toContainText('“Cancel whenever you like.”')` and `.sd-promise-case` `not.toHaveCount(0)` (verified passing), or change the store mutation to wording that is not on the list.
3. `apps/extension/test/exit-plan.test.tsx:74` and `:99`; the optionsComplete=true repro also fails without this. Replace '(too many combinations): Free trial and Paid trial 2.' with '(Free trial and Paid trial 2): checking every cancellation time for every option would go over our limit of 64 plans.' All 3 then pass.
4. `tests/e2e/store-pipeline.spec.ts:496`. Expect 'We didn’t compare the other option on this page (Monthly): checking every cancellation time for both options would go over our limit of 64 plans.' (singular "option", "both options"). Verified passing.
5. `tests/e2e/store-pipeline.spec.ts:449`, 3 cases. On the fictional store mealkit-intro-a, `optionsComplete` is now true. Flipping that one line is not enough, because the rest of the test assumes the option list is incomplete:
   - drop `changesOption(ps)===false` and `not.toMatch(/^Switch to /)`;
   - the "options we didn’t see" note must now be absent;
   - the per-candidate row should expect 'Works in every modeled case', not 'Not suggested…'.
   At $30 the engine now recommends "Switch to One-time box". With these edits all 3 pass.
6. `packages/ui/test/hidden-next-to-cited.test.tsx:74`. This is main's test, and it pinned the old "Known minimum: <null>" wording that WP3's F31 removes. Expect exactly 'Unknown — can’t rely on some charges: text that may be hidden is on this page. No total or minimum is shown.' It then passes.
7. `tests/e2e/preview-flow.spec.ts`, F28:
   - Line 292, 'KNOWN GAP F28 (original page)': "expected to fail, but passed". Changed to a plain `test()`, it passes.
   - Line 297, 'KNOWN GAP F28 ("Remove the price")': as a plain `test()` it really fails, because the total stays unknown (shipping, fees and follow-on charges are unknown). It must stay `test.fail`. The panel does now show 'A renewal charge of $5.00 falls on 3 Dec 2026, 12:00 UTC', so the test could be rewritten to check that text instead.
   - Line 276, the "today" test for the original page: after the edit, expect 'If you don’t cancel, up to 1 Dec 2027, 00:00 UTC=unknown' (before the edit it is still $119.88).
   - Line 284, the "today" test for "Remove the price": expect the crash text to contain 'A renewal charge of $5.00 falls on 3 Dec 2026, 12:00 UTC' and the pill to be 'Conflicts'.
   All of these were verified.

**Load flakes (not caused by WP3):**
- `controller-pack.test.ts` 'pack candidates never change the baseline' hit its 5 s timeout in the full run and passes on its own.
- `panel-scan.test.tsx` failed 6 tests in the full run. The first test's `vi.waitFor` timed out (about 1.1–2 s) and the other 5 cascaded with "no Check this page button". Repeated runs: merged tree 2 of 3 runs passed, main 3 of 3 passed. The first test takes about 1.15 s on both, and calling the controller directly takes 114 ms, so it is timing-sensitive rather than a WP3 change.
- e2e `evidence-attacks.spec.ts:169` (F08 hash route change) timed out once and passed on re-run.

**Class (b): real defects.** There are three, plus one non-blocking note; details are in the findings. They reproduce with rv-wp3-logs/zz-rv-wp3.test.ts and zz-rv-wp3-oc.test.ts once those are copied into packages/extract/test/.

## Verified findings

### [blocking] F10 exit fee is read as a definite 'X% of remaining charges' even when the same sentence adds more to it ('whichever is greater', 'plus a $25 fee', 'with a minimum fee', 'plus applicable taxes'). The result is a wrong total shown as SUPPORTED
File: packages/extract/src/compile.ts

Repro: I reproduced it on a fresh detached worktree, /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp3-fee. It starts from main 8a9e0e7 with origin/claude/sharp-mendel-4xqboq-wp3 (1e496d8) merged in as local commit 033c9cb. Nothing was pushed and the WP branch was not changed. `pnpm install --frozen-lockfile --offline` and `pnpm build` both exited 0. I did not run the full suite for this check (NOT RUN). Only the probe below was run.

Merge conflict and how I resolved it: there was one conflict, in packages/ui/src/view-model.ts, in the cost line of beforeYouPayView.
- Main (HEAD) added a costHidden branch with the ADR-0010 v3 "text that may be hidden" wording. It also changed the unknowns line to `uniq(uniq([...]).sort().map(fieldLabel))`.
- WP3 added the F31 rule: if there is no computed minimum, show "No total or minimum is shown." instead of "Known mi

Fix: In termFacts (compile.ts around lines 325-341), apply this to both FEE_RE and FEE_EARLY_RE:
1. Take the text of the same clause or sentence that follows the matched fee span.
2. Remove the accepted trigger (MIN_TERM_TRIGGER_RE, or "in the minimum term"), whitespace and final punctuation.
3. If anything is left, set untiedFee = true. That makes exitFee unknown, the total unknown and the state UNRESOLVED.

For example, reject any remainder that contains a currency amount (/[$€£]\s?\d|\d+(?:\.\d+)?\s?(?:usd|eur|gbp)/), or the words or, plus, and, whichever, greater, lesser, minimum fee, maximum, cap, tax/taxes/vat, admin/administration/processing fee, "per", or a second percentage. Allow-listin

### [blocking] The optionsComplete signal ignores option text that has no radio button, so 'No plan works' is stated definitively while a visible, cheaper option is on the page
File: packages/extract/src/compile.ts

Repro: Worktree: /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp3-oc, detached from main 8a9e0e7, with origin/claude/sharp-mendel-4xqboq-wp3 merged in. I fixed two merge problems:
(1) Textual conflict in packages/ui/src/view-model.ts (beforeYouPayView cost/unknowns). I kept main's costHidden ADR-0010 v3 wording and added WP3's F31 rule, so "No total or minimum is shown" appears when minimumCommitted is null, in both the hidden and the not-hidden branches. I kept main's double-uniq unknowns line.
(2) A semantic conflict that git merged cleanly but that breaks at runtime, in packages/extract/src/compile.ts. WP3's `optionsComplete: ... && !unsupportedList.includes('selected_option_not_observed')` now sits inside main's `draft` object, and main declares `const unsupportedList` only after the draft is built. The result is "ReferenceError: Cannot access 'unsu

Fix: In optionsCompleteSignal (packages/extract/src/compile.ts:257), fail closed when the page has any visible snippet outside the scope of every compiled option and its radio label that contains a money amount (the same price regex the rules extractor uses), or has the role control_label or price. In either case push 'uncovered_price_text' or 'uncovered_option_label'. Narrow exceptions are allowed only for snippets that are already cited by a compiled option, an add-on or the offer scope. Add regression tests for the 'Also available …$19.99' notice and the card-style plan with no radio: both must give optionsComplete=false, and planExits must return UNRESOLVED with an options_incomplete gap at $

### [blocking] F10 minimum term becomes definite from audience-scoped or alternative text ('New customers have…', 'Students have…', '24-month … or a 12-month …')
File: packages/extract/src/compile.ts

Repro: Worktree /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp3-f10: detached at main 8a9e0e7, then origin/claude/sharp-mendel-4xqboq-wp3 (1e496d8) merged in. There was one conflict, in packages/ui/src/view-model.ts, in the beforeYouPayView cost string. I kept both sides. Main's hidden-text wording ("can't rely on some charges: text that may be hidden…") stays. WP3's F31 guard stays too: when t.minimumCommitted is null it shows "No total or minimum is shown" instead of "Known minimum". I applied that guard to both the hidden branch and the normal branch. I kept main's uniq(uniq(...).sort().map(fieldLabel)) for unknowns. pnpm install --frozen-lockfile --offline exited 0 and pnpm build exited 0. I did not run the full suite; this check is limited to the claim.

Probe file: /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpa

Fix: In termFacts, use a global regex (matchAll) for each TERM_RES pattern and push every match. Two different values in one sentence then go through the existing conflictF path, and a sentence with 'or' between two term values gives a conflict or unknown. Treat a sentence-initial audience or condition subject as scoped and send it to unknown. Examples: '(new|existing|returning) customers|students|members|subscribers have', and 'with this (promotion|offer|deal)'. Better still, extend SCOPE_RE in text.ts so every user of qualifierReason gets the same check. Add 'reserve(s)? the right', 'subject to change', 'can', 'currently' and 'at any time' to the compile.ts HEDGE_RE, so these fees become untied

### [non-blocking] optionsComplete stays true while the page holds possibly-hidden text (ADR-0010 v3), including a hidden option-like label
File: packages/extract/src/compile.ts

Repro: I reproduced the claim. On a page with possibly-hidden text, `optionsComplete` stays true, so the replay drops its "may offer more options" note. The engine still returns no definite result.

Setup: a fresh detached worktree at /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp3-ocv from main 8a9e0e7. I ran `git merge --no-ff origin/claude/sharp-mendel-4xqboq-wp3` (WP tip 1e496d8). The merge commit is 11c7f8f, local only, not pushed.

Conflict resolutions:
1. packages/ui/src/view-model.ts, the cost line (the only textual conflict). I kept both sides:
   - main's `costHidden` "can't rely on some charges: text that may be hidden is on this page" branch;
   - WP3's F31 rule: never "Known minimum: unknown". With no `minimumCommitted`, the line says "No total or minimum is shown" in both the hidden and the not-hidden variant;
   - main's `uniq(uniq(...))

Fix: In packages/extract/src/compile.ts `compileOffer`, compute `const hiddenOnPage = hiddenTextCount(capture) > 0;` before building `draft`. Then set `optionsComplete: optionsCompleteSignal(...).length === 0 && !unsupported.has('selected_option_not_observed') && !hiddenOnPage`. This also fixes the merge's TDZ error. A copy of the fixed file is at /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp3-ocv.compile.fixed.ts.

With the fix, the probe gives complete=false, an `options_incomplete` gap, replay.complete=false, and a baseline with no hidden text that is still complete=true. The extract, ui and engine vitest results do not change (only the class (a) fai
