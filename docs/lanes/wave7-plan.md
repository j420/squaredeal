# Square Deal build plan: parallel cloud sessions to the internal cutoff

> Generated 27 Nov 2026 by a read-only inventory of STATUS and FEATURES (each feature classified repo-fixable vs owner-blocked). Integration: each WP pushes only its own branch `claude/sharp-mendel-4xqboq-wpN`; the integrator reviews, merges into `claude/sharp-mendel-4xqboq`, runs the full suite in a clean worktree and updates STATUS. Where this plan says "no push", read "push only your own WP branch".

**Window:** now (27 Nov, about 04:00 UTC) to the internal cutoff (30 Nov 20:00 IST = 14:30 UTC). That is about 82 hours of wall clock.

**Proposed integration schedule:**
- Feature merges close 30 Nov 08:00 UTC.
- The full `pnpm verify:release` plus `--project security` runs on the merged tip from 08:00 to 12:00 UTC.
- 12:00 to 14:30 UTC is for STATUS and freeze only.
- No push without owner approval. Each WP commits on its own local branch, and the integrator merges into `claude/sharp-mendel-4xqboq`.

**Already in flight. These are excluded and no WP may touch their files:**
- F14/F26 fixes (763d054, fa679e2): `packages/ui/src/components/ConsentReplay.tsx`, `tests/e2e/panel-consent-replay.spec.ts`, `tests/e2e/panel-offline.spec.ts`, and the expiry logic in `packages/extract/src/pack/hints.ts` (WP1 may only add code next to it).
- F41 measured prominence (in review): its new files under `apps/extension/src/panel/` and `apps/extension/src/content/` as named in that PR.
- Docs and compliance fixes for A2–A11: `docs/known-limitations.md`, `README*`, the compliance docs, and the audit files under `docs/audits/`.
- D1 hybrid `PREFER_ON_DEVICE` route on the hosted store: `apps/web/store/src/App.tsx` and its route/adapter wiring, and `firebase.json`.

**Rules for every WP:**
1. Edit only your own feature rows in `docs/STATUS.md`. The integrator applies the rows in merge order.
2. Do not edit `docs/known-limitations.md`. Put any limitation changes in your WP summary, and the integrator applies them after A2–A11 lands.
3. Any test that uses the CI fake adapter must say `fake adapter, not real inference` in its title and in its proof file.
4. No real Nano or real cloud claims.
5. Proof goes in `evidence/<WP>/` and uses synthetic data only.
6. Schema changes to `packages/domain` go only through WP3, which owns `packages/domain/src/offer.ts`. WP1 owns any pack schema. Any other WP that needs a domain type change asks the owner of that file.
7. Each WP must run, at minimum, `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm check:boundaries` and `pnpm check:secrets`, plus its own e2e specs. Anything it did not run is recorded as NOT RUN.

**Single-owner files** (most-shared first; owner in brackets):
- `apps/extension/src/panel/App.tsx` [WP1]
- `apps/extension/src/panel/controller.ts` [WP1]
- `apps/web/preview/**` [WP1]
- `packages/ui/src/view-model.ts` [WP3]
- `scripts/verify-release.mjs` [WP2]
- `apps/web/store/**` [WP4, new files only until D1 lands]
- `apps/extension/src/panel/ReceiptPanel.tsx` [WP5]
- `packages/records/src/{ledger,portfolio,ics}.ts` [WP6]

---

## Ranking by judge value per hour

| Rank | WP | Features | Effort (h) | Judge value |
|---|---|---|---|---|
| 1 | WP1 Hybrid pack path, visible without install | F21, F23, F01, F22, F29 (preview), F02, F28 (preview part) | ~18 | high: this is the core of Firebase AI Logic hybrid inference (public cloud pack, private local plan) |
| 2 | WP2 Fail-closed privacy proof and provenance labels | F27, F21 (bundle check), F40, F39, F19, F33 (stretch) | ~18 | high: the privacy and technology story |
| 3 | WP4 Fictional store and real-Chromium proof of the judge path | F43, F28, F35, F05, F31 (e2e), F09, F12, F25, F02 (panel), F10 (store page) | ~16 | high: cheap e2e that upgrades several PARTIAL rows |
| 4 | WP5 Receipt truth: reconciliation, status, grounded drafts | F18, F17, F20, F37 | ~21 | high |
| 5 | WP3 Engine and extraction correctness | F04, F13, F31 (engine), F10 (extractor and map), F03, F30 | ~25 | medium: the depth story for Design |
| 6 | WP6 Portfolio, ledger, reminders, compare | F38, F42, F45, F46 | ~14 | medium |

---

## WP1: The hybrid pack path, visible without install (public cloud pack, private local plan)

**Features:** F21, F23, F01, F22, F29 (preview mount only), F02, F28 (preview assertion only)

**Why first:** Today the web preview passes `pack={null}` (`apps/web/preview/src/PreviewPanel.tsx:128`), and no path exists from the studio to the panel. Judges who do not install the extension never see the public-pack plus private-intent combination, which is the hybrid-inference thesis.

### Gaps to close and their acceptance criteria
1. **F21/F23: bundled synthetic pack in the web preview.** Wire the same bundled synthetic pack (`pk_sd-fixture-shop-brightline`) into `PreviewPanel.tsx`.
   - Acceptance: the preview shows the pack's trust as bundled-unreviewed/candidate, plus its version, digest, validTo and cache state. Its candidate tests run against the preview intent. No result is shown as definite or reviewed. If the preview build rule forbids test fixtures in production, the pack is labelled "synthetic demo pack" and is kept out of the extension production build. `verify-release` must still pass.
2. **F21/F23/F01: user-approved export from the studio and import into the panel.**
   - Studio: an "Export pack" control in `apps/web/studio/src/App.tsx` and `logic.ts` (`assemblePack` → a JSON download).
   - Panel: a new `apps/extension/src/panel/PackImport.tsx` with a file pick, wired through a controller method to `importPack`. The import always forces `imported-candidate` trust.
   - Acceptance: an import succeeds only after the schema, digest, version, size (≤256 KB) and validTo checks pass. Every result from an imported pack stays non-definite. A forged `reviewed` field is downgraded or rejected. The import adds no network permission and makes no fetch.
3. **F23: the same pack gives different local results for two intents.**
   - Acceptance: a panel/preview e2e in which one bundled pack produces different crash-test witnesses for two synthetic intents, honestly labelled as candidate.
4. **F01: pack-candidate witness ranked next to the baseline witness in real Chromium.**
   - Acceptance: an e2e on the fictional store, in the test build, asserts that the candidate row shows its changed condition, consequence, evidence quote and assumptions, ranked next to the baseline row.
5. **F22: persisted validator run log.**
   - A synthetic log at `evidence/WP1/c2-validator-fake-adapter.json`, labelled fake adapter.
   - A replay test that runs the log through `validateScenarioCandidates` and then `packToEngineHints`. It pins the accepted and rejected counts with their reasons, and the "added material witnesses vs baseline" count, including a zero-additions case.
   - An empty fixture slot, `packages/extract/test/fixtures/c2-real-envelope/` with a README, so a recorded real C2 envelope can be pinned after G0c without code changes.
6. **F21: harness report schema.** Add `evidence/schema/harness-report.schema.json` (inferenceSource, model id, SDK version, timestamp, synthetic-only flag) and a validator test. Real G0b and G0c runs can then be committed and cited.
7. **F23: fix the stale reference.** Correct the reference to the non-existent `packages/extract/test/pack-manifest.test.ts` in the `bundledPacks.ts` comment and in the F23 STATUS row.
8. **F29: mount `ScanFindings` in the web preview.**
   - Acceptance: trial G shows the preselected add-on finding with its quote. Trial A shows "nothing to note".
9. **F02:** in the preview, assert that "Due now" shows the real amount next to the projected/conditional total. Replace the `preview-flow.spec.ts` test "Just exercise it" with real assertions.
10. **F28 (preview part):** the judge-mutation free edit (a change to the renewal amount) must change the computed result, not only mark it stale.

### Files and directories owned
- `apps/web/preview/**`
- `apps/web/studio/src/{App.tsx,logic.ts}` and new studio export files (not `CaseFile.tsx` or `Compare.tsx`)
- `packages/extract/src/pack/**` (additive next to the F26 expiry code in `hints.ts`)
- `apps/extension/src/panel/{bundled-pack.ts,PackImport.tsx (new),App.tsx,controller.ts}`
- `apps/extension/src/panel/packs/**`
- `packages/ui/src/components/{PackTests.tsx,CrashTestCard.tsx,FutureLab.tsx,DecisionFlow.tsx,ScanFindings.tsx}`
- `tests/e2e/preview-flow.spec.ts`, `tests/e2e/pack-import.spec.ts` (new), `tests/e2e/pack-candidate-store.spec.ts` (new)
- `evidence/schema/**`, `evidence/WP1/**`

### Must not touch
- `scripts/verify-release.mjs` (WP2)
- `packages/ui/src/view-model.ts` (WP3). Request view-model changes from WP3.
- `apps/web/store/**` (WP4 and D1)
- `apps/web/studio/src/CaseFile.tsx` (WP5) and `apps/web/studio/src/Compare.tsx` (WP6)
- `ConsentReplay.tsx` and the panel-offline spec (F14/F26, in flight)
- F41 files
- `packages/ai-cloud/**`, except reading types

### Tests to add
- **Unit:** `importPack` negative cases (stale, invalid schema, wrong digest, >256 KB, forged review, wrong version); a forced `imported-candidate` trust test; validator log replay; harness-report schema validation.
- **Property:** for any pack, with any trust input, results from imported packs are never definite.
- **jsdom:** `PackImport` states (idle, invalid with reasons, accepted candidate).
- **e2e (Chromium):** pack in the preview; two intents giving different results from one pack; baseline and candidate witnesses side by side on the store; studio export then panel import round trip using a fake-adapter-built pack (labelled); UI-level negative imports.

### Risks
- `App.tsx` and `controller.ts` are hot files. WP1 must land one small commit early (in the first 2 hours) that extracts `localLane()` into `apps/extension/src/panel/lane.ts` for WP2, then announce it.
- A bundled pack in the preview must not leak the fixture's expected answers into runtime. Test-only answer keys stay under `test/`.
- The import must not become a generic file-to-network path.
- Overclaim risk: all copy must say "candidate, not reviewed" until the owner signs a pack off.

---

## WP2: Fail-closed privacy proof and provenance labels

**Features:** F27, F21 (built-bundle separation), F40, F39, F19; F33 (stretch)

### Gaps to close and their acceptance criteria
1. **F27: block the release on any leak.** `scripts/verify-release.mjs` must require a fresh, passing `--project security` Playwright report bound to the current source hash. A stale, missing or failing report must fail the release. Add a unit test for both the stale and the failing case.
   - Run `tests/security/content-egress.spec.ts` and record a real pass or fail under `evidence/WP2/`.
   - Check the `.github/workflows` YAML locally (lint only). Running it is owner-gated.
2. **F21: built-bundle separation.** `verify-release` plus a unit test scan the built extension `dist/` for ai-cloud / Firebase cloud backend strings (`inCloud`, cloud backend endpoints, the `ai-cloud` package marker).
   - Acceptance: the check fails on a planted string and passes on a clean build.
3. **F40: no local label for a cloud response, end to end.** A real-Chromium e2e in the test build injects a labelled fake SDK result with `inferenceSource: 'in_cloud'` and with `undefined`. It asserts that no device label is shown and that the panel shows an explicit "Unknown source" or "Cloud — not expected here" discard state, not a silent "Rules only".
   - Add a unit test of the `localLane()` mapping in the new `lane.ts`.
   - Coordinate the badge vocabulary with D1, but do not touch D1's files.
4. **F39:**
   - Add a per-run inference source and the approved semantic-field byte counts to `PrivacyEvent` and `privacyMeterView`. Bytes are sizes only, never content.
   - Add a "Clear log" control to `PrivacyMeter.tsx`, with honest copy ("clears this panel's log; nothing was sent").
   - Make the scope statement precise: the panel only. Alternatively, add content-free "blocked/refused" producers in the service worker and content script.
   - Acceptance: unit and jsdom tests show the fields; clearing empties the view; no field holds raw text.
5. **F19:**
   - On `pagehide` or navigation, `capture.ts` sends the existing `sd.revisionChanged` (or an invalidate message). No new permission.
   - Add a real-Chromium e2e that navigates while a check is in flight and asserts STALE.
   - Add an e2e that delays the CI fake adapter, changes the total mid-call, and asserts that the late result is rejected (labelled fake adapter).
   - Update the stale STATUS row ("Capture lane (C) merge pending").
6. **F33 (stretch):**
   - Wire `openRecordsWithFallback` in `apps/extension/src/panel/main.tsx` behind a default-off build flag. With the flag off, behaviour is the same as today.
   - Add a real-Chromium IndexedDB spec: save, reload, decrypt, rejected changed ciphertext, and no plaintext in IndexedDB.
   - Do not turn it on for users. That is owner G4.

### Files and directories owned
- `scripts/verify-release.mjs` and its tests
- `tests/security/**`
- `.github/workflows/**` (local edits only)
- `packages/ui/src/provenance.ts`
- `packages/ui/src/components/{PrivacyMeter.tsx,ProvenanceStrip.tsx}`
- `apps/extension/src/panel/lane.ts` (created by WP1's early commit; WP2 owns it afterwards)
- `apps/extension/src/content/capture.ts`, `apps/extension/src/sw.ts`
- `apps/extension/src/panel/main.tsx`
- `packages/records/src/{store.ts,envelope.ts}` (wiring and tests only)
- `tests/e2e/{capture-content.spec.ts,nav-stale.spec.ts (new),provenance-labels.spec.ts (new),records-idb.spec.ts (new)}`
- `evidence/WP2/**`

### Must not touch
- `App.tsx` and `controller.ts` (WP1). If the controller must handle a new message type, WP1 makes that change. Prefer reusing `sd.revisionChanged`.
- `packages/ai-local/src/guarded-adapter.ts`. Read only, unless the change is test-only.
- D1 store files; F41 files.
- `manifest.base.json`: adding permissions needs owner sign-off.

### Tests to add
- **Unit:** verify-release security-report gate (fresh, stale, failing, missing); dist string scan (planted and clean); `localLane` mapping; `privacyMeterView` source and bytes; clear.
- **Property:** for any `inferenceSource` other than exactly `on_device`, the output never carries a device label.
- **e2e:** navigation during a check gives STALE; a mid-call total change rejects the late result (fake adapter); cloud and undefined source labels; content-egress canaries; IndexedDB round trip (stretch).

### Risks
- A source-hash-bound report can slow CI. Keep the hash scoped to the source and the lockfile.
- A `pagehide` message can race with the next page's capture. Key it by revision id.
- Never weaken CSP or the guard to make an e2e pass.
- The fake `LanguageModel` stand-in must stay test-build-only. The bundle scan should also assert that it is absent from production.

---

## WP3: Engine and extraction correctness

**Features:** F04, F13, F31 (engine and view-model), F10 (extractor and map), F03, F30

### Gaps to close and their acceptance criteria
1. **F04: amount and quantity breakpoints.** In `packages/engine/src/breakpoints.ts`, add budget/maxTotal amount breakpoints (exact minor-unit ± 1 ticks) and integer quantity ± 1 breakpoints. They follow the same monotone-only rule and report `nonMonotone`.
   - Acceptance: fuzzing against the `evaluate` grid agrees at every reported boundary; there are no float values; a currency mismatch yields no breakpoint.
2. **F13:**
   - Add a typed option-to-discount dependency, with an `unknown` state, to `packages/domain/src/offer.ts`.
   - Option search in `packages/engine/src/plan.ts` returns UNRESOLVED and no recommendation when the dependency is unknown.
   - Add a finite completeness signal in `packages/extract/src/compile.ts`: every radio in one fieldset was read and nothing was truncated. Otherwise `optionsComplete` stays false (fail-closed). The $26.99-at-$30 switch can then appear on the fictional store.
   - Acceptance: oracle and property tests; an unknown dependency never yields "Switch to".
3. **F31:**
   - Add a direct `trueTotal()` currency-mix test: all totals are null and unknowns include `currency_mix`.
   - Replace the vague "a term on the page" label with a specific currency-mix label in `view-model.ts` and `TrueTotal.tsx`, with a UI test.
4. **F10:**
   - Add a scoped, evidenced rules extractor in `compile.ts` for a stated minimum term and a "X% of remaining charges" exit fee. An unknown trigger stays unknown.
   - In `ReversibilityMap.tsx`, merge in refund windows, a retained-access column and "irreversible cost by milestone", with no legal inference.
   - Acceptance: unit tests give $130, $180 and $240 for the $20/mo, minimum-term, 50%-of-remaining-fee fixture. WP4's e2e proves the same in the panel.
   - Update (round 4, integrator decision): the definite extracted path is DISABLED; extracted terms/fees are "stated on the page but not checked" (unknown) and the panel shows "Depends". $130/$180/$240 hold only for hand-built engine facts.
5. **F03:**
   - Add a finite, reviewed set of "cancel anytime" variants ("cancel at any time", "no commitment, cancel whenever"), with honest-negative tests.
   - Fail closed on unknown region, audience or review qualifier tokens next to the promise.
6. **F30:** the plain-language view gives add-on terms a restatement (they are currently skipped at about `view-model.ts:1260`), or visibly preserves the term. Add tests for "source-linked totals" and the "neutral phrase".

**Stretch:**
- F15: an evidence ref on the expectation-mismatch row, with Show on page.
- F11: a pure intent override merge in `packages/domain/src/intent.ts`.
- F07/F24 E primitives: intro tiers, where an unknown tier count gives a null total.

### Files and directories owned
- `packages/engine/**`
- `packages/domain/src/{offer.ts,intent.ts}`
- `packages/extract/src/**`, excluding `pack/**` (WP1) and `cancel-step.ts`
- `packages/ui/src/view-model.ts`
- `packages/ui/src/components/{ReversibilityMap.tsx,TrueTotal.tsx,PromiseTests.tsx}`
- `packages/ui/test/**` for these files

### Must not touch
- `apps/**`; `tests/e2e/**` (WP4 writes the e2e against WP3's merged code)
- `packages/extract/src/pack/**` (WP1)
- `packages/records/**`

### Tests to add
- **Unit and oracle:** amount and quantity breakpoints; discount-dependency UNRESOLVED; minimum-term and exit-fee fixtures; cancel-anytime variants and their negatives; the currency-mix label.
- **Property:** breakpoint boundary agreement with the grid; unknown never becomes zero; an unknown dependency gives no recommendation; an unknown minimum-term trigger never yields a number.

### Risks
- A domain schema change ripples into `controller.ts`, the UI and pack hints. Make it additive and optional, and land it first (by about 28 Nov 00:00 UTC).
- `view-model.ts` is large and shared. Others request changes through WP3.
- Do not widen the extraction heuristics so far that honest pages get flagged.
- The F10 store page lives in WP4, so agree on the scenario id up front, for example `trial-minterm-fee`.

---

## WP4: Fictional store and real-Chromium proof of the judge path

**Features:** F43, F28, F35, F05, F31 (e2e), F09, F12, F25, F02 (panel), F10 (store page and e2e)

### Gaps to close and their acceptance criteria
1. **F43: invoice simulation.** Add a new `apps/web/store/src/Invoice.tsx` with a fictional dated invoice, exact-minor-unit lines and no forms. Cover it in `store-scenarios.spec.ts` and `store-privacy.spec.ts`, with no answer key.
   - Confirm the e2e for the existing cancellation flow (`Account.tsx`, `account-flow.ts`: request received vs effective) and reconcile its STATUS row.
2. **F10:** add the `trial-minterm-fee` scenario ($20/mo plan, stated minimum term, 50% of remaining fee).
   - Acceptance: a real-Chromium e2e shows $130, $180 and $240 in the panel. It depends on WP3's extractor, so write the spec early and enable it after WP3 merges.
   - Update (round 4): superseded; store-reversibility.spec.ts asserts fail-closed "Depends" and no $130/$180/$240, because the definite extracted path is disabled.
3. **F28:**
   - Add outcome assertions for the change-total preset in the `store-pipeline` CASES.
   - Record the outcome change for every preset.
   - Add mutation fixtures (A, +effective-time, +access-clause, +paraphrase) to `apps/extension/test-pages/nano-harness.ts` for the owner's G0b run.
   - Do not add the hosted cloud route; that is D1.
4. **F35:**
   - Extend the `panel-flow.spec.ts` stale step. The `.sd-before` card shows its own stale notice and no statements or cost.
   - Add an e2e for the card's unavailable state.
   - Fix `BeforeYouPay.tsx` only if the notice is missing.
5. **F05:** a store e2e in which the $0 and $119.88 groups each render with their own quote, and a missing price shows unknown with no max.
6. **F31:** a trial G e2e showing the add-on reflected in the total, or a documented assertion of why "due now unknown" is correct.
7. **F09:** an e2e for the tied-plan list ("Plans that work equally well").
8. **F12:** trim the stale "Open:" gaps in the STATUS row (bookkeeping only).
9. **F25:**
   - A Chromium e2e for the quote-level "Page changed — saved excerpt" badge.
   - Fix the no-op `onShowOnPage` in `packages/ui/preview/main.tsx`: wire it to the real handler or hide the button.
10. **F02:** a panel e2e in which "Due now" shows the real amount.

### Files and directories owned
- `apps/web/store/src/**`. Until D1 lands, new files only (`Invoice.tsx`, a new `scenarios-extra.ts` merged into `scenarios.ts` after D1). Then rebase.
- `tests/e2e/{store-*.spec.ts,store-pipeline/**,panel-flow.spec.ts,panel-evidence.spec.ts,panel-show-on-page.spec.ts}`
- `apps/extension/test-pages/**`
- `packages/ui/preview/main.tsx`
- `packages/ui/src/components/{BeforeYouPay.tsx,ExitPlan.tsx}`
- `evidence/WP4/**`

### Must not touch
- D1 store files (`App.tsx` routes and adapter wiring) and `firebase.json`
- `preview-flow.spec.ts` (WP1)
- `view-model.ts` (WP3)
- Panel `App.tsx` and `controller.ts` (WP1)

### Tests to add
- **e2e:** the 10 items above, each with real Chromium and a saved run log.
- **Unit:** invoice line arithmetic in minor units.

### Risks
- D1 merge conflicts in `apps/web/store`. Mitigate with additive files and a rebase once D1 merges.
- Store copy must not imply real merchant guarantees.
- Flaky timing in the stale and unavailable e2e. Use revision events, not sleeps.

---

## WP5: Receipt truth (reconciliation, status, grounded drafts)

**Features:** F18, F17, F20, F37

### Gaps to close and their acceptance criteria
1. **F18:**
   - `status.ts:151` also feeds `CANCEL_EFFECTIVE` to `reconcile.ts`. A charge after a user-reported effective cancellation becomes a clarification candidate, not "matches terms".
   - The "consistent" side is fail-closed: a result is consistent only if the window holds in every candidate zone when no merchant zone is evidenced.
   - Save a real-Chromium run log of `panel-records.spec.ts`.
   - Optional web mount: a separate `apps/web/preview/src/RecordsDemo.tsx`, with synthetic fictional receipts, handed to WP1 to mount.
2. **F17:**
   - The e2e clicks "I saw a cancellation confirmation". The effective state advances, and a duplicate click collapses to one timeline entry.
   - `deriveStatus` exposes the next cutoff and deadline, derived from the same commitment logic as `ics.ts` and `receipt.ts`.
   - Reword the pill to reflect that the source is a user report, for example "You reported a cancellation confirmation".
   - Mount WP6's `SubscriptionsLedger` in `ReceiptPanel.tsx`.
3. **F20:**
   - Sentence-level grounding in `draft.ts`: each sentence is an exact template line or contains only verbatim fact spans.
   - Acceptance: negative tests reject "You never disclosed the renewal." and paraphrased accusations.
   - Write `docs/ADR/0008-draft-grounding.md`.
   - Wire the consistency/discrepancy/missing classification into the C3 payload builder, tested only with the CI fake adapter (labelled). Do not widen the `PublicCloudModel` C3 allowlist.
4. **F37:**
   - Replace the panel draft's read-only textarea with an approve/freeze/re-approve flow (`approveDraft`, `isApprovalCurrent`). An edit invalidates the approval.
   - Add the panel path for "Ask the merchant" on a consistent charge. A disclosed renewal must not become a false claim.
   - Add a real-Chromium e2e of the studio Case File: approve, edit, Send disabled, re-approve.

### Files and directories owned
- `packages/records/src/{status.ts,reconcile.ts,draft.ts,receipt.ts}` and their tests
- `apps/extension/src/panel/{ReceiptPanel.tsx,records-view.ts,observed-records.ts}`
- `apps/web/studio/src/CaseFile.tsx`
- `docs/ADR/0008-*`
- `tests/e2e/panel-records.spec.ts`, `tests/e2e/studio-casefile.spec.ts` (new)
- `evidence/WP5/**`

### Must not touch
- `packages/ai-cloud/src/cloud-adapter.ts` allowlist (owner decision)
- `ledger.ts`, `portfolio.ts`, `ics.ts`, `SubscriptionsLedger.tsx` (WP6)
- `store.ts` (WP2)
- Studio `App.tsx` and `logic.ts` (WP1)

### Tests to add
- **Unit:** post-cancellation charge goes to clarification; multi-zone consistent goes to unresolved; sentence-grounding negatives and positives; approval invalidated on edit; cutoff and deadline in status.
- **Property:** for any draft with a sentence that is neither a template line nor a verbatim span, `checkDraftGrounded` fails; duplicate reports are idempotent.
- **e2e:** confirmation click and duplicate collapse; panel draft approve and re-approve; studio Case File.

### Risks
- Sentence splitting on currency and abbreviations ("$9.99", "e.g."). Use a conservative splitter that fails closed.
- Drafts must never claim legal status.
- The F20 ADR number must not collide with any other ADR in flight. Check before writing.

---

## WP6: Portfolio, ledger, reminders and compare

**Features:** F38, F42, F45, F46

### Gaps to close and their acceptance criteria
1. **F38:**
   - Add panel e2e assertions: a duplicate report is not double-counted; a currency filter keeps totals separate; unknown dates and totals render as unknown.
   - Add a "refresh" step: re-checking a saved page updates the ledger row.
2. **F42:**
   - Add a pure `scheduleReminders(receipts, now)` in a new `packages/records/src/reminders.ts`, derived from `computeReminder`. A missing date gives no reminder, and a past-due date gives no reminder.
   - Add reconciliation tests: a corrected cutoff reschedules, and a stale alarm is cleared.
   - Export a configurable buffer, which WP5 wires to replace `REMINDER_BUFFER_SEC` in `ReceiptPanel.tsx`.
   - Leave `chrome.alarms` and notifications out. They need a new permission, which is owner-gated.
3. **F45:** mount `compareOffers` over user-selected saved receipts in the panel, using a new `ComparePanel.tsx` component and local data only.
   - Acceptance: jsdom and Playwright tests show that non-comparable currencies, horizons and unknown fees stay separate and that no price is invented.
4. **F46:**
   - The contingent stream is shown per receipt as a range and is never summed into a joint maximum.
   - A panel-level test shows that deleting a receipt recalculates the portfolio.

### Files and directories owned
- `packages/records/src/{ledger.ts,portfolio.ts,ics.ts,reminders.ts (new)}` and their tests
- `apps/extension/src/panel/{SubscriptionsLedger.tsx,ComparePanel.tsx (new)}`
- `packages/engine/src/compare.ts` (read only; WP3 owns the engine, so any change goes through WP3)
- `apps/web/studio/src/Compare.tsx`
- `tests/e2e/panel-ledger.spec.ts` (new)

### Must not touch
- `ReceiptPanel.tsx`, `status.ts`, `reconcile.ts` (WP5)
- `manifest.base.json`
- `panel-ledger-pack.spec.ts`. That spec is shared with the pack, so WP6 makes no edits there; new assertions go in `panel-ledger.spec.ts`.

### Tests to add
- **Unit:** the scheduler (missing date, past-due, reschedule, clear); contingent range not summed; compare kept separate.
- **Property:** reminders are idempotent across runs; portfolio totals are never summed across currencies.
- **e2e:** ledger duplicates, currency filter, unknown values, refresh; panel compare.

### Risks
- WP6 depends on WP5 to mount the ledger and wire the buffer (one-line edits in `ReceiptPanel.tsx`). Publish the component API by about 28 Nov 12:00 UTC.
- Everything here is in memory only. The copy must not imply persistence.

---

## Not scheduled (repo-fixable backlog, stretch only)

- F16 E: multi-source typed revision differential, more fields, and region scope. Also needs an independent re-audit.
- F08 E: help/FAQ page comparison and a wider read window.
- F11 E: profile revisions and reset over F33, and the N3 confirmation UX tested only with the fake adapter.
- F13 E: multi-control dependencies.
- F32 E: further control adapters, and a refusal test for CSSOM-only changes.
- F34 E: ongoing schedule drift, and checking that the synthetic clock is labelled.
- F36: the guarded N7 schema path with the fake adapter, and brand-block detection.
- F29 E: four new pattern categories.
- F07/F24 E: richer schedules and primitives.
- F15 E: a richer neutral replay.
- F47/F48/F49/F50 optional pure prechecks and parity vectors. None of these may be presented as real.

---

## Remaining owner-blocked work, by owner action

**O1. G0b: real Gemini Nano hardware run on the owner's desktop Chrome** (the container reports `availability()=unavailable`)
- N1 extraction labelled `on_device`, which feeds the crash test, verdict and pack: F01, F12, F21, F28 (mutation fixtures from WP4).
- N1 evidence assist: F08.
- N2 classifier: F29.
- N3 intent interpretation: F11.
- N5 explanation: F30.
- N6 multimodal crop: F41. This also needs an owner-approved CSP ADR for data:/blob images.
- N7 cancel-screen classification: F36.
- N4 mail parsing: F49.
- Promise mapping: F03, F16.
- Real latency of an in-flight result: F19.
- Real-device canaries for failed init, timeout and offline: F27.
- Real on_device labels and figures: F39, F40.
- Offline re-run with Nano armed: F26.
- Commit the results using WP1's harness-report schema.

**O2. G0c: Firebase project, App Check and the ADR-0005 billing decision**
- Real C1 and C2 on allowlisted public or synthetic content, labelled `in_cloud`: F01, F21, F22, F23. Pin the recorded envelope in WP1's slot.
- A real synthetic C3 review, plus a decision on widening the C3 allowlist: F20, F37.
- IN_CLOUD labels in the studio: F40.
- The real hosted cloud route: F28, F43, and D1 in flight.

**O3. Pack review sign-off** (runbook g0c §6)
- `BUNDLED_PACK_MANIFEST` is empty, so the "reviewed pack" acceptance criteria stay unmet: F01, F21, F23.
- E curated distribution and store-policy approval: F23.

**O4. Deploy approval: Firebase Hosting and the App Check site key**
- Hosted store and studio for judges through 17 Dec 03:30 IST: F43, F45.
- Live check of the `firebase.json` CSP and headers: F43.

**O5. Approval to push**
- First real run of the GitHub CI workflow: F27.
- Making the public repo available for judging.

**O6. G4: real-Chrome persistence check** (save, restart, decrypt), then sign-off to enable it
- Affects F11, F17, F33, F38, F42, F45 and F46.
- Includes approving any new storage permission.

**O7. Permission sign-off** for `alarms` and `notifications`
- F17 reminders, F42 alarms. Also the manual `.ics` import into a real calendar (F42).

**O8. Owner manual checks**
- Real side-panel mode of "Show on page" in desktop Chrome: F25.

**O9. External or legal approval**
- F44: authorize the PatternReport schema, plus Firestore/Auth, moderation and privacy review.
- F47: externally_connectable port and a security review.
- F48: TSA terms, cost and egress.
- F49: Google OAuth verification and security assessment.
- F50: native Android app, device and platform review.
- P scope of F20 and F37: compliant private cloud drafting, legal review and card dispute context.
- F13: any control-changing step on a real merchant site.
