# Lane E — ui: report

Branch `claude/lane-ui` (base `901a1f0`). Paths touched: `packages/ui/**` and this report only.
No dependency, lockfile, domain, engine or config changes.

## What was built

`packages/ui` — presentational only. No AI, network, storage or firebase. ESLint network/HTML-sink bans
and depcruise `ui-no-ai-no-io` both apply to `.tsx` (checked with a deliberate `innerHTML` violation,
which ESLint rejected).

| File | Purpose |
|---|---|
| `src/copy.ts` | Result copy map. Each state has a word, icon and distinct shape. Plain field labels, reading phrases, constraint labels, the three renewal-policy explanations, source-kind names and the disclaimer. |
| `src/format.ts` | Money through domain `formatMoney`; `null` becomes **"unknown"**. UTC via domain `formatInstantUTC`, with seconds shown when non-zero. Local time through `Intl`, labelled "your time". Formats for durations, periods and short fingerprints. |
| `src/view-model.ts` | Pure mapping from the engine output to display models: `decisionView`, `trueTotalView`, `exitPlanView`, `clarificationView`, `plainLanguageView`, `beforeYouPayView`, `quotesForFields`, `conflictSentence`. |
| `src/provenance.ts` | `localLaneView`, `packLaneView` and `privacyMeterView` (F40/F23/F39). |
| `src/components/*.tsx` | `CrashTestCard`, `TrueTotal`, `FutureLab`, `ExitPlan`, `Clarification`, `EvidenceQuote`/`QuoteList`, `ProvenanceStrip`, `PrivacyMeter`, `IntentForm`, `BeforeYouPay`, `PlainLanguageView`, `DecisionFlow`, plus primitives (`StatePill`, `TimeText`, `FormatContext`). |
| `src/ui.css` | Plain CSS with tokens scoped to `.sd-root`. Light by default; dark via `prefers-color-scheme` or `[data-theme="dark"]`. Supports forced-colors and reduced-motion. Works at 320–480 px. No inline styles. |
| `test/cases.ts` | Builds real engine decisions (`evaluate`, `planExits`, `trueTotal`) from `packages/engine/test/fixtures.ts`, a synthetic evidence registry, and the banned-phrase checker. **No hand-made decisions.** |
| `test/view-model.test.ts`, `test/components.test.tsx`, `test/a11y-markup.test.tsx` | 82 tests (jsdom for the `.tsx` files). |
| `preview/` | Dev-only page, never shipped. It renders `DecisionFlow` from real engine outputs and re-runs the engine for FutureLab and clarification answers. It carries the extension's strict CSP as a meta tag (incl. Trusted Types `'none'`) and mirrors `boot.ts` (Zod jitless). |
| `proof/` | `build-preview.mjs`, `shoot.mjs` (Chromium screenshots, axe, CSP-violation listener) and screenshots on synthetic data. |

### How the hero headline is built
The headline is built from the engine's own outputs, never from templates keyed by fixture:
- **Groups:** `uncertainty.groups`, one per reading of an ambiguous term.
- **Condition:** each group's outcomes are split by its own `processingSec` breakpoint (threshold and side). A closed breakpoint reads "24 h or longer", open reads "longer than 24 h", unknown reads "exactly 24 h → unknown".
- **Selection:** the worst line of each reading is shown, with conflicting lines first.
- **Latest request:** comes from `planExits().planSearch.latestRobustRequestAt` plus the matching candidate's `worstTotal`.

Real output for ambiguous trial B:

> If cancelling only counts once the merchant has processed it and processing takes 24 h or longer: modeled total $119.88, including a renewal charge.
> If cancelling counts when you request it: modeled total $0.00.
> Latest request that works in every modeled case: 30 Nov 2026, 11:59:59 UTC (your time …). Request cancellation before 30 Nov 2026, 12:00 UTC and the modeled total is at most $0.00 in every modeled case.

## Commands and real output tails (26 Nov, this container)

```
$ pnpm install --frozen-lockfile                          → Done in 635ms using pnpm v10.28.0
$ npx tsc -p tsconfig.json --noEmit                        → rc=0
$ npx tsc -p packages/ui/tsconfig.json --noEmit            → rc=0   (root tsconfig does not include .tsx — see requests)
$ npx eslint .                                             → rc=0
$ npx depcruise packages apps --config .dependency-cruiser.cjs
  ✔ no dependency violations found (84 modules, 252 dependencies cruised)
$ pnpm test:unit
  Test Files  11 passed (11)
       Tests  166 passed (166)
$ npx vitest run --project unit packages/ui/test
  Test Files  3 passed (3)
       Tests  82 passed (82)
```

**Mutation checks (run, then reverted):**
- Changing the SUPPORTED headline to "Looks safe…" fails 3 tests.
- Making `fmtMoney(null)` return `$0.00` fails 2 tests.

**Real-browser check (Chromium via Playwright, preview build, `timezoneId: Asia/Kolkata`):**
- Command: `node packages/ui/proof/build-preview.mjs <out>`, serve `<out>` on 127.0.0.1:8765, then `node packages/ui/proof/shoot.mjs <out>`.
- Matrix: ambiguous 320 light, ambiguous 480 dark, mealkit 400 light, missing 360 dark, exit 480 light.
- Every case: horizontalOverflowPx 0, axe violations **[] (all impact levels)**, console/CSP errors [].
- Interaction:
  - Answering "Cancelling counts when you request it" changes the result from "Depends" to "Matches" (engine re-run).
  - Setting FutureLab to 2026-12-03T12:00:01Z (on the honest variant) shows "Conflicts … $119.88".
- The first run found and I fixed:
  - axe *serious* `label-content-name-mismatch` on the ±1 h buttons. The jsdom audit now checks label-in-name, with a negative control.
  - a moderate `landmark-unique`.
  - a Trusted Types report from Zod's `new Function` probe. This was a preview-only issue: the extension's `boot.ts` already sets `jitless`.
- Screenshots: `packages/ui/proof/card-320-light.png`, `card-480-dark.png`, `mealkit-400-light.png`, `missing-360-dark.png`, `exit-480-light.png`.

**NOT RUN:**
- axe inside the real extension side panel (lead's e2e).
- Real Nano or cloud (not in this lane's scope).
- Screen-reader manual pass.

## Feature UI criteria (UI half only — all PARTIAL overall; integration/real runtime is the lead's)

- **F01 / F04 / F05:** conditional witness headline. Strict, inclusive and unknown cutoff wording follows the engine breakpoint side. Outcomes are grouped by reading, with ranges only per reading and no summed maxima (test checks that $239.76 never appears). Missing price shows "unknown" and no numeric maximum. Non-monotone results claim no turning point.
- **F02:** slider paired with a number input, ±1 h and ±1 day buttons, and an exact UTC input. Invalid, pre-purchase and ≥ horizon times get an inline error and `onChange` is not called. A text equivalent is shown, and the result is in an aria-live region. Test: re-running the real engine across the cutoff gives $0.00 → $119.88 → $0.00.
- **F06:** the top question uses the engine template, with why it matters (gating, decisive answers, spread, cases). No probabilities. Optional answer buttons are callbacks only, and the copy calls the answer "your note".
- **F07 / F09:** robust plan, ties, and the latest request with first failing time. When no plan works, the reason is given; tests assert the text never suggests raising the budget. The copy states Square Deal never acts for the user.
- **F12 / F11 (manual):** explicit fields. Emits only after review and confirm, and only if `IntentSchema` accepts it. An edit after review cancels the confirm. Test: two profiles give VIOLATION_FOUND vs SUPPORTED on the same offer. Nothing is persisted.
- **F25:** quote shown first, with source kind and saved time. "Show on page" is offered only for the current revision of visible evidence; otherwise a "Page changed — saved excerpt" or "Hidden on the page" badge is shown. Unknown ids say so. Fingerprints are never presented as proof.
- **F30:** original quote first, then a template restatement. Quote-only when the reading is ambiguous, the page conflicts, negation disagrees, or a number isn't traceable to the quote. Nothing is overlaid on the page.
- **F31:** due now, minimum and projection to a labelled horizon, plus components and unknowns. Unknown is never 0 ("Unknown amounts are not counted as zero"). Currency mismatch is flagged.
- **F35:** three statements, the cost, unknowns and a stale banner (role=status). Evidence is one click away (details). No form element and no Pay interception.
- **F39:** run, refused and blocked/discarded counts from the content-free log, with scoped copy. Never "0 bytes".
- **F40 / F23:** label driven by the returned source. Cloud never gets the device label. unknown, or ok:true with source `unavailable`, shows "Unknown source". The pack lane shows id, version, trust and a short fingerprint.
- **Banned words / raw enums:**
  - The phrases 'safe', 'guaranteed', 'good to go', 'verified by square deal' and 'we recommend' never appear.
  - None of the six state enums appear.
  - No raw field ids and no SAT/VIOL/UNK.
  - Checked on view models and on rendered DOM text plus aria-label/title/placeholder/aria-valuetext, for all 13 real cases.

## What the lead must wire in the panel

1. **Render:** render `<DecisionFlow>` from `@sd/ui` into the panel (`react-dom/client`) and include `packages/ui/src/ui.css` in the panel build. There is no `./ui.css` export yet (see requests); a relative import works in Vite.
2. **Engine calls:** `decision = evaluate({offer, intent, now, plans:[{optionId: offer.selectedOptionId, addOnIds, purchaseAt: now, cancelRequestAt}]})`, `exitPlan = planExits({offer, intent, now})` and `total = trueTotal({offer, intent, now})`. Re-run on `onCancelAtChange`, `onIntentConfirmed` and `onAnswer`. See `packages/ui/preview/main.tsx` for the exact wiring.
3. **Answers:** `onAnswer(field, value)` must become a `user_report` Evidence plus an observed Fact through engine `fieldDescriptors(offer).find(id).replace`. Never merchant evidence.
4. **Page changes:** on `sd.revisionChanged`, pass `capture={{kind:'changed', …}}` (the crash test becomes STALE, the exit plan hides, Save is disabled) or re-run with `stale:true`. Pass `currentRevision` so quotes from older revisions show the saved-excerpt badge.
5. **Provenance:** pass `local` from the real adapter outcome (`{kind:'inference', outcome}`) or `{kind:'rules'}`, and `pack` from the importer (trust from provenance). Pass `privacyEvents` = `LocalEvent[]` (structurally compatible), optionally adding `{type:'egress_blocked', channel, at}`.
6. **Clock and format:** pass `clock` as a second-precision UTC `Instant`. Pass `format={{localZone}}` only for tests; leave it unset in the panel.
7. **Page structure:** the host page provides `<main>` and an `<h1>` (axe landmark rules).

## Contract / config change requests (not made — outside this lane)

1. **Root `tsconfig.json`:** `include` lacks `*.tsx`, so `tsc -p tsconfig.json` does not typecheck any React file. Add `packages/*/src/**/*.tsx`, `packages/*/test/**/*.tsx` and `apps/*/src/**/*.tsx`. Workaround: `packages/ui/tsconfig.json`.
2. **`packages/ui/package.json`:** add `"exports": {"./ui.css": "./src/ui.css"}`.
3. **ESLint:** the test override (`no-non-null-assertion` off) matches only `**/test/**/*.ts`. Consider `*.tsx` too (not needed by this lane).
4. **Fixtures:** in `packages/engine/test/fixtures.ts`, option `label` equals `id` ("annual", "intro"), so copy says "for annual". Real offers will carry page labels; fixture labels could be human ("Annual plan").
5. **Possible engine addition:** `latestRobustRequestAt` could carry the robust candidate's `worstTotal` (the UI currently looks it up among the candidates).

## Limits

- English only.
- USD fixed in IntentForm (per the H brief).
- Answers to clarifications are offered only for enumerable fields.
- Plain-language restatement is deliberately conservative: dates and number words ("three boxes") fall back to the quote.
- Not run on a real Chrome side panel; this lane has no extension wiring.

## Review round 1 (four-eyes UI review, 26 Nov) — fixes

Merged the lead branch at `1700dbb` (clean merge). Each item has a regression test in `packages/ui/test/review-regressions.test.tsx`, built from real engine inputs.

| # | Defect | Fix |
|---|---|---|
| 1 | Unknown outcomes were tagged "✓ No conflict" | Four tags with icon, word and border style: **Conflicts** (definite witness), **May conflict** (violation that rests on a reading or unknown), **Unknown** (an unknown verdict or a null total), **No conflict** (every requirement SAT and the total known). |
| 2 | "Request before Y" implied every earlier time works. With access ending on request and access needed until 3 Dec, the copy said "before 5 Dec", but a request on 1 Dec fails. | The window is now built from the contiguous robust run of checked candidates: "between E and L", plus "Earlier requests don't work (for example …)". "From Y it no longer works" appears only when Y = L + 1 s. Otherwise the copy names the next checked failing time and says the times in between weren't checked. |
| 3 | `searchComplete` was ignored | A limited search reads "This works at least until L; later times weren't all checked", plus a limit reason worded as our own limit. When the size limit is the only gap, the headline is "Couldn't check every case — our check was limited in size". When the wording is also ambiguous, "depends on the page" stays, because it is true. |
| 4 | A changed or unavailable page still showed stale content | DecisionFlow passes one overridden decision to every child. Conflicts, unknowns and quotes are emptied. FutureLab, Clarification and ExitPlan are hidden. TrueTotal shows a notice instead of figures. BeforeYouPay has no statements and no total; under UNAVAILABLE it has no totals at all. Save is disabled. |
| 5 | The deadline was quoted as the exit time | The deadline is described as when cancellation must take effect. When it is unclear whether cancelling counts on request, the copy says the time you must request by isn't known, and mentions processing of up to 72 h. |
| 6 | Non-definite violations were not shown as such | A separate "May conflict — depends on the cases above" list. |
| 7 | Pseudo-fields fell back to "a term on the page" | Added labels for `scope.zone`, `calendar.*`, `*.first`, `*.appliesTo`, `cap:*` ("our check was limited in size") and `unsupported:*`. Calendar gaps are not phrased as "Not stated on the page". |
| 8 | Raw engine assumption strings were shown | Mapped by prefix to fixed copy; notes we don't recognise are counted, never shown. `RAW_ID_PATTERNS` now also covers `intent.`, `offer.`, `scope.zone`, `calendar.`, "coverage gap", "half-open" and `[purchase`. |
| 9 | F15 was not rendered | "What you asked for vs what the terms say" in CrashTestCard, from engine `reconcileExpectations`. Only requirements the user set are listed (Consistent / Mismatch / Unclear), in neutral wording. |
| 10 | "Show on page" was offered too loosely | Offered only when `currentRevision` is a string equal to `ev.revision` and domain `checkRef` locates the quote exactly once. Otherwise a "Not found exactly once" badge is shown. |
| 11 | The ExitPlan reason took a union of constraints across plans | The reason no longer combines constraints from different plans. A table row says "Conflicts with" only for definite witnesses, otherwise "May conflict with". |
| a11y | Focus was lost in IntentForm | Focus moves to the review summary, then to the confirmation status; Edit returns focus to Review. `horizonEnd` and `accessUntil` are re-validated at Confirm with a fresh clock, and a past access date is rejected. |

**Checks after these fixes:**
- `pnpm install --frozen-lockfile`: ok.
- `tsc -p tsconfig.json`: rc=0.
- `eslint .`: rc=0.
- depcruise: 0 violations (147 modules).
- `pnpm test:unit`: **474/474** across 28 files. Of these, 110 are UI tests, including 27 regression tests.

**Chromium preview with every `<details>` opened** (`proof/shoot.mjs`):
- axe: 0 violations at all impact levels.
- 0 CSP violations; no horizontal overflow from 320 px to 480 px.
- Screenshots in `packages/ui/proof/` refreshed.

**Still NOT RUN:** axe inside the real extension side panel, and a screen-reader pass.
