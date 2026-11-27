# ADR-0012 — F19 observation scope: left pages, address changes, and when watching stops

**Status:** Accepted (27 Nov 2026, WP8b). Feature F19 (Continuous Commitment Verification), with F08 (Evidence Hunter).
Closes the three blocker-`none` F19 clauses in `docs/audits/partial-triage-2026-11-27.md`.

## Context
The content script is injected only on a user click. After a successful capture it watches the page (debounced
MutationObserver + `change` listener) and sends `sd.revisionChanged` notices; on `pagehide` it sends a domain-separated
`pageLeftRevision`. Three gaps remained:

1. **Finished result after reload/back.** The panel drops page-left notices in phase `ready`/`stale` on purpose: F08's
   Evidence Hunter has the user open another page of the site *in the same tab* while the checkout result stays usable. But
   the new document has no content script, so nothing watches the checkout any more, and the panel still said
   `Read: <title>` as if the result were current.
2. **URL-only SPA navigation.** `history.pushState`/`replaceState` or same-document back/forward with an identical DOM
   changed neither the semantic revision (which excludes the URL) nor fired any listener.
3. **Unheard observation.** After the panel was closed the observer kept snapshotting until `pagehide`; send failures were
   swallowed.

## Decision
1. **Kept is not current.** The panel classifies notices with `revisionNoticeAction` (pure): a page-left notice for the
   accepted revision is `forward` while a check is in flight (interrupted, unchanged), `mark_unobserved` in `ready`/`stale`,
   `drop` otherwise. `PanelController.markUnobserved()` sets `unobserved: true` on the kept result without bumping the run,
   so the F08 hunt keeps working, and the flag survives intent changes and hunt selections. Only a fresh `check()` resets
   it. The UI then:
   - replaces `Read: <title>` with a stale-tone status: "You left the page this was read from (<title>), so it is no longer
     being watched. Changes made there since are not seen. Check it again before relying on the result.";
   - puts a qualifier ("Not being watched: this result is for the page as it was when it was read. It may have changed
     since.") directly *before* the crash-test card, so no verdict word ("Matches", "No conflict") is shown without it;
   - withdraws "Show on page" (nothing on the new document answers for that revision). Disarm was already revision-gated.
   We do **not** mark the result STALE. That would block the F08 cross-page hunt, which the controller allows only while
   the result is not STALE.
2. **Address changes are changes.** While observing, the content script also listens (read-only) to `popstate` and,
   feature-detected, the Navigation API's `navigatesuccess` (which also sees `pushState`, which fires no `popstate`). On any
   recheck it compares the address **without the fragment** with the captured one, locally. If the semantic revision is
   unchanged but the address moved, it sends `urlChangedRevision(lastRevision, n)`: SHA-256 over
   `"sd.urlChanged\0" + lastRevision + "\0" + n`, with `n` a per-document counter that is never reset. The URL itself is
   never hashed or sent. The value is domain-separated from snapshot and page-left revisions and fresh per change. It can
   never equal a capture revision, so the panel forwards it like a real change and the result goes **STALE** (fail closed).
   - **Fragment-only changes are ignored.** In-page anchors (`#terms`) change neither the document nor its text. Hash
     routers that change visible content are already caught by the MutationObserver as semantic changes. `hashchange` is
     therefore not observed, which avoids a snapshot on every anchor click.
   - **SPA hop vs F08.** A same-origin SPA hop to an FAQ route with *different* text was already STALE (semantic change),
     and a URL-only hop is now STALE too. Both block the F08 cross-page hunt on SPA sites, because there is no `pagehide`
     to tell "the user went to read the policy" from "the checkout changed". We keep this fail-closed behaviour: an SPA hop
     cannot be shown not to have changed the plan state. The user re-checks the checkout. Listed as a known limit; not
     resolved here.
3. **Stop when unheard.** Every notice goes through `notify()`. If `chrome.runtime.sendMessage` rejects (no receiving end:
   no panel or harness page is open), the content script calls `stopObserving()` and forgets the captured revision and
   address. It observes nothing more, even if a listener comes back, until the next user-initiated capture. A capture
   epoch stops a late rejection from cancelling a newer capture's observation. Observation never starts before a successful
   capture.

## Consequences / limits
- No new permission, no new message type (`sd.revisionChanged` only), no network I/O, no navigation, no persistence. The
  listeners are read-only and removed in `stopObserving()`.
- If the user switches the panel to a different tab while the old tab stays open, that tab's observer keeps running (its
  notices are ignored by the orchestrator) until `pagehide` or until the panel closes. Not fixed here.
- After a reload or cross-document navigation the panel cannot see changes on the new document. That is exactly what the
  "no longer being watched" wording says.
- A Navigation-API-less browser still catches `pushState` when it is accompanied by any DOM mutation, or on the next
  `popstate`. A pure URL-only `pushState` there goes unobserved. The extension targets current Chrome, which has the API.

## Tests (real Chromium unless stated)
- `apps/extension/test/page-left.test.ts` — `urlChangedRevision` domain separation, freshness, no URL input, bad counters.
- `apps/extension/test/page-left-filter.test.ts` — `revisionNoticeAction` per phase.
- `apps/extension/test/controller.test.ts` — `markUnobserved` keeps phase, verdict and hunt; `check()` resets; no-op idle; STALE stays STALE.
- `packages/ui/test/unwatched.test.tsx` (jsdom) — capture-line copy; the qualifier precedes the crash-test card.
- `tests/e2e/nav-stale.spec.ts` — goto and reload after a finished check show "no longer being watched" (not STALE, no
  "Show on page"); a re-check clears it; `pushState` with an identical DOM → STALE; fragment-only change → still current.
- `tests/e2e/observe-scope.spec.ts` — `pushState`/back notices with an identical DOM; same-address and fragment changes
  send nothing; zero notices before a capture; observation stops once no extension page listens, and resumes only on a
  new capture.
- `tests/e2e/evidence-attacks.spec.ts` — F08 attack suite updated: after the checkout tab navigates, the kept verdict is
  byte-identical apart from the withdrawn "Show on page" buttons.
