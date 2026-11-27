# WP8b mutation evidence (27 Nov 2026, branch claude/sharp-mendel-4xqboq-wp8c)

Each closed clause was checked by breaking the implementation and running its tests; every mutation was reverted afterwards. Synthetic fixtures only.

- F37: revert studio imports to relative paths → check:boundaries 4 errors (records-via-package-entry). Import '@sd/records' (index) from studio → 1 error (studio-records-draft-only). Restored → 0.
- F16: remove region gate in driftCheck + driftView → 2 tests fail (reconcile.test.ts F16 region; drift.test.ts F16 region). Restored → pass.
- F46 horizon: subHorizons 11 months → 3 tests fail (unit+prop); cellOf null→0 → 4 fail; UI cellWords null→"none recorded" → subscriptions-ledger F46 test fails. Restored → pass.
- F33 panel (panel-records-f33.test.tsx, 8 tests): evidence selection ignored → 1 fail; keepOffer ignored → 1; observation dropped → 2; preview bypassed (direct save) → 7; crypto-fail notice removed → 1; export without confirm → 1; "not independently authenticated" label removed → 1; delete-all single click → 1.
- records-restart.spec.ts (real Chromium, rebuilt per mutation): main.tsx drops the typed error → test 5 fails; deleteReceipt leaves events → test 2 fails; storage key not persisted across opens → test 1 (restart/decrypt equality) fails. Restored → 5/5 pass.
- F11 profile store (profile.test.ts): head/digest check disabled → 1 fail; reset without deleteDB → 1; save without IntentSchema → 1; gap check removed → 0 fail (survives: redundant with the head-count/digest chain checks — defence in depth, recorded honestly).
- F11 UI revision (intent-revision.test.tsx): previousRevision not passed → 1 fail; prefill ignored → 1 fail. panel-app.test.tsx: revision reset → 1 fail; intent sent via chrome.runtime.sendMessage → 1 fail (egress spies).
- F11 panel card (panel-profile.test.tsx): "use saved" applies intent directly → 1; confirm auto-saves → 2; prefill not passed → 1; delete one-click → 1.
- F11 e2e control (records-restart.spec.ts): profile store opened without the opt-in → "F11 control" fails. Restored → pass.
- F11 e2e egress canary (panel-evidence.spec.ts): NOT mutation-checked — the extension CSP blocks any connect before the sink, so an injected upload cannot reach it; the jsdom spy test is the mutation-checked layer.

## Review follow-up (review of e32b801)
- B1 F16: no runtime producer of offer.scope.region exists (compile.ts/WP3, pack hints, unreviewed shipped pack); option (b) taken — STATUS says "contract only", clause stays partly. No new test claimed for the runtime path.
- N1 F11 egress spies (panel-app.test.tsx): each leak injected into onIntentConfirmed now fails the test — Image().src, setAttribute('src'), window.open, EventSource, form.submit (5/5). The real-Chromium canary remains an unmutated absence oracle (CSP blocks before the sink).
- N2 key probe before openDB: reverting to the lazy key → store.test.ts (no sd-private after crypto failure) and profile.test.ts fail (2), and the real-Chromium 'key generation refused' spec fails (sd-private present).
- N3 delete-all: re-inserted old envelopes must read as unreadable (records-restart.spec.ts); passes only because the key was erased.
- N4 profile failed state: keyless reset unused → 2 fail; no delete control while failed → 1 fail (panel-profile.test.tsx).
- N5 override diff: budget diff dropped → 2 fail; compareTo not passed → 1 fail (intent-revision.test.tsx); real Chromium asserts the diff lines and a changed decision.
- N6 depcruise reachable: draft.ts → store.ts mutation now flagged (studio main/CaseFile → store/envelope/idb).
- N7 persistence gate: gate ignores the flag → 1 fail; control default not off → 2 fail (records-persist-gate.test.ts); real negative: control built with SD_RECORDS_PERSIST=1 → verify:release "control: FAIL (records persistence)".
- N8 horizon property: oracle ledgers built once per run, explicit 180 s timeout, same assertions and 150 runs (7.0 s → 5.4 s).

Suite after the review fixes (this worktree, base 55123db unchanged): typecheck/lint/check:boundaries/check:secrets 0; build OK; vitest --maxWorkers=2 2126 passed / 2 skipped; property 53/53; Playwright --workers=2 634 passed / 2 skipped (WP3-gated F10) / 0 flaky — only ✘ are the 2 declared test.fail F28 known gaps; security 21/21; verify:release: control recordsPersist off + no sd-profile (OK), security report OK, test OK, release BLOCKED (owner config) → exit 1 as before.
