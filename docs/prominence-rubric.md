# F41 prominence rubric (measured-only slice)

**This is a heuristic measurement of how two pieces of text were presented, read from the page's
DECLARED styles. It is not a fairness score, a legal judgement, or a claim about the merchant's
intent, and it is not a measurement of pixels.** Square Deal shows the individual measurements and
never combines them into one number, grade or verdict.

Scope: E tier, measured subset only. The N6 local cropped-image (vision/pixel) verdict described in
`docs/FEATURES.md` F41 is **not built and NOT RUN**: it needs real on-device multimodal Gemini Nano
(G0b) and an accepted `data:` image CSP ADR. No image is captured and no `data:` URL is used.
The card states the picture check's availability explicitly (see "Picture check" below); the
measured rows are the same whatever the answer. The user-approved crop/preview/redaction pipeline is
**not built** (see Known limits).
**Adversarial CSS can make the rendered page differ from every figure below**; the fail-closed
rules catch the constructs listed, not all of them.

## What is compared

A matched pair from the compiled offer (`prominencePair`, `packages/extract/src/prominence.ts`):

- **headline**: the first evidence reference of the selected option's *amount due today*
  (`dueNow`, observed or derived);
- **subordinate**: the first evidence reference of that option's *open-ended recurring (renewal)
  price* (`recurring`, observed or derived).

There is no pair when either fact is unknown, conflicting, alternative or not applicable, or when
both references are the same snippet. The panel then says so and compares nothing.

## Where the numbers come from

The content script's read-only capture walk (`apps/extension/src/content/collect.ts`) records
optional `Snippet.metrics` (`packages/domain/src/capture.ts`) on the user-initiated capture only:
metrics are opt-in (`snapshot(…, { metrics: true })`), and revision rechecks, Show on page,
selection and the F32 action module snapshot without them. It reuses the style parents, text boxes and first-line
boxes it already reads for the ADR-006 visibility verdict and adds, memoised per element,
`getComputedStyle` reads of each text run's style parent, its pseudo-elements (`::before`,
`::after`, `::first-line`, `::first-letter`), its ancestors, those ancestors' children up to the
opaque background and, for table cells, the table's `col`/`colgroup`/row elements; plus one read of
`document.fonts` per capture (two passes over the same set: overrides, and web-font weights). Geometry: **no reads beyond the text boxes and first-line boxes (and
the visibility verdict's one hit-test per on-screen run) that capture already did before F41**. No
DOM writes, no listeners, no screenshots.

**Fail closed.** A snippet is often made of several text runs (e.g. a 9 px `<span>` inside a 32 px
paragraph). A metric is reported only when **every** run agrees on it; one run never stands for
the others.

| Metric | Source | Absent when |
|---|---|---|
| `fontPx` (shown as "CSS font size") | computed `font-size`, identical in every run | runs differ; any element in a run's flattened chain has `transform`, `scale`, `rotate` or `zoom` ≠ 1; a `::first-line`/`::first-letter` in the chain sets another size; any FontFace in `document.fonts` has `size-adjust` ≠ 100% or `ascent-override`/`descent-override` ≠ normal (all sizes on the page); or a run's rendered first-line height ÷ font size is outside 0.9–2.0; a run's computed `font-size-adjust` ≠ none, `font-variant-caps` ≠ normal (small caps) or `font-variant-position` ≠ normal (sub/superscript glyphs), since glyphs are then drawn at another size than `font-size`; a `::first-line`/`::first-letter` in the chain sets another font-weight, family, variation settings or font-size-adjust |
| `fontWeight` (shown as "Font weight the page's styles set") | computed numeric `font-weight` (1–1000), identical in every run; its own component, **never folded into the size ratio** | runs differ; not an integer; a run's computed `font-variation-settings` ≠ normal; `-webkit-text-stroke-width` > 0; a `::first-line`/`::first-letter` restyles the font; **any** FontFace in `document.fonts` is variable (a weight range such as `100 900`, or variation settings) or the set cannot be read (all weights on the page); the run's first family is a web font declared in `document.fonts` with **no loaded face of exactly that weight** (the browser synthesises or substitutes it, `font-synthesis`). A first family that is not a declared web font (a local/system font) is reported as declared: whether that font has the weight or the browser imitates it is not checked |
| `fontFamily` (shown as "Font family the page's styles name") | computed `font-family` list, whitespace-normalised, identical in every run | runs differ; a `::first-line`/`::first-letter` restyles the font; longer than 200 characters or not plain printable ASCII. Which family in the list was actually drawn is **not** known |
| `color`, `background` (shown as declared-style contrast) | each run's declared text colour (or `-webkit-text-fill-color`) composited over the declared opaque composited background of its flattened ancestor chain, sRGB 8-bit, identical in every run | runs differ; background image/gradient or unparseable colour; `::first-line`/`::first-letter` in the chain with another colour, fill or size; `backdrop-filter`; `background-clip`/`-webkit-background-clip` `text`; `text-decoration-line` ≠ none; `-webkit-text-stroke-width` > 0; `text-shadow`; an own `outline`; an `inset` box-shadow; a `display: contents` element with a background; an `inline` element with a background over a block-level descendant on the path; a table cell whose table has `col`/`colgroup`/`tr`/`tbody`/`thead`/`tfoot` backgrounds; between the text and the opaque ancestor, a positioned, box-shadowed, outlined or negatively-margined child of a chain element, a painted `::before`/`::after`, or `mix-blend-mode` |
| `opacity` | product of `opacity` over the flattened ancestor chain, identical in every run | runs differ; unreadable |
| `box` | union of the snippet's text boxes, document coordinates, integer CSS px | no text box with area; any run's chain is `position: fixed` or `sticky` |
| `inInitialViewport` | the box overlaps the rectangle from the document's top-left corner with the viewport size at capture time ("the first screen") | no box, or no viewport size |

A snippet made of more than 64 text runs gets no metrics at all (`MAX_METRIC_RUNS`, a cost bound),
and metrics are computed only for the at most 200 snippets the capture keeps. Measured cost (round 4
timing, 1280×720, real Chromium): the user capture of a fully measured 50k-node page of block
paragraphs is roughly +21–42% (about +200–400 ms) over fffb697; revision rechecks are unchanged.

**White-canvas assumption.** When no element from the text up has an opaque background, the
declared composite ends on an assumed white canvas. F41 uses that only when a light canvas is
positively established: the root's computed `color-scheme` is exactly `normal` or `light` **and** no
`<meta name="color-scheme">` content mentions `dark` (a meta can make the canvas dark while the root
still computes `normal`, e.g. `light dark` under `prefers-color-scheme: dark`). Otherwise, or if
the meta cannot be read, F41 contrast is "not measured" (coarse: `light dark` is "not measured" even
for a user who prefers light). The ADR-006 visibility verdict keeps the white-canvas assumption (see
`known-limitations.md`).

A metric that cannot be established is **absent, never 0**. Metrics are excluded from the evidence
ids and from the F19 semantic revision, so restyling a page does not mark a saved result stale and
a capture without metrics has exactly the pre-F41 revision. None of the F41 rules changes the
ADR-006 visibility verdict (review round 4: a round-3 verdict rule dropped visible qualifiers).

## Components (each shown separately, each with an unknown state)

1. **CSS font size** ratio = subordinate `fontPx` ÷ headline `fontPx`, 2 dp, "what the page's
   styles set". Shown in words: "about the same size" (0.9–1.1), a simple fraction within ±0.03
   (one-fifth, one-quarter, one-third, half, two-thirds, three-quarters), otherwise a percentage, or
   "N times the size" above 1. Unknown if either size is absent.
2. **Declared-style contrast** for each text, always under the label "Contrast between the text
   colour and background colour the page's styles set; what is actually drawn may differ (not
   checked)": the WCAG 2.x ratio `(L1 + 0.05) / (L2 + 0.05)` with sRGB relative luminance (linear
   segment below 0.04045), **truncated** (not rounded, no epsilon: float error can only err low) to
   2 dp so a ratio just under a reference such
   as 4.5:1 is never shown as 4.5:1, of the declared colours. Never called plain "contrast" and never
   claimed to be checked against the drawn page (round 3's hit-test was removed in round 4: it
   could not see outlines, decorations, strokes or click-through overlays, and cost too much).
   Shown with the WCAG 2 AA reference (4.5:1 for normal-size text) as a reference point only.
   Opacity is **not** folded in; when it is below 1 it is reported separately.
3. **Vertical distance**: the gap in CSS px between the two boxes (subordinate below, above, or
   overlapping the headline). Unknown if either box is absent.
4. **First screen**: for each text, on it / outside it / not measured. "Outside" does not claim the
   user scrolled; it only says the box did not overlap the first screen.

5. **Font weight** (declared): each text's numeric weight with its CSS keyword name (300 light,
   700 bold, …), a separate row that says it is not part of the size figure and that what is drawn
   may differ (not checked). Unknown if either weight is absent. No ratio and no combination.
6. **Font family** (declared): "the same list for both" or each list quoted; which installed font
   was drawn is not checked.

The capture's own visibility verdict is carried through: if either text was `suspicious`, the
panel says Square Deal could not confirm it was clearly visible.

## Picture check (availability only)

When the user opens the card, the panel asks `LanguageModel.availability()` once for image + English
text input (`packages/ai-local/src/preflight.ts` `checkImageCapability`): a capability guard only. No
model object, session, download, image or page content is involved, and nothing leaves the device.
`unavailable`, API missing, error, a rejected probe, or no local AI wiring show "Picture check
unavailable on this device. Only the measurements above are shown." `available`, `downloadable` and
`downloading` show "Picture check: not part of this version" (the N6 verdict is not built; for the
two download states "unavailable on this device" would be untrue). The measured rows are byte-identical in every state
(`apps/extension/test/prominence-panel.test.tsx`).

## Known limits

- **Declared styles only.** What is drawn can differ: a `pointer-events: none` overlay, a
  non-ancestor element painting under the text (negative z-index, absolute siblings deeper than one
  level), images, canvas, SVG filters and other constructs not listed above are not seen. The label
  says so on every figure.
- **Coarse fail-closed rules.** Positioned, shadowed, outlined or negatively-margined elements
  anywhere among the children of the text's ancestors (up to the opaque background), links with
  underlines, and any adjusted web font make contrast or size "not measured" even when they would
  not change what is drawn. On real pages this will often say "not measured".
- **Size scaling the checks miss.** `font-size-adjust`, small caps and sub/superscript glyph
  variants now make the size "not measured"; other non-transform scaling between about 0.78× and
  1.6× (e.g. `line-height` tuned to hide a size change) still passes the 0.9–2.0 line-height ratio
  rule. Fonts of the same CSS size can look larger or smaller (x-height differs by family): the
  declared weight and family are reported next to the size so a reader can see they differ, but
  neither is converted into an "apparent size".
- **Weight of local/system fonts is declared, not checked**: if the installed font lacks that weight
  the browser may imitate it (synthetic bold) or use the nearest weight. Web fonts are checked against
  `document.fonts` (see the table); a page that loads fonts in other ways (e.g. an `@import` the set
  does not list yet) is still read as declared.
- **No user-approved crop.** The crop/preview/redaction pipeline (crop to the two snippets, black out
  input/select/textarea/contenteditable/payment/personal fields, approval bound to the PNG's
  SHA-256, memory only) is not built. `chrome.tabs.captureVisibleTab` needs an `activeTab` grant (or
  `<all_urls>`); the e2e harness substitutes fixture-origin `host_permissions` for the toolbar-click
  grant, and the API refuses there ("Either the '<all_urls>' or 'activeTab' permission is
  required"), so it cannot be proved end-to-end without widening the test manifest; showing the
  preview also needs the image CSP decision above.
- Mixed-style snippets report no size/colour at all, not an approximation.
- "First screen" uses the viewport size at capture time; other devices and window sizes differ.
- The capture never scrolls, so lazy-loaded or collapsed text is only measured as it was.
- `::first-line`/`::first-letter` do not affect the ADR-006 verdict: near-invisible restyled text
  can still be read as visible (pre-existing limit, see `known-limitations.md`).

## Tests

- `packages/extract/test/prominence.test.ts`: ratios, WCAG reference values, truncation, unknowns, no score key.
- `packages/domain/test/snippet-metrics.test.ts`: schema bounds, strictness, absence not 0.
- `apps/extension/test/capture-metrics.test.ts` (jsdom, labelled fake oracle): revision and evidence
  ids unchanged by metrics; opt-in metrics; the collector-level rules (mixed runs, scaling flag,
  line ratio, pseudo-element size, font overrides, pinned, run cap). The colour fail-closed rules in
  `visibility.ts` are covered **only** by the real-Chromium probes below, except the white-canvas
  rule, which `apps/extension/test/visibility-canvas.test.ts` also covers (real oracle, faked
  computed styles).
- `apps/extension/test/prominence-panel.test.tsx`: panel copy, the declared-style label, opacity
  wording, unknowns, copy bans.
- `tests/e2e/prominence.spec.ts` (real Chromium): buried fixture vs honest equal control (zero
  mutations, no new listeners, zero egress, axe clean). Review probes: `prominence-probe-*.html`
  (round 2: scale, zoom, mixed, overlay, fixed, same, same2) have **no** per-probe controls (the
  buried/equal fixtures are the only measured references for them); `prominence-probe-b-*.html`
  (round 3) each have a `-control` page; `prominence-rf4-*.html` (round 4) share `rf4-control`, with
  `colbg-control` and `sizeadjustctl` for the table and font cases; `prominence-rf5-*.html` (round
  5, dark vs light color-scheme) are pairs; `prominence-xr5-{meta,metalightdark}.html` (round 6)
  have `-control` pages with `content="light"`. The round-4 regression pages `prominence-zfl-*.html` /
  `prominence-rf41h-*.html` must capture exactly like their unstyled control. Font weight/family
  and size-chain probes `prominence-f41w-*.html`: `weight` (bold 700 headline vs light 300 renewal,
  same CSS size: both weights measured, size "about the same"), `variable` (weight-range
  @font-face: no weight anywhere), `synth` (web font with only a 400 face declared 700: renewal
  weight not measured) with `synth-control` (a real 700 face: measured), `fvs`
  (font-variation-settings), `fsa` (font-size-adjust) and `smallcaps` (size not measured; weight
  still measured).
- `apps/extension/test/capture-metrics.test.ts` also covers the weight/family rules (variable,
  synthesised, unloaded and variation-set faces, mixed runs, pseudo-element restyles, family bounds)
  and the size-chain rules; `packages/ai-local/test/image-capability.test.ts` covers the picture-check
  probe (labelled CI fake LanguageModel: image input requested, every state mapped, no session, no fetch).
