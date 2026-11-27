# Integrator review of wp6

## Conflicts on merge to main
There were no conflicts. git merge --no-commit --no-ff origin/claude/sharp-mendel-4xqboq-wp6 on top of main aacc27d reported "Automatic merge went well". Two files were auto-merged:
- apps/extension/build.mjs: WP6 adds 'ledger-harness' to the inputs of non-release variants. main's version of that line was unchanged.
- apps/extension/src/panel/panel.css: WP6 adds the panel-width and ledger/compare rules. main's UX-polish rules are kept.

No hand resolution was needed and both sides' changes are kept. The merge was committed locally in the detached worktree as 02f4368. It was not pushed, and the WP branch itself was not modified.

## Suite
Worktree: /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp6. It is a detached checkout of main aacc27d with origin/claude/sharp-mendel-4xqboq-wp6 (80901f6, merge-base 0ea3c27) merged in as local commit 02f4368, which was not pushed. Full log: /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp6.log.

Results:
- pnpm install --frozen-lockfile --offline: exit 0
- pnpm build: exit 0
- tsc (pnpm typecheck): exit 0
- eslint: exit 0
- depcruise (check:boundaries): exit 0
- check:secrets: exit 0
- vitest run --maxWorkers=2: 125 files passed, 1928 tests passed, 1 skipped, 0 failed
- playwright test --workers=2 (all projects): 531 passed, 0 failed, 0 flaky
- verify:release: exit 1. The control, web and test builds report OK. The only failing line is "release build: BLOCKED (owner Firebase web config not provided)". That is an owner action about the environment, not a WP6 failure; nothing in the merge changes the release config.

Failure classification from grepping the whole log:
- (a) WP6 test expectations that predate main: none. No WP6 test failed against main's UX copy, ADR-0010 v3 "Depends" wording or WP1 pack rows.
- (b) Real defects found by the suite: none.
- The defects listed under findings come from adversarial repro tests I wrote. They are not part of the suite, live only in /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp6-repro/, and were removed from the worktree after running.

Adversarial focus results:
- Ranking across currencies or billing periods: did not happen. The engine's compareOffers (already on main) marks every offer whose amounts are not in the intent currency as currency_differs. The billing key includes the period ("recurring every 1 calendar month" vs "one-time"), and offers outside the compared structure are listed as billing_differs. Quantity is never pinned, so differing quantities rank nothing.
- Unknown fee filled in: did not happen. Unknown extraFees gives amount_unknown and the offer is not ranked.
- Contingent amounts summed: they are not. contingentInHorizon is per receipt (range from 0 to the largest single-scenario sum), and buildPortfolio only carries contingent per receipt. Partition totals add observed amounts only. contingentWords says "not an upper limit" when coverage is incomplete, and an unknown possible-charge amount makes the whole figure unknown.
- Offer snapshot on read: oversize, non-object, wrong revision and engine-invalid snapshots are rejected. Gaps are in findings 2 and 3.
- Manifest permissions: unchanged. The built test and control manifests still list sidePanel, scripting and activeTab. F42 has no chrome.alarms or notifications calls, and no fetch was added in records or in the panel's Compare and My subscriptions views. ledger-harness is only built for non-release variants.

## Verified findings

### [non-blocking] Compare applies a hidden billing pin while the selector shows the 'auto' option
File: apps/extension/src/panel/ComparePanel.tsx

Repro: I reproduced this in the merge worktree at /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp6 (HEAD 02f4368, main with origin/claude/sharp-mendel-4xqboq-wp6 merged in). I copied /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp6-repro/zz-rv-pin.test.tsx into apps/extension/test, ran `npx vitest run test/zz-rv-pin2.test.tsx`, then deleted the copy. The test uses the real ComparePanel, a real EphemeralRecordStore and synthetic fixtures from compare-fixtures.ts.

Steps: save two monthly offers and one one-time offer, select all three, pick 'pin:one-time', then untick the one-time offer.

What happened:
- The check that the select shows 'auto' passed, so the selector shows "The one most selected offers share".
- Pressing "Compare selected" still rendered "Only offers billed as “one-time” are ranked." and "None of

Fix: Work out the billing choice once and use it for both the select and run(). In ComparePanel.tsx:

```tsx
const effectiveBillingKey = billingKey === 'auto' || billingKey === 'all' || billings.includes(billingKey.slice(4)) ? billingKey : 'auto';
```

Use it as the select's `value`, and in run():

```tsx
const billing: BillingChoice = effectiveBillingKey === 'auto' || effectiveBillingKey === 'all' ? effectiveBillingKey : { pin: effectiveBillingKey.slice(4) };
```

Or reset billingKey to 'auto' in an effect when the pin is no longer in `billings`. Either way, add a compare-panel test in which the user deselects the pinned offer and the result does not contain "billed as “one-time”" and does rank 

### [non-blocking] A valid offer over 256 KiB now makes the whole receipt save fail instead of being saved without a snapshot
File: packages/records/src/receipt.ts

Repro: I reproduced this in the existing merged worktree /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp6 (HEAD 02f4368, "rv merge wp6"). I copied /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp6-repro/zz-rv-oversize.test.ts into packages/records/test/ and ran `npx vitest run test/zz-rv-oversize.test.ts`, then removed the test file again.

The test builds a synthetic fictional offer: 6 options and 3 add-ons, with each fact given 8 refs of 600-character quotes. These are within the domain caps: quote max(600) in packages/domain/src/evidence.ts:16 and refs max(8) in packages/domain/src/fact.ts:18-22. `validateInput` returns [] and `evaluate` returns worlds. The test logs "size 272029 max 262144", then fails with "ReceiptInputError: invalid receipt input: offer: offer snapshot too large" from createReceiptRecord at

Fix: In createReceiptRecord (packages/records/src/receipt.ts around line 203), compute `JSON.stringify(offer).length` once. Include `offer: structuredClone(offer)` only when that length is <= MAX_SAVED_OFFER_CHARS; otherwise leave `offer` out, so the record saves without a snapshot and is simply not comparable. Keep the superRefine size and revision checks so that reading stored data still fails closed. Add a records test: an engine-valid offer over the cap still produces a receipt whose `offer` is undefined. Add a ComparePanel test: that record lands in the 'unusable'/not-comparable list. The UI could also show that the snapshot was too large to keep.

### [non-blocking] The saved offer snapshot is not checked against the receipt's own saved terms, scope or cancellation
File: packages/records/src/receipt.ts

Repro: I reproduced the claim on the existing merged worktree /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp6 (HEAD 02f4368, "rv merge wp6"). I copied /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp6-repro/zz-rv-tamper.test.ts into packages/records/test/ and ran `npx vitest run test/zz-rv-tamper.test.ts` in packages/records. The test fails with "expected true to be false". That means ReceiptRecordSchema.safeParse accepts a record whose offer.options[0].dueNow is USD 1 minor unit while terms.dueNow is $9.99, and whose offer.scope.merchantKey is 'another-merchant'. offer.revision still equals decision.offerRevision. I deleted the probe file afterwards and did not touch the WP branch.

Reading the code confirms it. The superRefine in packages/records/src/receipt.ts (lines 119-128) only checks three things: the siz

Fix: In ReceiptRecordSchema.superRefine (packages/records/src/receipt.ts), after the revision check, add these checks and fail closed if any one does not hold:
1. offer.options must contain an option whose id equals r.terms.optionId.
2. That option's dueNow, fixedCharges and recurring must canonically equal r.terms.dueNow, r.terms.fixedCharges and r.terms.recurring, comparing currency, minor units and refs exactly.
3. offer.cancellation.{effectiveOn, processing, cutoff, inclusivity} must equal r.cancellation.
4. offer.scope.merchantKey must equal r.scope.merchantKey. If offer.scope.planId is present, it must also equal r.scope.planId (otherwise r.scope.planId must equal the option id), the same w
