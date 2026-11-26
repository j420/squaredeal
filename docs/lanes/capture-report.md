# Lane C — capture: report

Branch `claude/lane-capture`, base `901a1f0`. Commits: `bc0f434` (implementation + tests), `456d0dc` (this report), plus a follow-up commit for the demo-controls exclusion.
**Push status: NOT PUSHED.** `git push -u origin claude/lane-capture` was refused three times by the session's
permission classifier. All commits are local only, waiting for the owner to approve the push.

## Scope and feature IDs

| ID | Part delivered | State for H scope |
|---|---|---|
| F19 Continuous Commitment Verification | Content half: semantic revision digest, a debounced MutationObserver plus a `change` listener → `sd.revisionChanged`. Orchestrator half: requestId/sequence tracking that rejects superseded replies and replies made stale by a later revision notice. | **PARTIAL**. The content and orchestrator mechanics pass in real Chromium. The panel still has to mark results STALE and re-run inference (lead). SPA URL-change handling is not done. |
| F27 Privacy Firewall (content-script half) | Strict message validation both ways, sender checks, no-egress static bans and bundle scan, runtime canaries with a positive control, PII redactor, no input values / hidden nodes / query strings | **PARTIAL** (content half only; the extension-page half is G0a) |
| F25 Evidence Graph (capture input) | Deterministic `ev_` ids, document order, bounded snippets, visibility verdict, `suspicious` marking | **PARTIAL**. This lane only produces the CaptureResult input. Evidence records and the graph are lane B / lead work. |

## Files (all within lane C ownership)

- `apps/extension/src/content/capture.ts`: entry (IIFE). Sender check and request validation, response validation, observer lifecycle (stops on `pagehide`).
- `apps/extension/src/content/collect.ts`: synchronous read-only snapshot. Text blocks, roles, policy links (pathname only), controls, coverage, sanitised URL, title and lang, revision.
- `apps/extension/src/content/visibility.ts`: the ADR-006 verdict.
- `apps/extension/src/content/redact.ts`: deterministic PII redactor.
- `apps/extension/src/content/digest.ts`: synchronous SHA-256 and canonical JSON.
- `apps/extension/src/content/dom.ts`: clobbering-safe prototype accessors.
- `apps/extension/src/content/jitless.ts`, `apps/extension/src/capture/jitless.ts`: Zod jitless set before any schema is built (see the findings section).
- `apps/extension/src/capture/orchestrator.ts`: `createCaptureOrchestrator(send)` → `captureActiveTab(tabId)`, `onRevisionChanged(cb)`, `acceptedRevision(tabId)`, `dispose()`. Errors are typed: `inject_failed | no_response | invalid_response | request_mismatch | superseded | stale_revision`.
- `apps/extension/content.build.mjs`: `buildContent(outDir, { harness })`. Also runs from the command line: `node apps/extension/content.build.mjs <outDir> [--harness]`. It fails the build if `content.js` contains any `CONTENT_FORBIDDEN` construct.
- `tests/fixtures/pages/*`: fictional fixture pages:
  - honest trial
  - canary inputs / hidden text / PII
  - hidden-injection (10 techniques)
  - cross-origin frame
  - mutating total (timer, `?delay=`, `?manual=1`)
  - DOM clobbering
- `tests/fixtures/pages/extension-harness/*`: TEST-ONLY extension page that drives the real orchestrator. It is built only with `--harness` into `test-pages/capture/`.
- `tests/fixtures/pages/_support/env.ts`: shared launcher. It starts a fixture server with a strict page CSP, applies `--host-resolver-rules` (fixture hosts first, then `MAP *` to the sink), and loads a TEST-build copy with a simulated activeTab grant.
- `tests/e2e/capture-content.spec.ts` (real browser), `tests/e2e/capture-orchestrator.spec.ts` (**FAKE `chrome` global**, Node, labelled), `tests/e2e/capture-pure.spec.ts` (Node).
- `tests/security/content-egress.spec.ts` (real browser).

## Design decisions (and deviations from the brief)

1. **Hidden text.** Text that is not rendered is never read. That covers `display:none` on the element or an ancestor, `visibility:hidden`, `content-visibility:hidden`, the `hidden` attribute, `<template>`, `<script>`, `<style>`, `<noscript>`, closed `<details>` content, `textarea`, `contenteditable`, and `<select>`/`<option>`.
   - Text that is rendered but imperceptible is emitted with `visibility: 'suspicious'`. The tests for this cover: opacity below 0.1 (including through ancestors), font size under 8px, a text box under 6px tall (`transform: scale`), zero area, a box fully outside the document, clipping to ≤1px² (overflow or `clip`, plus obvious zero `clip-path`), contrast below 2:1 against the alpha-composited ancestor background, and `aria-hidden` / `inert`.
   - **Downstream must never ground a fact on `suspicious`.** It is kept so that injected instructions can be shown as evidence of a problem.
   - Accessible names that come only from `aria-label` (no rendered label) are also marked `suspicious`.
2. **Sender check.** The content script accepts a message only when `sender.id === chrome.runtime.id` **and** `sender.url` starts with `chrome.runtime.getURL('')`.
   - The brief said "no `sender.tab`". That would break ADR-004's fallback, where the panel runs in a full tab and so has a `sender.tab`.
   - An extension-origin URL already rejects every content script, because a content script's URL is the web page.
3. **SHA-256 is pure JS, not `crypto.subtle`.** `crypto.subtle` is undefined in insecure contexts, and an isolated world inherits the page's context, so it fails on http:// pages. The sync implementation keeps the snapshot atomic (no `await` between DOM reads). It is verified against `node:crypto` on fixed vectors and 500 random strings.
4. **Evidence id** = `ev_` + the first 20 hex chars of SHA-256(role ‖ order ‖ redacted text). Hashing happens after redaction, so a raw PII hash is never emitted. **controlId** = `ctl_` + 24 hex chars of SHA-256(kind ‖ index ‖ labelEvidenceId ‖ group). It is independent of the control's state.
5. **Policy links.** These are emitted as an extra `policy_link` snippet in the form `"<visible text> (link: <pathname>)"`, never with query or fragment. The link text also stays inside its surrounding sentence, so quotes stay intact.
6. **Bounds.**
   - The DOM walk stops at `MAX_TEXT_NODES` (20 000). Any text over 600 chars is split at a word boundary.
   - When there are more than 200 snippets or more than 40 suspicious ones, selection is deterministic. Control labels are kept first, then visible before suspicious, then by role rank (total > price > control_label > terms > button > policy_link > notice > heading > other), then by document order. `truncated = true` is set in that case.
   - There are at most 24 controls.
7. **Frames.** Frames are never traversed.
   - `crossOriginFrames` counts rendered cross-origin frames of at least 16×16 px; tracking pixels are not counted.
   - A non-empty same-origin frame sets `truncated = true`, because it is not captured in H.
8. **Orchestrator messaging.** The private-extension ESLint rule bans every `chrome.tabs.*` member, including `sendMessage`, which ADR-005 sanctions. I did **not** disable that rule. Instead the sender is injected as `TabMessenger`, and the harness binds it to `chrome.tabs.sendMessage(tabId, msg, { frameId: 0 })`. See request R1.
9. **Demo-store harness UI (lead/lane D request, 26 Nov).** The `[data-sd-demo-controls]` subtree is excluded from capture: no text, links or controls are read from it.
   - This happens **only** when the page origin exactly equals one of the `demoStoreOrigins` fixed at build time (`__SD_DEMO_STORE_ORIGINS__`, set by `buildContent(..., { demoStoreOrigins })`). The build rejects anything that is not an exact http(s) origin.
   - On every other origin the attribute is ignored. Otherwise a real merchant could use it to hide checkout text from the analysis.
   - Tested both ways with `tests/fixtures/pages/demo-controls.html`: excluded on `http://shop.sd-fixture.test`; captured in full on `http://frame.sd-fixture.test`, which is not in the build's list.
10. **No DOM writes.** The test watches the page with a page-world MutationObserver across two captures and records 0 mutations. The script adds only a capture-phase `change` listener and a `pagehide` listener.

## Finding worth the lead's attention: Zod's eval probe runs at import time

A counting proxy over `Function` in the isolated world showed **1 `Function("")` call per capture page** even though `config({jitless:true})` was called in the entry module's body.

- Stack: `new ZodObject` → `$ZodObjectJIT` → `allowsEval`, during **schema construction** in `@sd/domain`'s module evaluation.
- Imports are hoisted, so the config call ran too late.
- Fix: a dedicated `jitless.ts` that is the first import (`import './jitless.js'`). It now records 0 calls; this is tested.
- The panel is safe today only because `boot.ts` is its first import. Any future extension page that imports `@sd/domain` before `boot.ts` will log a CSP violation.

## Exact commands and real results (26 Nov 2026, container, Chrome for Testing 158 via Playwright 1.63, `channel:'chromium'`)

```
$ pnpm install --frozen-lockfile                     → Done in 576ms
$ npx tsc -p tsconfig.json --noEmit                  → (no output, exit 0)
$ npx eslint .                                       → (no output, exit 0)
$ npx depcruise packages apps --config .dependency-cruiser.cjs
✔ no dependency violations found (68 modules, 165 dependencies cruised)
$ pnpm test:unit
 Test Files  8 passed (8)
      Tests  84 passed (84)
$ node apps/extension/build.mjs all
[build] test: …/dist/test
[build] control: …/dist/control
[build] RESULT: release BLOCKED — not a releasable build.      (pre-existing: owner Firebase config)
$ node apps/extension/content.build.mjs apps/extension/dist/test --harness --demo-origin=http://shop.sd-fixture.test
[content] …/dist/test/content.js (166915 bytes; demo-store origins: http://shop.sd-fixture.test)
[content] harness: …/dist/test/test-pages/capture/capture-harness.html
$ node apps/extension/content.build.mjs apps/extension/dist/control
[content] …/dist/control/content.js (166886 bytes; demo-store origins: none)
$ node apps/extension/content.build.mjs apps/extension/dist/control --demo-origin=http://shop.sd-fixture.test/x
Error: [content] demo origin must be an exact http(s) origin: http://shop.sd-fixture.test/x
$ node scripts/verify-release.mjs
verify:release — test: OK (15 files, tree sha256 db33208dedb3a4f0…)
verify:release — release build: BLOCKED (owner Firebase web config not provided). Not a pass.
$ npx playwright test --trace off        (both projects; existing G0a egress suite included)
[baseline] hosts contacted with NO extension: accounts.google.com
[control] isolated-world outcomes: ["fetch:resolved","beacon:true","img:set","sameorigin:resolved"]
59 passed (55.8s)
```

This is the final run on the committed code: 4 content-egress + 10 existing G0a egress + 13 capture-content + 7 capture-orchestrator + 25 capture-pure.

What the tests establish:

- **capture-content (real browser, real orchestrator, real `content.js`, page CSP `script-src 'self'`):**
  - Expected visible texts and roles are captured. Policy links carry the pathname only, and no query, fragment or `utm` value appears anywhere.
  - Radio, checkbox and select controls are captured with their label evidence and state.
  - Results are schema-valid (checked with `CaptureResultSchema` in Node).
  - On the canary page, zero `SDCANARY` strings appear: input values, password, tel, email, textarea, contenteditable, hidden input, `display:none`, `visibility:hidden`, `[hidden]`, template, noscript, JSON script, closed details, data/title attributes, query, fragment, link query and frame content. `excludedSensitiveFields = 8`.
  - Email, card, last-4, phone and address are redacted.
  - All 10 hiding techniques come back only as `suspicious`.
  - The cross-origin frame counts as 1 (the tracker frame is ignored).
  - The clobbering page captures correctly.
  - Revision and ids are stable across captures, and capture makes zero DOM mutations.
  - A cosmetic class toggle every 150 ms produces no notice. A manual and a timer-driven total change each produce `sd.revisionChanged`, and the recapture matches the notified revision. A checkbox toggle produces a notice too.
  - Concurrent captures: the earlier one is `superseded`.
  - Malformed requests (bad id, extra key, wrong type, non-object) get no CaptureResult.
  - `Function` is never invoked.
  - The harness under the normative extension CSP logs zero console errors.
- **content-egress (security):**
  - Capture plus a live observer on canary pages: zero TCP hits beyond the measured no-extension baseline, zero UDP canary, and zero unexpected requests to the merchant origin.
  - **CONTROL:** fetch, sendBeacon and Image from the ISOLATED world reach the sink, and a same-origin fetch reaches the fixture log. The same oracle fires.
  - Bundle scan: an IIFE with no import/export, and none of `fetch | XMLHttpRequest | WebSocket | sendBeacon | RTCPeerConnection | postMessage | EventSource | importScripts`, eval or `new Function(`, HTML sinks, `.src=` / `.href=`, `setAttribute` / `appendChild` / `insertBefore`; no `content_scripts` in the manifest.
  - ESLint is clean on `src/content` and `src/capture`, and a probe file checked through `--stdin` proves the bans fire on fetch, beacon, postMessage, `href=`, `location.assign`, WebSocket and innerHTML.
- **capture-orchestrator (FAKE `chrome`, Node):** covers every typed error. It also checks that a stale-revision race is rejected, that an equal-revision notice is accepted, and that notices are filtered by extension id, tab, frame 0, schema and accepted revision, and stop after `dispose()`.
- **capture-pure:** SHA-256 vectors, canonical JSON, 14 redaction cases and 9 must-not-redact cases (prices, dates, plan ids, "7 Day Trial").

**NOT RUN / not claimed:**
- No real merchant sites (H fixtures are fictional only).
- No toolbar-click activeTab grant: Playwright cannot click the action. The tests simulate it with `host_permissions` for the fictional shop origin, in a temporary copy of the TEST build only. The shipped manifest is untouched.
- No headed or owner-hardware run.
- No performance measurement on large pages.
- No `release` build: it is blocked on owner config, as before.

## How the lead should wire this in (`build.mjs`, `verify-release`, `source-hash`)

1. **`apps/extension/build.mjs`**: at the top, add `import { buildContent } from './content.build.mjs';`. In `buildVariant`, after the manifest and `build-info.json` are written (the dist directory is wiped at the start, so this must run later), add:
   ```js
   await buildContent(out, {
     harness: variant === 'test',
     // Exact origin of lane D's hosted fictional store (ADR-013); the test build also names the fixture origin.
     demoStoreOrigins: variant === 'test' ? [STORE_ORIGIN, 'http://shop.sd-fixture.test'] : [STORE_ORIGIN],
   });
   ```
   Until `STORE_ORIGIN` is known, use `[]` for release and control, and `['http://shop.sd-fixture.test']` for test. The capture specs refuse to run against a `content.js` built without the fixture origin, and they print the exact command to rebuild it.
   Run it for all three variants, so `release` and `control` also ship `content.js`. The harness is test-only, and `verify-release` already rejects `test-pages/**` in release.
2. **`apps/extension/source-hash.mjs`**: add `'apps/extension/content.build.mjs'` to `ROOTS`. `src/content` and `src/capture` are already covered by `apps/extension/src`. Consider adding `tests/fixtures/pages/extension-harness` for the test variant.
3. **`scripts/verify-release.mjs`**: for `release` and `test`:
   - require `content.js` to exist;
   - import `CONTENT_FORBIDDEN` from `../apps/extension/content.build.mjs` and fail on any match in `content.js`;
   - assert `content.js` starts with `(function(){` and contains no `import`/`export`;
   - keep asserting that `content_scripts` is absent (already done).

   The existing `/new Function\(/` scan passes on the current bundle, which contains only zod's jitless-guarded `Function(``)`.
4. **Panel**: use the orchestrator from the side-panel click handler:
   ```ts
   createCaptureOrchestrator((t, m) => chrome.tabs.sendMessage(t, m, { frameId: 0 }))
   ```
   This needs R1. Get the `tabId` from `chrome.tabs.query({ active: true, currentWindow: true })` inside the user gesture, which also needs R1 for `tabs.query`.
   - On `onRevisionChanged`, mark results STALE immediately.
   - On `CaptureError`, show the typed reason and fail closed.
5. **`playwright.config.ts`**: nothing to change. The specs live in the existing `e2e` and `security` projects. `pnpm test:e2e` and `pnpm test:security` run `pnpm build` first, so they will find `content.js` once step 1 is in place. Until then, run `node apps/extension/content.build.mjs apps/extension/dist/test --harness` after building.

## Requests for the lead (I did not make these changes)

- **R1 (lint).** The selector ``MemberExpression[object.object.name='chrome'][object.property.name=/^(tabs|…)$/]`` also bans `chrome.tabs.sendMessage` and `chrome.tabs.query`, which ADR-005 needs. Proposal: narrow the tabs part to `property.name=/^(create|update|duplicate|move|remove|goBack|goForward|reload)$/`. Alternatively, exempt one small file `src/capture/tabs-messenger.ts` that contains only the bound `sendMessage`.
- **R2 (contract, `capture.ts`).** Add `coverage.redactions: {email, card, phone, address}`. The counts are already computed in `collect.ts` (`Snapshot.redactions`) but the strict schema has nowhere to put them. Optional additions:
  - `coverage.sameOriginFrames`, so same-origin frames are not folded into `truncated`;
  - `coverage.suspiciousSnippets`;
  - `Snippet.linkPath`, so the pathname is not embedded in text.
- **R3 (ADR-006 note).** Record the hidden-text choice ("not rendered → dropped; rendered but imperceptible → `suspicious`"), the thresholds, and the import-order Zod finding.
- **R4 (later).** Language gate: the content script reports `lang` (sanitised, or `und`). The panel should make the AI path UNAVAILABLE for non-`en` pages, per ADR-006.

## Known limitations (H scope)

- Occlusion by another element (text covered by an overlay) is not detected.
- Contrast against a background image or gradient is treated as unknown and passes. Colours in `oklch()` / `color()` syntax are also unknown and pass.
- Shadow DOM is not traversed, and same-origin iframes are not traversed.
- The redactor is heuristic. It over-redacts on purpose: for example, a 13–19 digit order number becomes `[card]`, and any 10–12 digit run becomes `[phone]`. Its street-address patterns are English-centric.
- Role assignment is a heuristic prioritisation hint, not a fact. Lane B and the engine must re-derive facts from quotes.
- Each debounced recheck after a mutation is a full snapshot. It runs at most once per 300 ms, or 1.5 s under continuous mutation, and only after a user-initiated capture.
- `sd.revisionChanged` goes through `chrome.runtime.sendMessage`, so any open extension page receives it. The orchestrator filters by tab and frame. The message carries only the revision hash.
- User-selected text capture (§5.1) and the G2 highlight / Disarm action paths are not implemented in this lane.

---

## Round 2: fixes for the lead's independent review (26 Nov, ~16:30 UTC)

I merged the lead branch (2b79fa8, which adds the contract fields `Snippet.controlId`, `coverage.redactions` and `coverage.shadowRootsSkipped`). I then reproduced every finding in real Chromium with new attack fixtures before fixing it. Each item below names the test that now covers it.

| Item | Fix | Test |
|---|---|---|
| **H1** hiding techniques reported as `visible` | `visibility.ts` now **fails closed**, and anything not positively established as perceivable is `suspicious`. It walks the **flattened tree**: `assignedSlot`, then the parent, then the shadow host. That closes the slot bypass for opacity, colour, `aria-hidden`/`inert` and clipping. It flags `filter`, `mask-image`, any `clip-path` and `mix-blend-mode` other than none/normal anywhere in the chain. A background image or gradient means contrast is unknown, so the text is `suspicious`; an unparseable colour is `suspicious` too. Colours are normalised to sRGB through a detached `OffscreenCanvas`, so `oklch()`, `color()` and `color-mix()` are compared rather than skipped. There is now an occlusion check: `elementsFromPoint` at the centre of the first line box. The document's width is clipped to the viewport when the root has `overflow-x: hidden` or `clip`. | `capture-review` H1: 15 techniques, each `suspicious`; the 4 plain paragraphs stay `visible` |
| **H2** shadow-root text silently missing | Open shadow roots (and closed ones, via `chrome.dom.openOrClosedShadowRoot`) that hold their own text are counted in `coverage.shadowRootsSkipped`. A root that only slots light-DOM text is not counted, because that text is captured. | `capture-review` H2 (`shadowRootsSkipped = 2`, text absent, slotted text visible); `shadowRootsSkipped = 0` asserted on the honest page and the store |
| **H3** "Visa 4242 4242 4242 4242" leaked 12 digits | Card numbers are redacted first, then masked forms, then "ending in 1234". The last-4 pattern now refuses a group of 4 digits that continues into more digits. | `capture-pure`: 3 new card cases |
| **M1** IBAN, international phones, +tag emails | Added IBAN redaction (`[iban]`, 15 or more characters, country + check digits) and a number after a contact keyword in any national format. +tag emails were already covered and now have a test. | `capture-pure`: 6 new positive cases and 3 must-not-redact cases |
| **M2** percent-encoded email in the URL path | Each path segment is `decodeURIComponent`-ed, then redacted. Segments with 6 or more consecutive digits, or long token-like strings, become `[id]`. This applies to `sanitizedUrl` and to policy-link paths. | `capture-review` M2 (`/u/acct/[email]/orders/[id]/…`, link `/help/cancel/[email]/[id]`) |
| **M3** visible text inside a `visibility:hidden` wrapper was dropped | The walker now rejects a subtree only when it has no box (display / content-visibility). Each text node is decided by its own computed `visibility`. | `capture-review` M3 |
| **M4** main-thread jank under continuous mutation | At most one snapshot runs per interval. The interval is 1 s, doubles up to 3 s while rechecks find no semantic change, resets on a change, and is never less than 10× the last snapshot's cost. Mutations confined to the excluded demo UI are ignored. | `capture-review` M4: after 7 s of spinner churn there are 0 notices, and a real change is reported in 2779–2782 ms (bound: 4500 ms) |
| Glued sentences | A space is inserted when one run ends in `.!?;:` and the next starts with a letter (digits are never split, so `$9.` + `99` stays intact). `<br>` counts as a space. | `capture-review` separators |
| **L4** forbidden constructs | `CONTENT_FORBIDDEN` now also bans `import(`, `new Worker` / `SharedWorker`, `.submit(`, `requestSubmit`, `.click(`, `.dispatchEvent(`, `.focus(`, `scrollTo` and `scrollIntoView`. The build fails if `content.js` contains any of them, and the security spec scans for them. | `content-egress` bundle scan |
| Contract | `coverage.redactions` (total) and `coverage.shadowRootsSkipped` are filled. **`Snippet.controlId`** is attributed from DOM structure only. Rule 1: the text is inside a `<label>` whose control (`for=` or wrapping) is that control. Rule 2: the nearest ancestor that contains exactly **one** checkout control (radio, checkbox or select) on the page; the walk stops at `body`, `main` and `form`. A label belonging to another or unreported control, or an ancestor holding several controls, gives no attribution. | `capture-review` controlId; `capture-store` |

**Real store check (`tests/e2e/capture-store.spec.ts`).** This captures lane D's built `apps/web/dist/store` with the real extension at 1280 px and 600 px.
- All checkout text is `visible`. The only `suspicious` snippet is the screen-reader-only legend "Plan", which uses `clip-path: inset(50%)`; that is correct.
- The demo controls are excluded.
- Every radio's label and its price have that radio's `controlId`.
- "Order summary" is not attributed to any control.
- Observation: the "Extras" heading **is** attributed to the add-on checkbox, because its card contains exactly one control. That is structurally correct, but extraction should use `role` and not treat a heading as a price.

**Fail-closed trade-offs (real sites).** Text over a gradient or image background, inside a `filter`, `clip-path`, `mask` or blend container, or under a "stretched link" overlay or cookie banner will be `suspicious`. In that case the product shows less, rather than trusting text it cannot verify. Remaining limits:
- Occlusion is only checked for text inside the viewport (the content script never scrolls).
- Overlays with `pointer-events: none` are invisible to hit-testing.
- Shadow-root internals are counted, not traversed.

**Commands (after the merge, final code):**
```
$ pnpm install --frozen-lockfile                 → Done
$ npx tsc -p tsconfig.json --noEmit              → (no output)
$ npx eslint .                                   → (no output)
$ npx depcruise packages apps --config .dependency-cruiser.cjs
✔ no dependency violations found (147 modules, 425 dependencies cruised)
$ pnpm test:unit
 Test Files  32 passed (32)
      Tests  495 passed (495)
$ pnpm build
[content] …/dist/test/content.js (172141 bytes; demo-store origins: http://shop.sd-fixture.test)
[content] …/dist/control/content.js (172112 bytes; demo-store origins: none)
[build] RESULT: release BLOCKED — not a releasable build.   (owner Firebase config, unchanged)
$ node scripts/verify-release.mjs
verify:release — test: OK (18 files, tree sha256 84ccc795903b276f…)
$ npx playwright test --trace off                (all projects)
[observation] revision notice latency after 7 s of churn: 2782 ms
185 passed (2.0m)
```
After that run I added `capture-store.spec.ts` (2 tests, both passing). The final full run is recorded below.

**Final full run (all committed code, incl. capture-store):** `npx playwright test --trace off` → `187 passed (2.0m)`.
