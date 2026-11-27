# F41 prominence rubric (measured-only slice)

**This is a heuristic measurement of how two pieces of text were presented. It is not a fairness
score, a legal judgement, or a claim about the merchant's intent.** Square Deal shows the
individual measurements and never combines them into one number, grade or verdict.

Scope: E tier, measured subset only. The N6 local cropped-image (vision) verdict described in
`docs/FEATURES.md` F41 is **not implemented and NOT RUN**: it needs real on-device multimodal
Gemini Nano (G0b) and an accepted `data:` image CSP ADR. No image is captured and no `data:` URL
is used.

## What is compared

A matched pair from the compiled offer (`prominencePair`, `packages/extract/src/prominence.ts`):

- **headline**: the first evidence reference of the selected option's *amount due today*
  (`dueNow`, observed or derived);
- **subordinate**: the first evidence reference of that option's *open-ended recurring (renewal)
  price* (`recurring`, observed or derived).

There is no pair when either fact is unknown, conflicting, alternative or not applicable, or when
both references are the same snippet. The panel then says so and compares nothing.

## Where the numbers come from

The content script's existing read-only capture walk (`apps/extension/src/content/collect.ts`)
records optional `Snippet.metrics` (`packages/domain/src/capture.ts`). It reuses the style parents,
text boxes and first-line boxes it already reads for the ADR-006 visibility verdict, and adds a few
`getComputedStyle` reads per text run's style parent (font size, transform/zoom, position, its
`::before`/`::after`, and its ancestors and their children up to the opaque background), memoised
per element. No DOM writes, no listeners, no extra geometry reads, no screenshots.

**Fail closed.** A snippet is often made of several text runs (e.g. a 9 px `<span>` inside a 32 px
paragraph). A metric is reported only when **every** run agrees on it; one run never stands for
the others.

| Metric | Source | Absent when |
|---|---|---|
| `fontPx` | computed `font-size`, identical in every run | runs differ; any element in a run's flattened chain has `transform`, `scale`, `rotate` or `zoom` ≠ 1; or a run's rendered first-line height ÷ font size is outside 0.9–2.0 (catches scaling the style chain does not show) |
| `color`, `background` | each run's text colour (or `-webkit-text-fill-color`) composited over the opaque composited background of its flattened ancestor chain, sRGB 8-bit, identical in every run | runs differ; a background image/gradient or unparseable colour; or, between the text and the opaque ancestor, a positioned (non-static) child of a chain element, a `::before`/`::after` with content and a background, or `mix-blend-mode` (other elements may paint the real backdrop, which the ancestor composite cannot see) |
| `opacity` | product of `opacity` over the flattened ancestor chain, identical in every run | runs differ; unreadable |
| `box` | union of the snippet's text boxes, document coordinates, integer CSS px | no text box with area; any run's chain is `position: fixed` or `sticky` |
| `inInitialViewport` | the box overlaps the rectangle from the document's top-left corner with the viewport size at capture time ("the first screen") | no box, or no viewport size |

A metric that cannot be established is **absent, never 0**. The backdrop rule is deliberately broad:
a positioned element anywhere among the children of the text's ancestors (up to the opaque
background) makes contrast "not measured" for that text, even when it would not overlap. Metrics are excluded from the
evidence ids and from the F19 semantic revision, so restyling a page does not mark a saved result
stale and a capture without metrics has exactly the pre-F41 revision.

## Components (each shown separately, each with an unknown state)

1. **Size ratio** = subordinate `fontPx` ÷ headline `fontPx`, 2 dp. Shown in words: "about the
   same size" (0.9–1.1), a simple fraction within ±0.03 (one-fifth, one-quarter, one-third, half,
   two-thirds, three-quarters), otherwise a percentage, or "N times the size" above 1.
   Unknown if either size is absent.
2. **Contrast** for each text: WCAG 2.x contrast ratio `(L1 + 0.05) / (L2 + 0.05)` with sRGB
   relative luminance (linear segment below 0.04045), 2 dp. Shown with the WCAG 2 AA reference
   (4.5:1 for normal-size text) as a reference point only. Opacity is **not** folded in; when it is
   below 1 it is reported separately. Unknown if either colour is absent.
3. **Vertical distance**: the gap in CSS px between the two boxes (subordinate below, above, or
   overlapping the headline). Unknown if either box is absent.
4. **First screen**: for each text, on it / outside it / not measured. "Outside" does not claim the
   user scrolled; it only says the box did not overlap the first screen.

The capture's own visibility verdict is carried through: if either text was `suspicious`, the
panel says Square Deal could not confirm it was clearly visible.

## Known limits

- Mixed-style snippets report no size/colour at all (fail closed), not an approximation.
- Font size is CSS px; transformed/zoomed text is not measured. Font family and weight still change
  apparent size and are not accounted for.
- Contrast does not account for opacity, text shadows, images behind text, or anti-aliasing.
- "First screen" uses the viewport size at capture time; other devices and window sizes differ.
- The capture never scrolls, so lazy-loaded or collapsed text is only measured as it was.
- Images, animation, colour-blindness simulation and the visual hierarchy of the whole page are not
  measured (the N6 vision part would be needed, and it is not implemented).

## Tests

- `packages/extract/test/prominence.test.ts`: ratios, WCAG reference values, unknowns, no score key.
- `packages/domain/test/snippet-metrics.test.ts`: schema bounds, strictness, absence not 0.
- `apps/extension/test/capture-metrics.test.ts`: revision and evidence ids unchanged by metrics.
- `apps/extension/test/prominence-panel.test.tsx`: panel copy, unknowns, stale note.
- `tests/e2e/prominence.spec.ts`: real Chromium, buried fixture vs honest equal control; zero
  mutations, no new listeners, zero egress (differential), axe clean; independent-review probes
  (`prominence-probe-*.html`: transform, zoom, mixed style, painted backdrop, fixed position, one
  snippet) must say "not measured" / "not compared separately".
