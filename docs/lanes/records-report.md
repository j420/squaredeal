# Lane G — records: report

Branch `claude/lane-records` · base `901a1f0` · owner: lane G session · date 2026-11-26.
Scope: F17, F18, F33, F42 (thin), F16/F34 (narrow), F20/F37 (thin, local template only). Synthetic, fictional data only.
Fake IndexedDB (`fake-indexeddb`) is used in unit tests only and is labelled as such. No model, no network, no Firebase in `packages/records`.

## 1. Files

| Path | Purpose |
|---|---|
| `packages/records/src/receipt.ts` | `ReceiptRecord` (immutable saved snapshot: price terms, cancellation facts, intent, **engine decision worlds** incl. cashflows + uncertain charges, posting delay). Zod schema checked on save and on every read. `createReceiptRecord`, `snapshotDecision`. |
| `packages/records/src/status.ts` | `deriveStatus(events, {receipt?, mode?})` → flags + timeline + time-unknown group + warnings (F17). |
| `packages/records/src/reconcile.ts` | `reconcile`, `reconcileAll`, `observedChargeFromEvent` (F18, oracle D); `driftCheck`, `savedPriceInEffect` (F16/F34). |
| `packages/records/src/envelope.ts` | AES-GCM-256 envelope `{id, store, envVersion, iv, ct}` (+ opaque `rid` index), AAD `store\|id\|envVersion`, typed `RecordsError`. |
| `packages/records/src/store.ts` | `openEncryptedStore` (`sd-private` / `sd-demo`), hash chain + head, lazy data migrations, delete/deleteAll/export, `EphemeralRecordStore`, `openRecordsWithFallback`, `resetDemo` (F33). |
| `packages/records/src/ics.ts` | `computeReminder`, `reminderInputFromReceipt`, `buildIcs`, `escapeText`, `foldLine`, `validateIcs` (F42). |
| `packages/records/src/draft.ts` | `buildRequestDraft`, `checkDraftGrounded`, `approveDraft`/`isApprovalCurrent` (F37/F20 local template). |
| `packages/records/src/util.ts`, `index.ts` | canonical JSON, SHA-256, random ids; public exports. |
| `packages/records/test/*.test.ts`, `status.prop.ts`, `fixtures.ts` | 81 unit + 3 property tests. Fixtures run the **real engine** (`evaluate`) to produce saved decisions; no hand-written worlds. |
| `packages/records/test/browser/records-restart.spec.ts` | Playwright real-browser restart/tamper proof. |
| `packages/records/test/browser/proof/2026-11-26-records-restart.txt` | Captured output of that run. |
| `apps/extension/test-pages/records-harness.{html,ts}` | TEST-build-only harness page driven by the spec. |

## 2. Lead wiring (not done by this lane — files are lead-owned)

1. `apps/extension/build.mjs`, inside `if (variant !== 'release') { … }` add
   `input['records-harness'] = join(here, 'test-pages/records-harness.html');`
2. `scripts/verify-release.mjs`: the harness chunk is `assets/records-harness-<hash>.js` and contains the marker `SDCANARY-`.
   Add `rel.includes('records-harness')` to `testOnlyAsset`, add `'records-harness'` to the test-build allowlist array on the
   `['sdk-probe', 'SDCANARY-', 'nano-harness', 'N1_harness']` line, and add `['records-harness', 'records harness page']` to `FORBIDDEN_MARKERS`
   (so it can never ship in release). **Verified:** with (1) only, `verify:release` reports
   `verify:release — test: FAIL - assets/records-harness-Hynsr3XY.js: canary marker (SDCANARY-)`; without (1) it reports `test: OK`.
3. `playwright.config.ts`: add project `{ name: 'records-browser', testDir: 'packages/records/test/browser' }` and run it with the
   security suite, e.g. `"test:security": "pnpm build && playwright test --project security --project records-browser"`.
   The spec `test.skip`s with a message if the test build lacks the harness, so it is safe to register before (1).
4. Vitest needs nothing: `packages/*/test/**/*.test.ts` and `*.prop.ts` already match; the `.spec.ts` is not picked up by Vitest.

## 3. Commands run and real output (tails)

All in this container (Node 22.23.5, pnpm 10.28.0, Linux).

```
$ pnpm install --frozen-lockfile            → Done in 591ms using pnpm v10.28.0
$ npx tsc -p tsconfig.json --noEmit         → (no output, exit 0)
$ npx eslint .                              → (no output, exit 0)
$ npx depcruise packages apps --config .dependency-cruiser.cjs
✔ no dependency violations found (68 modules, 183 dependencies cruised)
$ pnpm test:unit
 Test Files  13 passed (13)
      Tests  151 passed (151)
$ pnpm test:property
 Test Files  2 passed (2)
      Tests  11 passed (11)
$ npx vitest run --project unit --project property packages/records
 Test Files  6 passed (6)
      Tests  69 passed (69)
$ pnpm check:secrets                        → exit 0
```

Real-browser run (build.mjs patched **locally only** per §2.1, then reverted with `git checkout`; scratch Playwright config with the
project from §2.3):

```
[records] save {"phase":"save","persistence":"encrypted","appended":["appended","appended"],"simulatedEventIntoRealStore":"simulated_rejected","receiptDigest":"3bed7c02…","key":{"type":"secret","extractable":false,"algorithm":"AES-GCM","length":256,"usages":["decrypt","encrypt"]}}
[records] verify-after-restart {"phase":"verify","decryptOk":true,"receiptDigest":"3bed7c02…","receiptMatchesExpected":true,"eventsMatch":true,"flags":["ACTIVE_OBSERVED","RENEWAL_OBSERVED"]}
[records] scan {"phase":"scan","sensitivityHits":["heads.ct"],"values":30,"canaryHits":[],"hits":[]}
[records] tamper {"phase":"tamper","baseline":"accepted","modifiedCiphertext":"decrypt_failed","wrongKey":"decrypt_failed","rightKeyDirect":"accepted","aadSwap":"decrypt_failed","truncatedChain":"integrity","restored":"accepted"}
[records] cleanup {"phase":"cleanup","privateDbPresent":false}
[records] verify-after-erase {"phase":"verify","decryptOk":false,"error":"not_found"}
[records] browser 158.0.8127.36 page errors: 0
  ✓  1 [records-browser] › packages/records/test/browser/records-restart.spec.ts:41:1 › records survive a real browser restart; …
  1 passed (2.2s)
```

The browser is closed (`ctx.close()`) and relaunched with the same user-data-dir; the extension id is asserted identical, so the second
session reads the same origin's IndexedDB from disk. With the harness wired locally, `pnpm test:security` also passed **10/10** (the
existing egress suite is unaffected by the new page).

Mutation sanity (run, then sources restored): removing AAD + envelope id check → the AAD-swap test fails; removing the head check →
the hash-chain test fails. The property test found a real bug during development (duplicated input duplicated warnings); fixed in
`deriveStatus`, not by weakening the test.

## 4. Feature acceptance (REVIEW §7) — stated scope only

| ID | Criterion | State | Evidence |
|---|---|---|---|
| F17 | `request received` keeps cancellation open; effective evidence advances it; duplicate + out-of-order idempotent (property) | **PASS (CI)** | `status.test.ts` (12), `status.prop.ts`: 300 runs permutation+duplication invariance incl. receipt reconciliation and demo mode; 300 runs "completion only via non-simulated CANCEL_EFFECTIVE_OBSERVED" |
| F18 | Oracle D pair correct for: disclosed rise, one-time charged again, different plan, unknown date | **PASS (CI)** | `reconcile.test.ts`: `['consistent','SAT']`; no-renewal intent → `['consistent','VIOL']` (pair never merged); one-time again → `discrepancy`; different plan / unknown date / currency → `unresolved` |
| F33 | Save/restart/decrypt on real Chrome; modified ciphertext, wrong key, chain truncation rejected; plaintext scan finds no canary; failure ⇒ ephemeral | **PARTIAL** | CI (fake-indexeddb + Node WebCrypto): 17 tests. Real Chromium 158 headless restart: PASS (log above). **NOT RUN:** owner's installed desktop Chrome ("RR restart") — required by G4 before PASS. |
| F42 (ICS) | Reminder = evidenced cutoff − processing − buffer; correct UTC; deterministic UID; missing date → no event; injection escaped | **PASS (CI)** for ICS export | `ics.test.ts` (11). Not done: `chrome.alarms`/notifications (E tier). Import into a real calendar app: **NOT RUN**. |
| F16 (narrow) | Same-plan price discrepancy detected; disclosed increase consistent; unmatched plan → UNRESOLVED | **PASS (CI)** narrow | `reconcile.test.ts` Drift Watch + reconciliation cases |
| F34 (narrow) | $9.99→$14.99 detected; disclosed increase consistent; unknown applicability → UNRESOLVED; synthetic clock labelled | **PARTIAL** | Logic PASS (CI). "Synthetic clock is labelled" is a UI criterion (lane E / panel) — not in this lane. |
| F20 (thin) | Disclosed renewal → consistent; unexplained → clarification not accusation; unsupported model sentence rejected by ADR-007 filter | **PARTIAL** | First two: PASS (CI, `draft.test.ts`). ADR-007 filter for *model* prose (N5/C3) is not in this lane; `checkDraftGrounded` is a local analogue for templates only. |
| F37 (thin) | Local template from facts only; ungrounded fact/date rejected; C3 payload preview/freeze/re-approval | **PARTIAL** | Local template + grounding filter + digest-bound approval: PASS (CI). Synthetic C3 cloud flow: **NOT STARTED** (studio/cloud lane). |

## 5. Semantics chosen (documented, fail-closed)

- **Consistent** iff ∃ saved world ∃ modeled charge/fee with same currency, exact minor-unit amount, plan scope equal (merchantKey + planId),
  and window overlap. Window = the modeled instant's calendar day in the receipt zone; widened to the day of (instant + max delay) only by an
  **evidenced** posting delay. A *possible* (engine `uncertainCharges`) charge with exact amount also counts, reported as `matched_possible_charge`, `certain:false`.
- **Unresolved** for: unknown amount/date/plan/merchant, date without zone, different plan/merchant, currency mismatch (never converted),
  a same-amount charge after the modeled day with posting delay not evidenced (`possible_late_posting_delay_not_evidenced`), model coverage
  incomplete, any world with `totalUnknowns`, observation outside `[purchaseAt, horizonEnd)`, stale/unavailable decision.
- **Discrepancy candidate** only when none of the above holds and no world explains it. Each modeled charge explains at most one
  observation (`reconcileAll`, greedy earliest per world, deterministic order). Consequence: a single later $14.99 on a one-time purchase
  without an evidenced posting delay is *unresolved* (could be the original charge posting late); it becomes a discrepancy once the purchase
  charge is observed or a posting delay is evidenced. Both are tested.
- **intentConsistency**: for consistent, aggregate of the explaining worlds' constraint verdicts (all SAT → SAT, all VIOL → VIOL, else UNK);
  otherwise VIOL only if every world's known lower bound + the charge exceeds `maxTotal`, else UNK.
- **Status flags**: RENEWAL_OBSERVED = a consistent match to a `recurring#k` modeled charge; DISCREPANCY_CANDIDATE → RESOLVED_OBSERVED only
  with a later observed refund of the exact amount; NEEDS_EVIDENCE for unresolved charges, dedupe/id conflicts, invalid/dangling/out-of-order
  corrections, unknown or conflicting effective times. Supersession is valid only if the correction was *recorded* after its target
  (observedAt, id) — acyclic and order-independent.
- **Drift Watch** compares a user-captured current plan price with the price the saved terms put in effect at that instant
  (due-now → fixed series → recurring). Equal → `unchanged` or `disclosed_scheduled_change`; different → `price_change_detected`;
  unknown plan/merchant/period/currency/terms → `unresolved`.
- **ICS**: unknown inclusivity → strict "before"; unknown effectiveOn → needs the processing bound (earliest reminder); both stated as
  assumptions. Reminder in the past → no event. Labels: NFC, controls → space, ≤60 code points, then TEXT-escaped. Output self-validated.

## 6. Honest at-rest threat model (ADR-008)

Protects against: casual inspection of the profile's IndexedDB files (no canary plaintext found in any stored value, CI + real Chromium);
bit-level corruption/modification (GCM tag); moving/substituting records across ids or stores (AAD); dropping, reordering or inserting
events, an event set that disagrees with its head (truncation, or a stale head with newer events), moving events/evidence between
receipts (hash chain + encrypted head + receiptId inside ciphertext); reading data after "delete all" (key record cleared and DB deleted —
crypto-erase of app-managed copies).

Does **not** protect against: code running in the extension origin or an attacker with the live profile (the non-extractable key is usable
there by design — non-extractable prevents export, not use); a **coordinated rollback** — an older head restored together with its
matching older events for one receipt, or the whole database restored to an earlier copy — because it is self-consistent (no external
anchor; corrected after review L-1, which pointed out that the earlier wording overclaimed); OS backups/swap/filesystem remnants made before deletion; metadata visible in plaintext (number of receipts, number of
events/evidence per opaque receipt id, record sizes, timing). Integrity hints are not authentication of merchant truth: receipt records are
observations.

## 7. Limitations / not done

- F33 owner real-Chrome restart (desktop Chrome, not the Playwright build) **NOT RUN** — owner action at G4.
- Storage quota errors are mapped to `write_failed`; no quota-specific UX. No 90-day retention/auto-delete. No passphrase export (plain
  JSON export with `unencrypted: true` + warning only).
- Concurrency: optimistic retry on the head (4 attempts). Not exercised with two real tabs.
- `observedChargeFromEvent` maps `planLabel` to the receipt plan by exact string equality only (contract limit, see §8).
- Engine cashflow kind (`recurring` etc.) is read from the engine's id prefix (`recurring#k`) — works with engine 0.1.0, brittle (see §8).
- No UI in this lane; panel wiring (status timeline, ephemeral-mode banner, export warning) is for the lead/lane E.

## 8. Contract-change requests (not made; domain/engine are frozen)

1. `ReceiptEvent.occurredAt`: `Instant | null` → `TimePoint | null` (IMPLEMENTATION_PLAN §4.2). Statements are date-precision; today a
   date must be coerced to an instant. `reconcile` already accepts `TimePoint` via `ObservedCharge`.
2. `ReceiptEvent`: add optional `planId` (and `merchantKey`) so plan scope is not inferred from `planLabel` text.
3. Engine `CashFlow`/`UncertainCharge`: add a typed `source: 'due_now'|'fixed'|'recurring'|'extra_fees'|'addon'|'exit_fee'` instead of
   encoding it in `id`.
4. Posting delay: if extraction should supply it, add an evidenced `postingDelay: Fact<{maxSec}>` to `Offer`; today it lives in the
   records-local `ReceiptRecord.postingDelay` (default `unknown`).
5. `Offer.scope` has no zone; the receipt stores the engine zone (default `'UTC'`). A zone in `SourceScope` would make "same day" matching
   follow the merchant's billing zone.
6. §4.2 lists `DEADLINE_PASSED`, absent from the frozen enum; not needed for H.

## 9. Incident during the session (disclosed)

A one-off cleanup script I ran to replace literal invisible characters with `\uXXXX` escapes globbed through the
`packages/records/node_modules/zod` symlink and rewrote 4 files inside the pnpm store copy of `zod@4.6.7`
(`src/v4/classic/tests/string.test.ts`, `src/v4/locales/fa.ts`, `src/v4/locales/kn.ts`, `src/v3/tests/string.test.ts`; TypeScript sources,
not the runtime `.js`). They were restored byte-for-byte from the official `npm pack zod@4.6.7` tarball (`diff -r` against the tarball:
empty) and `pnpm store status` reports "Packages in the store are untouched". No repository file outside this lane was changed.

## 10. Merge of the lead branch (26 Nov, owner-approved in this session)

Merged `claude/sharp-mendel-4xqboq` @ `6d1325e` (engine G1 review fixes + lane push allow rule). The new engine computes calendar
arithmetic in the evidenced `offer.scope.zone` and reports a `scope.zone` coverage gap without one, so 5 records tests went red:
my fixtures had no zone, coverage became incomplete and reconciliation (correctly) refused to call anything a discrepancy.
Fix, inside lane paths only: `createReceiptRecord` stores the zone the engine computed in (evidenced scope zone, else input zone;
mismatch rejected); fixtures and the harness evidence `zone: UTC`; new test: a saved decision without an evidenced zone → unresolved
(`model_coverage_incomplete`), never a discrepancy. After the merge: `pnpm test:unit` 240/240, `pnpm test:property` 14/14, tsc/eslint
clean, depcruise `no dependency violations found (70 modules, 194 dependencies cruised)`, real-Chromium restart spec 1/1 (proof file updated).
Lead wiring in §2 is still outstanding on the lead branch (`records-harness` absent from build.mjs, verify-release.mjs, playwright.config.ts).

## 11. Independent review fixes (lead relay, 26 Nov; each with a regression test)

| ID | Finding (verified before fixing) | Fix | Regression test |
|---|---|---|---|
| H-1 | Relative calendar cutoff with unevidenced zone computed in UTC → ICS reminder up to a day late (reproduced: purchase 30 Mar 22:00Z, +3 months = 30 Jun 22:00Z in UTC vs 29 Jun 22:00Z in Asia/Tokyo) | `DecisionSnapshot.zoneEvidenced` (old records default `false`); `zone.ts` bounds a relative time over every offset UTC−12…+14 (15-min steps); ICS uses the **earliest** cutoff with a stated assumption; Drift Watch returns unresolved (`zone_unknown_near_saved_price_change`) inside the zone-dependent window | `ics.test.ts` "review H-1" (3), `reconcile.test.ts` "review H-1" |
| M-1 | Withdrawing a correction did not restore the original | Supersession chains resolve latest-first: an event is out of effect only while some superseder is itself in effect | `status.test.ts` "review M-1" (reviewer's two cases), chain property (50 runs, parity of chain length) |
| M-2 | Observed period unknown compared as same-period → false `price_change_detected` | unresolved `observed_period_unknown` | `reconcile.test.ts` "review M-2" |
| M-3 | Untrusted labels bypassed grounding/banned words; a label "1" grounded every digit | Labels with digits/links/banned words fall back to neutral wording; labels never ground; grounding strings < 3 chars ignored | `draft.test.ts` "review M-3" |
| M-4 | `deleteAll` hung with another connection open (reproduced) | `blocking()` closes other store instances (they then throw `store_closed`); deletion races a timeout → `delete_blocked` (data + key already cleared); store marked closed | `store.test.ts` "review M-4" (2) |
| M-5 | Same dedupeKey, different content → second event vanished | All distinct versions kept, `conflict: true`, excluded from every status claim, NEEDS_EVIDENCE | `status.test.ts` "review M-5" + updated dedupe test |
| L-1 | Integrity claims overstated rollback detection | Header + §6 reworded; coordinated per-receipt rollback documented as undetected | `store.test.ts` "documented limit (review L-1)" pins the limit |
| L-2 | 5 concurrent appends → `conflict_retry_exhausted` | Per-instance append queue + 8 attempts with jittered backoff across instances | `store.test.ts` "review L-2" (5 same-instance + 3+3 two-instance) |
| L-5 | User report silently overriding an observation | warning `user_report_overrides_observation` | `status.test.ts` "review L-5" |

Two pre-existing tests changed expectations because the semantics changed as requested (M-5 keeps both versions; M-1 withdrawing a
replacement restores the original — withdrawing everything now means withdrawing the original too). After the fixes: `pnpm test:unit`
508/508, `pnpm test:property` 18/18 (records 84), tsc/eslint clean, depcruise `no dependency violations found (148 modules, 429 dependencies
cruised)`, `verify:release — test: OK` with the lead's records-harness wiring, real-Chromium restart spec 1/1 (proof file updated).
Still open for the lead: the `records-browser` Playwright project (§2.3).

## 12. Flake fix: torn read under concurrent appends (lead report, 26 Nov)

Symptom: `review L-2 concurrent appends` failed once with `hash chain does not reach head`. Root cause (reproduced with a new stress test
before fixing): `loadReceipt` read the head and the events in **separate** IndexedDB transactions; another instance's append (event + head,
atomically) committing between the two reads produced a torn snapshot and a false integrity error. Writes were never at risk of forking:
the append transaction re-reads the head and aborts unless it is unchanged (compare-and-set), and IndexedDB serialises overlapping
read-write transactions. Fix: every verified load reads head, receipt, events and evidence in ONE read-only transaction, then decrypts;
`appendEvent` compare-and-sets against the head of that same snapshot. Regression: `store.test.ts` stress test, 50 iterations of 3+3
concurrent appends across two instances with 4 concurrent verified reads each, asserting 6 appended, 6 unique events, no integrity error
(failed on the old code, passes now). `pnpm test:unit` run 5× consecutively: 509/509 each time.

## 13. Git

Commits on `claude/lane-records`, pushed after the owner approved the merge-and-push in this session.
