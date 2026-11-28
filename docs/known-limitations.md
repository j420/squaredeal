# Known limitations

This list comes from [`STATUS.md`](STATUS.md) and the lane reports in [`lanes/`](lanes/) at the time of
writing. If anything here disagrees with STATUS, STATUS wins. "NOT RUN" means it has not been executed.
It does not mean it failed.

## Summary of what has not run

| Item | State |
|---|---|
| Real Gemini Nano (G0b, owner hardware) | **NOT RUN** |
| Real Firebase AI Logic cloud + App Check (G0c, owner project) | **IN_PROGRESS**: project, apps and App Check enforcement set up; a real in_cloud model response is **NOT RUN** |
| Release extension build (owner public Firebase web config, gitignored) | **BLOCKED** in clean worktrees (the config exists only in the main checkout); one passing `pnpm verify:release` recorded at 8f990b8 in the main checkout |
| Hosted deploy (Firebase Hosting) | **NOT RUN** |
| Desktop Chrome side-panel flow | **NOT RUN** |
| GitHub Actions CI | **NOT RUN** (configured only) |
| Studio Case File (C3) payloads to the cloud | **Not sent**: the real adapter refuses them (lead decision; owner approval needed) |
| Bundled policy pack | Synthetic developer-authored fixture (AI coding assistant), test build only, **not owner-reviewed** |

## Real AI runtime

- **Real Gemini Nano has not run.** The build container's Chromium reports
  `LanguageModel.availability() = unavailable`. G0b needs the owner's own hardware
  ([`owner-runbook-g0b.md`](owner-runbook-g0b.md)). Until then, every extension result shown in tests
  comes from the deterministic **rules-only** path. Nothing is claimed about the quality of model
  extraction.
- **Real cloud inference has not run.** G0c is IN_PROGRESS: the owner has decided ADR-0005 (option B)
  and created the Firebase project with AI Logic enabled. App Check enforcement is reported on (a
  synthetic request without an App Check token was rejected with HTTP 401 and never reached the model;
  studio registration not yet confirmed). The hosted deploy and a real `in_cloud` response are NOT RUN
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
- **Only a synthetic fixture pack is loaded** (F01, F23 PARTIAL). The test build bundles one pack: a
  developer-authored synthetic test fixture written with an AI coding assistant, not cloud output and
  **not owner-reviewed**. It loads as "bundled-unreviewed", so none of its results is definite, and its
  scope is the test harness's fictional shop origin only (nothing shows on other sites, including a
  local `localhost` store). Release and control builds ship no pack. No reviewed pack exists. The web preview bundles its own synthetic, unreviewed demo pack. A user-picked pack file (for example a studio export) can be imported into the panel or the preview, but it is always an unreviewed imported candidate held in memory. Accepted real cloud candidate tests (G0c) are NOT RUN.
- **Clause mutation (F28) is PARTIAL.** A page change marks the result STALE and a re-check reads the
  new revision; this is proven end to end. STATUS's real-store measurement records outcome changes for
  the *effective-time* and *access-clause* presets on trial A and an unchanged outcome for the
  *paraphrase* preset. The other presets are not recorded as outcome changes. Real Nano on mutated text
  is NOT RUN. **Renewal amount in a terms clause is not read** (known gap): a free edit that changes
  the clause to $5.00 is not modelled as a $5.00 renewal. The projection then becomes unknown (the
  unread amount means the page's "no minimum term / no cancellation fee" is no longer confirmed; earlier
  builds silently kept $119.88), and the crash check shows "Conflicts" (the budget conflict), never a definite pass; with *Remove the price* the renewal stays unknown ("Depends"). Reading the "Unless you cancel
  before then, …" clause was tried in wave 7 and reverted in review round 5, because it also exposed
  intro-limited or conditional prices ("$5.00/month for the first 3 months") as the indefinite renewal.
- Consent Replay (F14) is mounted in both the web preview and the extension panel (since 66f5e0a). Promise Tests (F03),
  My Subscriptions (F38) and the portfolio (F46) are now mounted in the panel; F38/F46 work over the
  in-memory record store only (no persistence).
- **Cross-merchant compare (F45)** exists only in the public studio, on fixed fictional synthetic
  offers. Comparing your own saved private offers in the extension is not built.
- **Blocked:** F44 and F47–F50 are BLOCKED on external approvals. Every other feature is PASS (F06, F07, F09, F12, F24, F31) or PARTIAL. F41 (Disclosure Score) is PARTIAL with only a measured-only slice (declared-style prominence measurements, no N6 vision); see the F41 section below. See the feature table in STATUS.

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
- **Promise Tests (F03):** only "cancel anytime" phrases from a small reviewed English list (for example
  "Cancel whenever you like") scoped to the selected plan are tested; other paraphrases are skipped, and
  any other word in the sentence outside a finite neutral list (including "contract required", "with a
  contract" or a date like "by the 15") makes the sentence untested. Region, audience or review words that fall **outside the built-in lists**
  still pass the scope check. In the web preview and the extension panel; on a local dev server the
  store's demo controls are read with the page, and the effect of that is untested.
- **Subscriptions/portfolio (F38/F46):** in-memory record store only; persistent storage is off until
  the F33 owner restart test.
- **Option search (F13):** "Switch to <option>" is offered only when the option list is complete and a
  plan is robust. Real captures never claim a complete option list, so on real pages the panel says it
  may not have seen every option and suggests no switch. When the engine's candidate cap is hit, the
  panel shows only the shown option's own search with a note naming the options not compared; there,
  "No plan works" becomes "Depends", and a working plan is worded "Matches for the option shown" (a
  scoped claim; coverage stays incomplete). Discount dependencies are typed but only fail closed:
  discount or promo wording, or an unknown/unmet condition, makes that option's prices unknown, so no
  plan with it is robust. **Complete-list switch advice is not supported:** the absence of other
  options cannot be proven from page text (plan cards without radios, amounts in words, other steps),
  so a capture never marks the option list complete (a positive completeness signal was tried in wave 7
  and dropped after review).
- **Cost of leaving early (F10) extraction — disabled for definite totals:** a minimum term or an
  early-exit fee read from page text is recorded as "stated on the page but not checked" (unknown) and
  is never used for a definite total. Three review rounds showed that a denylist / residual-token rule
  over free page text kept admitting riders it did not read, so the definite path was switched off
  (round-4 decision). Consequence: on any page with a minimum term or exit fee, including the fictional
  store's member-monthly-a, the panel shows "Depends" for in-term cancellation; the Reversibility Map
  still appears with unknown fee/term cells. The engine's own F10 arithmetic ($130 / $180 / $240 for a
  $20/month, 12-month term, 50%-of-remaining fee) is proven only with hand-built engine facts, not from
  extraction. "Billing starts today" wording is not read (round 5), so a no-trial plan's first charge
  date stays unknown.
- **Evidenced absence of a minimum term / exit fee (closed rule, rounds 7–8):** "There is no minimum
  term." / "There is no cancellation fee." count as not applicable only if EVERY visible sentence in the
  option's scope, in the page's add-on text and in any text whose controlId matches no radio or checkbox
  is one of: (a) the absence sentence itself, exactly;
  (b') a whole sentence matching a closed template in packages/extract/src/compile.ts (isRestatement)
  whose every slot equals an accepted value — the plan price line, "N-day free trial, then $X/month",
  "Your free N-day trial ends on <date>", "N days, ends <date>", "$X per year, first charge <date>", the
  store's renewal sentence and its paraphrase twin, "Due today $X" (accepted due now, or due now plus
  preselected add-ons), "<name>: $X today", the store's price list, the processing-hours wordings
  (bound to the accepted processing bound), a single-word plan label, an exact "Add <name> — $X/month"
  add-on label, the add-on hint "Billed today and every month until removed." (only with an accepted
  recurring add-on), and "Order date: <any well-formed date>". A plan label or add-on name in a template
  slot must be on the closed reviewed lists PLAN_LABELS / ADDON_NAMES (the fictional store's own names);
  any other label means the template does not match. No template with an amount counts from the first
  visible snippet, in any role, whose whole text is a section title naming cancellation, fees or charges
  (the context is never cleared by a later heading); (c) an exact entry of the reviewed allowlist in
  packages/extract/src/absence-allowlist.ts (the fictional store's banner, headings, product names,
  buttons, add-on labels "Extras"/"Optional.", "There are no other charges." and its own
  cancellation-timing wordings, none with an amount, number, duration or cost). Whether a rule cited a
  sentence is irrelevant. Any other sentence, whatever its words or language, leaves the absence
  unconfirmed and no total relies on it. Trade-off: fail-closed by construction — an honest page whose
  wording is not the fictional store's reviewed wording loses the evidenced absence and shows
  "Depends" where a fee or term matters. The renewal clause's own amount is still never read (F28 gap).
- **Consent Replay (F14):** in the web preview and the extension panel. The "could not be read, so it can't be compared" path is tested end to end in the real extension panel on a fictional fixture page where no plan is selected (tests/e2e/panel-consent-replay.spec.ts). The case of an add-on mentioned only in the page text is unit-tested only: the extractor proposes only checkbox add-ons, so the real panel never lists one. No score is given.
- **Honest View (F30):** a plain-language restatement is shown only when every word of every cited
  quote is accounted for; otherwise the quote alone is shown with a doubt line (on the store, the trial
  renewal and the meal-kit "Today's charge" rows are quote-only). The word lists are English only,
  add-on fields are not restated, and the on-device model explanation (N5) is not built.
- **Escape Hatch (F36):** rules only, on an exact English whole-sentence allowlist. Most real
  merchants' confirmation wording will read as unknown, and the panel then asks you which screen it
  is. A separate brand-name block on the page is not detected (the record's site binding still
  applies). Tested on the store's fictional 5-screen flow only. On-device classification (N7) is NOT
  RUN (G0b). STATUS records that one F36 test run was misreported as clean (1 failure at `ffff00b`); it
  was corrected and re-verified at `813c7a6`.
- **Case File (F37):** the studio view is synthetic only. The real cloud adapter refuses C3 payloads
  (lead decision: not widened without owner approval, because edited fields could carry personal
  data), so a real C3 review is NOT RUN (G0c). The local request draft in the panel is template-based.
- **Privacy meter (F39):** counts cover this panel only, for this session. The service worker and the
  content script are not counted. Source per run and approved semantic field bytes are not shown. Real
  Nano figures are NOT RUN (G0b).
- **Inference source badge (F40):** the "non-on-device result is discarded" path is proven with a
  mocked SDK only (logic tests, not inference). Real `on_device` metadata is NOT RUN (G0b).
- **Offline (F26, PARTIAL):** an offline re-check gives the same outcome rules-only, with zero
  page-text egress. The panel shows the pack's age (built date, valid until, or out of date), also
  while offline. There is no persisted pack cache, and going offline in the middle of a download is
  not tested end to end in real Chromium. Offline on
  real Nano is NOT RUN (G0b).
- **Disclosure Score (F41, PARTIAL in STATUS):** a measured-only slice (declared-style
  prominence measurements, rubric in [`prominence-rubric.md`](prominence-rubric.md)) exists; see the
  F41 section below. The image verdict part (N6) is not built: it needs real multimodal Nano (G0b)
  and a CSP decision.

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

### F41 prominence measurements (extension, measured-only slice; not a STATUS change)

See [`prominence-rubric.md`](prominence-rubric.md).

- **Declared styles only, never pixels.** Every contrast figure is labelled "contrast between the
  text colour and background colour the page's styles set; what is actually drawn may differ (not
  checked)", and every size is "CSS font size (what the page's styles set)". Adversarial CSS can make
  the rendered page differ (for example a `pointer-events: none` overlay, or a negative-z-index
  element that is not a direct child of the text's ancestors). The N6 vision/pixel check is **not
  built and NOT RUN**.
- **Coarse fail-closed rules.** Positioned, box-shadowed, outlined or negatively-margined children of
  the text's ancestors (up to the opaque background), text decorations (including link underlines),
  strokes, text shadows, `display: contents` or inline backgrounds, `background-clip: text`, table
  column/row backgrounds and `backdrop-filter` make contrast "not measured" even when nothing would
  change on screen. Any `@font-face` with `size-adjust`/`ascent-override`/`descent-override` makes
  every CSS font size on the page "not measured". On real pages these will often say "not measured".
- **Size scaling the checks miss.** `font-size-adjust` and other non-transform scaling between about
  0.78× and 1.6× pass the 0.9–2.0 line-height ratio rule. Font family and weight are not accounted
  for.
- A snippet made of more than 64 text runs (e.g. a long block of many inline elements) is not
  measured at all (cost bound).
- **White-canvas assumption.** With no opaque background on the chain, the declared composite
  assumes a white canvas. F41 says "not measured" unless a light canvas is positively established
  (root `color-scheme` exactly normal/light and no `<meta name="color-scheme">` mentioning dark);
  `light dark` is therefore "not measured" even for users who prefer light. The ADR-006 verdict still assumes white: on a dark-scheme page with a transparent
  root, light default text computes as < 2:1 and is 'suspicious' (grounds nothing; on such pages the
  check may read no amount at all). Not changed in the F41 slice.
- **Measured cost.** The user capture is roughly +21–42% (about +200–400 ms) on a fully measured
  50k-node page of block paragraphs (real Chromium, 1280×720, vs fffb697); revision rechecks are
  unchanged (they never compute metrics).

### ADR-006 visibility verdict and qualifiers (pre-existing, found in the F41 review)

- **Dropping suspicious text can make an outcome more definite.** A rendered run the verdict marks
  'suspicious' (e.g. a qualifier in < 2:1 colour, `<span style="color:#f4f4f4">for the first year
  only</span>` inside a visible price sentence) is split off its block and never grounds a fact. The
  remaining visible text "Try 7 days free, then $119.88 per year" then compiles to an *observed*
  renewal price, while the same sentence with the qualifier visible compiles to *unknown* ("renewal
  price not stated"). **Fixed by ADR-0010** (next section): possibly-hidden text in the same block
  as, or directly next to, cited text now makes those facts unknown.
- `::first-line` / `::first-letter` restyling does not change the verdict: near-invisible restyled
  text can be read as visible. A round-3 attempt to flag it split visible qualifiers off (the
  problem above) and was reverted in round 4.

### Possibly-hidden text on the page (ADR-0010 v3)

Text the visibility check marks as possibly hidden is never used as evidence. Since ADR-0010 v3 it also makes the **whole
page** unreliable. One possibly-hidden run anywhere on the page is enough, if it has a letter or a digit and is not exactly
one of a small reviewed list of accessibility phrases. That list covers skip links, "opens in a new tab", "external link",
menu, close and search button names, "loading" and "required". When that happens:
- every definite fact becomes unknown;
- the panel says "Can't rely on …: text that may be hidden is on this page";
- no definite result is shown.

This is deliberately fail-closed:
- **Real merchant pages with any other visually-hidden text show "Depends".** That includes an `.sr-only` heading, a hidden
  footnote, a low-contrast label, or a link the verdict flags. The rule cannot tell them from a hidden qualifier, and the
  allowlist is not widened for text that only "looks benign".
  - The fictional store's hidden-injection scenario (`trial-annual-i`) shows "Depends", not "Conflicts".
- The count covers the whole page before the capture limits (200 snippets, 40 possibly-hidden ones), so dropping the hidden
  text cannot hide it.
- An Evidence Hunter selection from a page that holds counted hidden text is not used ("Text that may be hidden is on that
  page …").
- Hidden text without a letter or a digit (`★`, `—`, `·`) does not count.
- **Coverage gaps fail closed too (v3.1).** Page text the capture does not read makes the page unreliable in the same way,
  with "Can't rely on …: some text on this page couldn't be read":
  - text in a contenteditable element (only checked for presence, never read);
  - SVG `<text>`/`<title>` and MathML;
  - text in a shadow root (web component);
  - `::before`/`::after` generated text, including CSS counters;
  - the value of a read-only or disabled field (only checked for presence, never read);
  - the alt text of a broken image.

  Many real pages use some of these, so they show "Depends". Decorative SVG icons, icon-font glyphs and empty alt text do
  not count.
- **v3.2 also counts:**
  - the merchant default of an editable text field or textarea (only checked for presence; never what you typed, and
    personal-data fields such as email, phone or password are never tested on any channel. A page that copies typed text
    into the field's value attribute can make a typed word count for presence, which only changes the local result);
  - `display:contents` and empty editable hosts' generated text, and CSS `quotes`;
  - `<foreignObject>` and `<object>` fallback text;
  - text clipped to a box smaller than its font size;
  - button-like input labels, image-input alt and placeholders.
- **An incomplete capture is never definite.** A page cut by the capture limits (200 snippets / 40 possibly-hidden ones),
  or with an iframe holding content (same-origin, srcdoc or cross-origin), reads "Can't rely on …: some text on this page
  couldn't be read". Large real pages therefore often show "Depends".
- **Coverage boundary (final).** Results are based only on the page text Square Deal reads and the channels it counts
  (ADR-0010 v3.2, "Coverage boundary"). Text drawn by canvas or images, fonts that map glyphs to other characters,
  `::marker`/list markers, tooltips, text that appears only on hover or after interaction, content added after the check,
  and any rendering channel not listed are not seen. A qualifier hidden there can still leave a definite result. There
  will be no further adversarial rounds on DOM coverage.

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
  synthetic cloud review step (C3) exists only as the studio's synthetic Case File view; the real cloud
  adapter refuses C3 sends, and a real C3 run is NOT RUN (see Case File above).
- An Escape Hatch event is your own report of what a screen said, added only when you click. It is
  not a confirmation from the merchant.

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

- Release extension build: the owner's public Firebase web config is in a gitignored local file in the main checkout, and one release build passed there at 8f990b8 (`pnpm verify:release` exit 0). Clean worktrees do not have that file, so the release build reports BLOCKED there, including in the latest verification.
- Hosting is not deployed, so there is no hosted store, preview or studio URL yet. The headers in `firebase.json`
  have been checked only syntactically ([ADR-0006](ADR/0006-hosting-headers.md)).
- The extension is not published on the Chrome Web Store.
- **Store-policy approval for packs has NOT been requested or obtained (F23).** Chrome Web Store review of
  the pack import (a user-picked JSON data file of public-policy facts and finite test scenarios, parsed
  by bundled code; no remote code, commands, selectors or URLs) is a separate step that has not happened.
  Running the H build with "Load unpacked" is a developer install for evaluation; it is **not** a store
  listing and is not a claim that the store would approve pack import. The release build ships no pack
  (the fixture pack is test-build only, [ADR-0007](ADR/0007-pack-trust-and-provenance.md)), and an imported
  pack is always an unreviewed candidate held in memory for one panel session. Before any store release
  the owner must obtain that policy review (or bundle reviewed packs with the release instead of import),
  as IMPLEMENTATION_PLAN.md requires ("H load-unpacked prototype and commercial store approval are
  separate claims").
- The official rules were read on 27 Nov 2026 from the Devpost rules page. The judging criteria, quoted
  from them (Stage Two, equally weighted, each scored 1 to 5): "Technological Implementation: How well
  is the project built, and how effectively does it use Firebase AI Logic hybrid inference as part of
  the solution?" "Design: Does the project deliver a complete, coherent product experience, not just a
  technical proof of concept?" "Potential Impact: Does the project make a credible, specific case for
  solving a real problem for a real audience, and does the solution address it based on what's
  demonstrated?" "Quality of the Idea: Is this a creative, non-obvious use of Firebase AI Logic, and
  does the team show genuine understanding of the problem space?" The submission-readiness gaps against
  these rules are in [`audits/submission-readiness-2026-11-27.md`](audits/submission-readiness-2026-11-27.md),
  and the item-by-item checklist is in [`submission-draft.md`](submission-draft.md#submission-checklist).
  **[OWNER: re-read the official rules on submission day and confirm compliance.]**
- `pnpm eval:real` runs no model; it prints the owner-run procedures for G0b and G0c.
