# Integrator review of wp2

## Conflicts on merge to main
Four files conflicted when merging WP2 (c79c471) into main 2c2c55a. Merge base: 4c875f7.

1. package.json (scripts): I combined both sides.
   - test:security: took WP2's `pnpm build && node scripts/run-security.mjs`. It still runs `--project security`, through the stamping wrapper.
   - test:e2e: kept main's `--project hybrid` (D1), which WP2 did not have. Result: `pnpm build && playwright test --project e2e --project records-browser --project studio --project hybrid`.
   - test:unit (main's `--project hybrid`) merged automatically.

2. packages/ui/src/components/PackTests.tsx (imports): I took the union.
   - Main needs DecisionState and STATE_COPY for baselineText.
   - WP2 needs PACK_TRUST_LABEL.
   - Result: `import type { ConstraintId, DecisionState, Instant, PackTrust } from '@sd/domain'; import { CONSTRAINT_LABELS, STATE_COPY } from '../copy.js'; import { PACK_TRUST_LABEL, packOriginText, type PackProvider } from '../provenance.js';`.
   - WP2's heading line (`Extra tests from a pack: ${PACK_TRUST_LABEL[input.trust]}`) and main's mainState and baseline code merged automatically, so both are kept.

3. apps/extension/src/panel/App.tsx: three hunks.
   - @sd/ui import line: took main's. It has no PackInput/PackTestsInput types, because main moved the pack mapping to pack-view.ts and those types are not used anywhere else in App.tsx.
   - `import { packInput, packTestsInput } from './pack-view.js'`: kept main's. WP2 had dropped it, but main's lines 209/317/318 need it.
   - lane re-export comment: took WP2's F40 comment.
   - The PrivacyMeter onClear wiring from WP2 merged automatically.

4. apps/extension/src/panel/lane.ts (add/add): both sides created this file.
   - Main (WP1, commit 52ad2c4) created it by extracting localLane unchanged from App.tsx.
   - WP2 created it with the same function plus the F40 named-discard branch (a non-local source with ok, source_mismatch, or in_cloud maps to inference {ok:false, source, reason:'source_mismatch'}).
   - I took WP2's header doc and its discard branch. WP2's version is a strict superset of main's (the main-path and rules fallthrough lines are identical), so no WP1 behaviour was lost.

Files that merged automatically with no conflict: capture.ts, DecisionFlow.tsx, components.test.tsx.

After resolving, there were no conflict markers left anywhere under apps or packages. Main's HEAD moved to aacc27d during the run; that commit was not merged here.

## Suite
Worktree: /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp2. It is detached at main 2c2c55a merged with origin/claude/sharp-mendel-4xqboq-wp2 (c79c471), committed locally only as 871836d. Nothing was pushed and the WP branch was not touched. Note: the main checkout's HEAD moved to aacc27d while this run was going, so these results are against 2c2c55a. Logs are in /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp2-logs/.

Results:
- pnpm install --frozen-lockfile --offline: exit 0.
- pnpm build: exit 0.
- tsc: 0 errors.
- eslint: 0.
- depcruise: 0.
- check:secrets: 0.
- vitest --maxWorkers=2: 1922 passed, 5 failed, 2 skipped. All 5 failures are in apps/extension/test/panel-scan.test.tsx (WP2 did not change this file). The first test timed out in vi.waitFor's default 1 s under load ("Timed out in waitFor!"). The other 4 then failed with "no Check this page button", because the timed-out render left state behind. Rerun alone, the file passes 7/7. Classification: load-sensitive flake, not a WP2 defect and not an expectation problem.
- Playwright --workers=2 (all projects): 532 passed, 4 failed. All 4 are class (a), but in the reverse direction: main's WP1 specs still expect the pack copy that WP2 replaced with PACK_TRUST_LABEL. The exact updates are below. With them applied, all 4 pass when rerun (pack-import.spec.ts: 3/3).
  - tests/e2e/pack-candidate-store.spec.ts:54, tests/e2e/pack-import.spec.ts:102,110 and tests/e2e/preview-flow.spec.ts:692,839,845: change 'Extra tests from a bundled test pack (not yet reviewed by the owner)' to 'Extra tests from a pack: Bundled, not yet reviewed'.
  - pack-import.spec.ts:105 and preview-flow.spec.ts:842: change 'Extra tests from an imported pack (candidate only)' to 'Extra tests from a pack: Unreviewed (candidate)'.
  - preview-flow.spec.ts (provenance assertion in the 676 test): change 'Bundled test pack (synthetic; not yet reviewed by the owner) — candidate only' to 'Bundled, not yet reviewed: a synthetic test pack that can add test cases, not facts'.
  - pack-import.spec.ts:108: change .sd-provenance toContainText('Imported') to 'Unreviewed (candidate): an imported pack'.
  - The patch is at /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp2-probe/e2e-expectation-updates.patch.
  - The standard-check (baseline) line expectations passed as-is in this run.
- test:security (node scripts/run-security.mjs --workers=2): 21/21 passed, and the stamp was written.
- verify:release: control OK, web OK, cloud separation and fake adapter OK for control, security report OK, test OK. The release build is BLOCKED because the owner's Firebase config is missing, which is an existing owner blocker and not a pass. Exit 1. The release variant was therefore NOT RUN.

Adversarial probes:
- Persistence off: the TEST build panel at load, after check+save, and with ?sdFakeLocal had indexedDB.databases() = []. Nothing was written.
- Fake adapter leak: no fake-local-port, sdFakeLocal, makeFakeSdkResultPort or sdPersistRecords markers in dist/control, and control's build-info shows recordsPersist "off". Release could not be built (BLOCKED), so it was NOT RUN.
- lane.ts: WP2's discard branch is a superset of WP1's; no behaviour was lost.
- After the probes, the probe specs were deleted and the source was restored and rebuilt (the test build's build-info sourceHash is back to af24fde…).

## Verified findings

### [blocking] F27 gate accepts a FILTERED security run as complete (grep-invert drops a CSP test and the release gate still says OK)
File: scripts/release-gates.mjs

Repro: I reproduced this in a fresh detached worktree at /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp2-f27. It is main 8a9e0e7 with origin/claude/sharp-mendel-4xqboq-wp2 (c79c471) merged in as local scratch commit 4a44a4a. Nothing was pushed and the WP branch was not changed.

How each conflict was resolved:
- apps/extension/src/panel/App.tsx, import from @sd/ui: kept main's version, without `type PackInput, type PackTestsInput`. Main moved the pack mapping to ./pack-view.js, and those two types are not used anywhere else in the merged App.tsx.
- App.tsx, the pack-view import: kept main's `import { packInput, packTestsInput } from './pack-view.js'` (the WP side had deleted it).
- App.tsx, the comment on the `export { localLane }` re-export: took the WP's comment. Comment only, no code change.
- apps/extension/src/panel/lane.ts: took the WP's header d

Fix: Make the gate compare against the full expected test list instead of checking only that each file has a result.

1. In run-security.mjs, run `playwright test --project security --list --reporter=json` before the real run. Write the sorted list of test ids (file, line and title, or the test id) into the stamp, together with `argv: process.argv.slice(2)`.
2. Optionally refuse to write a passing stamp when any filter argument is present: `--grep`, `-g`, `--grep-invert`, `--shard`, `--last-failed`, `--only-changed`, `--repeat-each`, or positional file or line arguments. Only allow arguments like `--workers`.
3. In evaluateSecurityReport, list the expected tests itself (or recompute from the stam

### [non-blocking] F27 report is bound to source files, not to the dist that was tested: a stale build passes and a now-failing security test goes unseen
File: scripts/run-security.mjs

Repro: I reproduced the claim on a fresh merge. The worktree is /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp2-stale: main 8a9e0e7 with origin/claude/sharp-mendel-4xqboq-wp2 (c79c471) merged in, as scratch commit 7ee121c. Nothing was pushed and the WP branch was not touched.

Conflict resolutions:
- apps/extension/src/panel/App.tsx, apps/extension/src/panel/lane.ts and package.json: main has not changed these since 2c2c55a, so I took the resolutions from the earlier rv-wp2 merge (871836d).
- packages/ui/src/components/PackTests.tsx: the only conflict was the import block. I kept both sides: main's DecisionState and STATE_COPY, and the WP's PACK_TRUST_LABEL.

pnpm install --frozen-lockfile --offline and pnpm build both exited 0.

Steps:
1. I changed packages/ai-local/src/guarded-adapter.ts:136 so it always returns 'model_unavailable', and did not rebui

Fix: In scripts/run-security.mjs, before running Playwright, read apps/extension/dist/test/build-info.json and dist/control/build-info.json, if present. If any sourceHash is missing or differs from sourceHash(), refuse to stamp: delete the report and exit non-zero with "stale build: run pnpm build". Then record the tested build hash(es) in the stamp, for example `testedBuildSourceHash`. In release-gates.mjs evaluateSecurityReport, require stamp.testedBuildSourceHash to be present and equal to the current sourceHash() and to dist/test/build-info.json's sourceHash. Add planted-input unit tests in apps/extension/test/release-gates.test.ts for a stale build hash and a missing one.

### [non-blocking] F21 bundle scan misses a conditional cloud/hybrid mode in a real minified build
File: scripts/release-gates.mjs

Repro: I reproduced the claim in the existing merge worktree /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp2. It is detached at 871836d, a merge of main 8a9e0e7 plus the WP2 branch.

Steps:
1. Backed up packages/ai-local/src/guarded-adapter.ts.
2. Changed line 96 from `mode: InferenceMode.ONLY_ON_DEVICE,` to `mode: (globalThis as { sdHybrid?: boolean }).sdHybrid ? InferenceMode.PREFER_ON_DEVICE : InferenceMode.ONLY_ON_DEVICE,`.
3. Ran `node apps/extension/build.mjs control`. It built cleanly.
4. `grep -ohE "mode:globalThis[^,]{0,80}" apps/extension/dist/control/assets/*.js` gave `mode:globalThis.sdHybrid?L.PREFER_ON_DEVICE:L.ONLY_ON_DEVICE`.
5. `node scripts/verify-release.mjs` still printed `verify:release — control: no cloud adapter, no fake local adapter (OK)`.
6. Calling `cloudBundleViolations()` directly on the planted control assets (with /tmp/cl

Fix: In scripts/release-gates.mjs, flag any occurrence in a private bundle of the identifiers `ONLY_IN_CLOUD`, `PREFER_IN_CLOUD` and `PREFER_ON_DEVICE`, the strings `only_in_cloud`, `prefer_in_cloud` and `prefer_on_device`, and `inCloudParams` (whether as an identifier, a quoted key or a string). Do not limit this to `mode:` call sites. The one exception is an exact, allowlisted copy of the SDK's own InferenceMode enum definition and its inCloudParams read site in the pinned SDK chunk. Count those exact matches and fail on any extra occurrence.

Also, `isFirebaseAiSdkChunk` should not exempt a whole file just because it contains '@firebase/ai' and the endpoint. Our own ai-local code is bundled in

### [non-blocking] F19: a real total change made within the debounce/work-cap window before navigation is never reported, and the page-left notice that stands in for it is filtered out
File: apps/extension/src/content/capture.ts

Repro: I reproduced the defect on the TEST build, so I could not refute it.

Setup: a fresh detached worktree at /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp2-f19nav, made from main 8a9e0e7, with origin/claude/sharp-mendel-4xqboq-wp2 (c79c471) merged in as scratch commit 592b659.

How each conflict was resolved:
- apps/extension/src/panel/App.tsx, apps/extension/src/panel/lane.ts and package.json: main has not changed these since 2c2c55a, so I reused the earlier rv-wp2 merge resolution (871836d) unchanged.
- packages/ui/src/components/PackTests.tsx: the only conflict was the import block. I took the union of both sides: DecisionState and STATE_COPY (main, for the standard-check line) plus PACK_TRUST_LABEL (WP2).

`pnpm install --frozen-lockfile --offline` and `pnpm build` both exited 0. I did not run the full suite for this claim.

Why it happens (co

Fix: In capture.ts `onPageHide`, record whether a recheck timer was pending (`timer !== null`) before calling `stopObserving()`. If one was pending and `lastRevision !== null`, compute `snapshot(document, SNAPSHOT_OPTS).revision` synchronously. If that differs from `lastRevision`, send that real revision; `forwardRevisionNotice` forwards it, so the result goes stale. Otherwise send `pageLeftRevision(lastRevision)` as it does now, then set `lastRevision = null`. This needs no new permission and stays read-only. Add an e2e case to nav-stale.spec.ts: change the total, navigate after 50 ms, and expect the stale message.
