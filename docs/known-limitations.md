# Known limitations

This list comes from [`STATUS.md`](STATUS.md) and the lane reports in [`lanes/`](lanes/) at the time of
writing. If anything here disagrees with STATUS, STATUS wins. "NOT RUN" means it has not been executed.
It does not mean it failed.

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
- **Packs are not loaded by the panel yet** (F23 IN_PROGRESS). The panel's "Public pack" lane is empty.
- **Clause mutation (F28) is PARTIAL.** A page change marks the result STALE and a re-check reads the
  new revision; this is proven end to end. STATUS does not yet show that each store mutation changes the
  outcome.
- **"Show on page" is not implemented** (F25). Evidence quotes are shown in the panel but not
  highlighted on the merchant page.
- **Not implemented:** "Untick add-on (preview)" (F32), the Evidence Hunter policy-link flow (F08), and
  several other features. See the feature table in STATUS.
- **Capture limits:** text hidden by an overlay is not detected. Contrast against background images or
  gradients, and `oklch()`/`color()` colours, count as unknown and pass. Shadow DOM and iframes are not
  traversed; shadow roots are counted as skipped coverage. The PII redactor is heuristic and
  over-redacts. Its address patterns are English-centric.
- **Store demo controls:** the content script skips the store's own demo-control panel only on store
  origins set at build time (`SD_DEMO_STORE_ORIGINS`, exact `https` origins) and on the test fixture
  origin. On a local dev server, that panel's text is captured with the page. The effect on results
  there is untested.

## Records and reminders

- **Records are kept in memory only.** The panel keeps receipts in memory and loses them when it closes.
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

## Release and hosting

- The release extension build is BLOCKED until the owner provides the public Firebase web config.
- Hosting is not deployed, so there is no hosted store or studio URL yet. The headers in `firebase.json`
  have been checked only syntactically ([ADR-0006](ADR/0006-hosting-headers.md)).
- The extension is not published on the Chrome Web Store.
- The hackathon rules text was not verified verbatim from the build container.
- `pnpm eval:real` is declared, but its script file is not in the repository at this commit.
