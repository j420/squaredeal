# Integrator review of wp5

## Conflicts on merge to main
No textual conflicts. `git merge --no-ff --no-commit origin/claude/sharp-mendel-4xqboq-wp5` on top of main aacc27d reported "Automatic merge went well". All 20 WP files merged cleanly, so no hand resolution was needed.

I checked the merged result for semantic overlap:
- docs/ADR on main has 0008-hybrid-fixture-route.md and 0010-hidden-text-next-to-cited-text.md. The WP adds 0009-draft-grounding.md, so the numbering does not collide and needed no change.
- The WP edits no files that main's UX-polish, WP1, F41 or D1 merges touched. Its edits are limited to packages/records, apps/extension/src/panel/{ReceiptPanel.tsx, records-view.ts}, apps/web/studio/src/{CaseFile.tsx, casefile-payload.ts, studio.css}, their tests, and evidence/WP5.

The merge was committed locally in the detached scratch worktree only. Nothing was pushed.

## Suite
Worktree: /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp5. It is detached at main aacc27db618f894f775a4082d47104e07362dca7, with origin/claude/sharp-mendel-4xqboq-wp5 (f850b19) merged in as a local, unpushed commit. The WP branch itself was not touched. Logs are in /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp5-logs/.

Results:
- pnpm install --frozen-lockfile --offline: exit 0.
- pnpm build: exit 0.
- tsc --noEmit: exit 0.
- eslint .: exit 0.
- depcruise (check:boundaries): exit 0.
- check:secrets: exit 0.
- vitest run --maxWorkers=2: 119 files, 1919 passed, 1 skipped, 0 failed. The skip is the existing packages/extract/test/c2-replay.test.ts "NOT RUN: no real C2 envelope (owner G0c)". It is not from WP5.
- playwright test --workers=2: 526 passed, 0 failed, 0 flaky.
- verify:release: exit 1, "release build: BLOCKED (owner Firebase web config not provided). Not a pass." The control, web, test-notices and tree checks all said OK. scripts/verify-release.mjs is identical to the copy on main, so this is an environment/owner block on main too. It is neither class (a) nor class (b).

Failure classification: grepping every log for ✘/×/failed/FAIL/flaky/error found no test failures. So there are no class (a) stale expectations and no class (b) failing tests. The WP's tests already match main's UX copy, ADR-0010 v3 and the WP1 pack rows.

Adversarial checks I ran with temporary probe tests (deleted afterwards; the worktree is clean):
- (1) PublicCloudModel still refuses C3 before any request. The casefile-payload.test.ts case passed: capability_missing / input_not_in_public_allowlist, fetch spy not called. WP5 does not touch packages/ai-cloud.
- (2) A mismatched currency cannot produce "consistent". reconcile returns currency_mismatch_not_converted before matching, and sameMoney compares currency too. The C3 builder leaves out the saved amount when an unresolved case mixes currencies.
- (3) An unevidenced zone fails closed in practice. I probed a month-end clamp (purchase 2027-01-30T22:00Z, monthly, zone missing) with observations on 27 and 28 Feb. All came back unresolved with zone_not_evidenced_day_differs, because the 26-hour offset sweep always yields 'some' for instant observations.
- (4) User edits that try to slip in text are rejected by checkDraftGrounded: a zero-width space, U+2028 or U+0085 followed by a sentence, an extra quoted line made from a label, and a template line split in two.
- (5) Reported cancellations: the pills now separate "seen on a page" from "You reported". The reason text for after_reported_cancellation is a wording nit, listed in findings.

The defects found are listed in findings.

## Verified findings

### [blocking] Draft grounding bypass: untrusted plan/merchant label fills a label slot with whole sentences, so a merchant-derived string puts an accusation into an approvable draft
File: packages/records/src/draft.ts

Repro: I reproduced the defect. I used the existing review worktree /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp5, which is main at aacc27d with origin/claude/sharp-mendel-4xqboq-wp5 (f850b19) merged in as commit ff6f4eb. Current main 8a9e0e7 only adds a docs/STATUS commit on top of aacc27d. packages/records is the same as the WP branch, so draft.ts there is the WP5 version. I did not make a new worktree or rerun the full suite for this claim. My task was only to verify this one defect.

Probe: a temporary vitest file, packages/records/test/zz-label-probe.test.ts, now deleted (the worktree is clean again). It used receiptFor('intro') from test/fixtures.ts. The charge was USD 1499 at 2027-02-26T15:00:00Z (UTC), merchant 'fictional-streams', plan 'plus_monthly'. The probe called reconcile → buildRequestDraft → checkDraftGrounded. The draft text was wri

Fix: Make label slots fail closed. In labelUsable, which both buildRequestDraft and checkDraftGrounded use, reject:
- sentence punctuation and any quote character: /[.!?;:"“”'‘’«»]/ (an apostrophe could be allowed only between letters);
- more than about 6 words.
A rejected label falls back to neutral wording: 'this merchant' for the merchant, or the plan line without the plan name. Also reject labels that end or start with spaces, and any control or bidi characters left after sanitizeLabel.

Add both probe strings as regression cases in packages/records/test/draft.test.ts. Each case should check two things:
- buildRequestDraft produces the neutral fallback lines;
- checkDraftGrounded(text, {stri

### [non-blocking] Allowlist is not bound to the computed outcome or to fact roles: a consistent (disclosed-renewal) draft can be edited into a 'doesn't match' draft, or have its charge date replaced by the purchase date, and still be approved
File: packages/records/src/draft.ts

Repro: I reproduced the claim. The tree was the existing merged worktree /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp5 (HEAD ff6f4eb "rv merge wp5", which is main 8a9e0e7 with origin/claude/sharp-mendel-4xqboq-wp5 merged in). The line allowlist, `LOCAL_DRAFT_LINES` plus `matchLine`, is new in WP5: on main, `checkDraftGrounded` was lexical only. So this is a WP5 defect, not one already on main.

I ran a temporary vitest probe in packages/records (deleted afterwards; the WP branch was not touched). It built the draft from `receiptFor('intro')` with a charge of usd(1499) at 2027-02-26T15:00:00Z UTC and planId plus_monthly. The result was d.kind === 'consistent', with facts.strings ["26 Nov 2026 (UTC)","$14.99","26 Feb 2027 (UTC)","$9.99/month for your first 3 months, then $14.99/month"]. Results of `checkDraftGrounded(edited, d.facts)`:
- Outcome line c

Fix: In packages/records/src/draft.ts, bind the allowlist to the draft kind and to the role of each fact.

1. Give `checkDraftGrounded` the draft kind (`RequestDraft.kind`, or a per-kind line set). For 'consistent', allow only the "It appears to match ..." outcome lines and the confirm questions. For 'discrepancy', allow only the "doesn't match ..." lines and the explain question. For 'unresolved', allow only the "could not match ..." lines and the which-plan question.
2. Make the slots role-typed. Turn `DraftFacts.strings` into typed entries (purchase_date, charge_amount, charge_date, quote), give each template slot a role, and have `matchLine` draw from that role's pool only. The quote line `"<
