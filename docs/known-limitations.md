# Known limitations

This list comes from [`STATUS.md`](STATUS.md) and the lane reports in [`lanes/`](lanes/) at the time of
writing. If anything here disagrees with STATUS, STATUS wins. "NOT RUN" means it has not been executed.
It does not mean it failed.

## Summary of what has not run

| Item | State |
|---|---|
| Real Gemini Nano (G0b, owner hardware) | **NOT RUN** |
| Real Firebase AI Logic cloud + App Check (G0c, owner project) | **NOT RUN** |
| Release extension build (owner public Firebase web config) | **BLOCKED** |
| Hosted deploy (Firebase Hosting) | **NOT RUN** |
| Desktop Chrome side-panel flow | **NOT RUN** |
| GitHub Actions CI | **NOT RUN** (configured only) |

## Real AI runtime

- **Real Gemini Nano has not run.** The build container's Chromium reports
  `LanguageModel.availability() = unavailable`. G0b needs the owner's own hardware
  ([`owner-runbook-g0b.md`](owner-runbook-g0b.md)). Until then, every extension result shown in tests
  comes from the deterministic **rules-only** path. Nothing is claimed about the quality of model
  extraction.
- **Real cloud inference has not run.** G0c is BLOCKED on the owner's billing/App Check decision
  ([ADR-0005](ADR/0005-billing-and-app-check.md)) and on a Firebase project
  ([`owner-runbook-g0c.md`](owner-runbook-g0c.md)). The studio's C1/C2 flow, the validator and pack
  building are tested only with labelled fake generators.
- The pinned cloud model id (`gemini-3.5-flash-lite`) is flagged unverified in code
  (`CLOUD_MODEL_VERIFIED = false`). Whether that model accepts the JSON Schema keywords the studio emits
  is also unverified.
- Whether Chrome's on-device `responseConstraint` accepts the N1 extraction schema is NOT RUN. The
  6000-character N1 input budget has not been measured against the real model quota.
- Real model runs vary. Per ADR-018 in [`REVIEW_AND_PLAN.md`](REVIEW_AND_PLAN.md), real-model acceptance
  is reported as k/N over N = 5 runs. No such figures exist yet.
- The model is available only on desktop Chrome with supported hardware. The current figures in
  `owner-runbook-g0b.md` could not be verified from the build container. `chrome://on-device-internals`
  on the device is authoritative.

## Scope of support (H release)

- English text, US dollars and UTC only. The intent form takes USD only. Non-English pages are not supported.
- The supported pages are the **fictional test store** and synthetic fixtures. Reading real merchant
  sites is experimental and read-only. Unsupported layouts, cross-origin frames, undisclosed fees and
  inaccessible terms stay "unknown".
- Extraction covers a narrow set of offer shapes. Examples: trials with one renewal interval, intro
  prices, bounded cancellation processing, access retention, and explicit "no other charges / no
  minimum term / no cancellation fee" sentences. Refunds, proration and multi-document evidence are not
  extracted. Many scheduled price changes are flagged unsupported or unknown.
- The studio has only two scenario templates: `cancel_timing` and `access_retention`. Other offer types
  (for example meal-box commitments) get no cloud candidates. The comparison then honestly shows 0.
- The studio's keyword re-derivation is strict and English-only. It rejects some true paraphrases on
  purpose. A review found 10 cases where it wrongly accepted a contradiction; they were fixed with
  regression tests. No keyword method can prove there are no false acceptances.

## Extension

- **Side-panel path not covered by automated tests.** Playwright cannot open a Chrome side panel. The
  end-to-end tests open the panel as a full tab and simulate the `activeTab` grant with host permissions
  for the fictional fixture origin. The real toolbar-click → side panel → `activeTab` flow has to be
  checked manually in desktop Chrome. That check is NOT RUN.
- **Packs are not loaded by the panel yet** (F23 PARTIAL). The panel and the web preview pass no pack,
  and no reviewed bundled pack exists, so cloud candidate tests are never run against your intent (F01).
- **Clause mutation (F28) is PARTIAL.** A page change marks the result STALE and a re-check reads the
  new revision; this is proven end to end. STATUS's real-store measurement records outcome changes for
  the *effective-time* and *access-clause* presets on trial A and an unchanged outcome for the
  *paraphrase* preset. The other presets are not recorded as outcome changes. Real Nano on mutated text
  is NOT RUN.
- **"Show on page" is not implemented** (F25). Evidence quotes are shown in the panel but not
  highlighted on the merchant page.
- **Not mounted in the extension panel:** Promise Tests (F03, web preview only), the subscriptions
  ledger (F38) and the commitment portfolio (F46). F38/F46 are pure logic with unit/property tests and a
  jsdom-tested component; they have no real-browser run.
- **Cross-merchant compare (F45)** exists only in the public studio, on fixed fictional synthetic
  offers. Comparing your own saved private offers in the extension is not built.
- **Not started or blocked:** F14, F36, F41 are NOT_STARTED; F44, F47–F50 are BLOCKED on external
  approvals. F13, F19, F21, F26 are IN_PROGRESS. See the feature table in STATUS.

### Documented residuals of the PARTIAL H slices

- **Evidence Hunter (F08):** text in `title=` tooltips and emoji badges is not read, and scope text
  outside the read window around a selection is refused as "context cut". It over-refuses by design;
  every refusal explains itself. Text in images, CSS-generated text and text on CSS-painted images
  make a selection unreadable. The N1 on-device model assist is NOT RUN (G0b).
- **Drift Watch (F34, F16):** compares **page text only**: the saved renewal amount and billing period
  for the same plan against the current page. Other-plan and multi-plan clauses, word or integer
  amounts, decimal commas, split or multiplied charges, seasons, instalments and per-seat prices come
  out *unresolved*. Email and receipt sources (F49) are not started, and the ad/confirmation comparison
  (F16 E scope) is not started.
- **Disarm (F32):** one optional checkbox, on the fictional demo store only (build-time origin plus
  `/store/`). Changes made only through the CSSOM (for example `insertRule`) are not seen by the page
  diff. The page-diff check relies on the fictional store's line pattern (an add-on as one contiguous
  block of lines, only the order total allowed to change amount), and the "optional" classifier is
  heuristic. It never clicks Buy and never submits.
- **Promise Tests (F03):** only exact "cancel anytime" phrases scoped to the selected plan are tested;
  paraphrases are skipped. Region, audience or review words that fall **outside the built-in lists**
  still pass the scope check. Web preview only.
- **Subscriptions/portfolio (F38/F46):** see above; persistent storage is off.

- **Capture limits:** text hidden by an overlay is not detected. Contrast against background images or
  gradients, and `oklch()`/`color()` colours, count as unknown and pass. Shadow DOM and iframes are not
  traversed; shadow roots are counted as skipped coverage. The PII redactor is heuristic and
  over-redacts. Its address patterns are English-centric.
- **Store demo controls:** the content script skips the store's own demo-control panel only on store
  origins set at build time (`SD_DEMO_STORE_ORIGINS`, exact `https` origins) and on the test fixture
  origin. On a local dev server, that panel's text is captured with the page. The effect on results
  there is untested.

### F25 "Show on page" (extension)

- Showing a quote sets the page's own text selection and scrolls it. The merchant page can observe
  that (`selectionchange`, scroll position), so it can learn which clause you looked at. It also
  replaces any text you had selected on that page.
- It refuses while your cursor is in a form field on the page (to keep your caret), and it refuses a
  quote that is not exactly once in the page's visible text, or not on word boundaries of the saved
  text (some quotes the capture glued across inline elements are therefore not shown).
- If the capture was truncated, uniqueness is only checked over the text that was read.
- Not exercised in Chrome's side panel (Playwright opens the panel as a tab).

- **Content-script robustness to future browser changes.** The Show on page, own-selection and selection
  code looks up browser property getters only when used and fails safe (refuses that one action) if one is
  missing. The capture core's DOM helpers (`apps/extension/src/content/dom.ts`) still resolve standard,
  long-stable getters such as `tagName` when the content script loads; a future browser that removed one
  would stop the content script from loading, so capture would fail closed (the panel reports that it
  couldn't read the page) rather than misread it.

## Records and reminders

- **Records are kept in memory only** (`EphemeralRecordStore` in the panel). The panel keeps receipts in
  memory and loses them when it closes.
  Encrypted on-device storage (AES-GCM with AAD and a hash chain) is implemented. It passed a restart and
  tamper test in Playwright's Chromium, but it stays **off** until a restart test on the owner's desktop
  Chrome passes (NOT RUN).
- The encrypted store does not protect against code running in the extension origin. It also does not
  protect against a coordinated rollback of the whole database, or against plaintext metadata such as
  record counts and sizes ([`lanes/records-report.md`](lanes/records-report.md) §6).
- A record is the user's own observation of the page, not a confirmation from the merchant. Charges and
  cancellations are entered by the user ("I saw a charge" etc.). Nothing is read from email or bank data.
- STATUS lists several review fixes as in flight: zone-unknown reminders, correction chains and
  drafts (G4).
- The merchant request draft is local and template-based. The user copies and sends it themselves. The
  synthetic cloud drafting step (C3) is NOT STARTED.

## Privacy testing blind spots

From [`privacy-threat-model.md`](privacy-threat-model.md):

- The harness does not observe DNS lookups, QUIC/DoH, or the TLS payload to Chrome's own baseline host
  (`accounts.google.com`). Plain-HTTP bodies sent in separate segments after the headers may be missed.
- `location.*` assignment cannot be intercepted at runtime. It is controlled only by lint and review.
- Out of scope: a compromised device or profile, other extensions with host access, and Chrome's own
  model download, update and sign-in traffic.
- GitHub Actions CI is configured but was not executed from the build container. The recorded results
  come from runs in that container.

## Test reliability

- An intermittent browser failure seen at `93fee2d` was traced to three tests, each root-caused and
  fixed (see the F03 row in `docs/STATUS.md`). One was a real product race in the panel: a chosen
  cancellation time that the clock overtook made the check show "Can't check". It is fixed with
  regression tests. The other two were test-timing bugs (a key press before the store's first render,
  and a tab lookup by exact URL after the store rewrote its URL fragment). The suite has been
  verified under CPU load after the fixes; a residual flake on very slow machines cannot be ruled out.

## Release and hosting

- The release extension build is BLOCKED until the owner provides the public Firebase web config.
- Hosting is not deployed, so there is no hosted store, preview or studio URL yet. The headers in `firebase.json`
  have been checked only syntactically ([ADR-0006](ADR/0006-hosting-headers.md)).
- The extension is not published on the Chrome Web Store.
- The hackathon rules text was not verified verbatim from the build container.
  **[OWNER: verify the current official rules and confirm compliance.]**
- `pnpm eval:real` runs no model; it prints the owner-run procedures for G0b and G0c.
