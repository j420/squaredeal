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
