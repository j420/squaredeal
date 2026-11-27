# ADR-0010 — Possibly-hidden text on the page (v3; addendum to the ADR-006 visibility verdict)

**Status:** Accepted, v3 (27 Nov 2026). It supersedes v1 (adjacency at block and snippet level) and v2 (the run-sequence
neighbour rule). Addendum to the visibility verdict that code comments call "ADR-006"
(`apps/extension/src/content/visibility.ts`, `docs/lanes/capture-report.md` §1). That verdict was never written up as its
own file, and `0006` is now hosting headers. `0008` is the D1 hybrid fixture route and `0009` is draft grounding, so this
addendum takes `0010`. The file name is kept so that links stay valid.

## Problem
The visibility verdict marks rendered but imperceptible text `suspicious`, for example contrast below 2:1. Downstream code may
never ground a fact on it, and that rule stays. But extraction used to **drop** suspicious text and read the visible remainder
on its own. Dropping a qualifier can make an outcome **more** definite:

| Price block | Renewal fact before this ADR |
|---|---|
| `Try 7 days free, then $119.88 per year for the first year only.` (all visible) | `unknown`: "renewal price not stated" (qualifier clause) |
| `Try 7 days free, then $119.88 per year` + `<span style="color:#f4f4f4">for the first year only.</span>` | **`observed` $119.88/year** |

Near-invisible text is exactly where a merchant would put a qualifier. CLAUDE.md requires that incomplete data never produces
definite assurance.

## Decision (v3): a page-level, fail-closed rule
Every adjacency rule leaked. Each review found a new layout that put a hidden qualifier "next to" a price without the rule
seeing it:
- a footnote mark or a short lead-in word in front of it;
- digits only;
- CSS `order` or absolute positioning;
- a link duplicate;
- nesting.

v3 therefore stops asking **where** the hidden text is.

1. **Capture (read-only, before the caps).** `apps/extension/src/content/collect.ts` counts every possibly-hidden rendered
   text run that **counts**. Possibly-hidden means the ADR-006 verdict `suspicious`. A run counts when
   `countsAsHiddenText` (in `packages/domain/src/hidden-text.ts`) is true. That function normalises the text first: NFKC,
   lower case, whitespace collapsed, and leading and trailing punctuation, symbols and brackets trimmed. The text then
   counts if it contains a letter or a digit and is not **exactly** one of `BENIGN_HIDDEN_PHRASES`.
   - Accessible names that exist only as `aria-label` are counted too.
   - The count covers the whole page before the bounded selection, so the caps can drop the hidden text but never its count.
   - It is recorded as `coverage.hiddenWordedRuns` (an integer from 1 to 100000). The field is present only when the count
     is greater than 0, so pages without such text give byte-identical captures and revisions
     (`tests/e2e/capture-no-hidden-identical.spec.ts`: 64 pages against digests recorded on f75f9b8).
   - The per-snippet linkage of v1 and v2 (`Snippet.block`, `Snippet.nearHidden`, `coverage.possiblyHiddenRuns`) is
     **removed** from the contract and the capture. The same goes for `content/hidden-runs.ts` and the snippet-level
     fallback. The page rule subsumes all of them, and none of them was needed for soundness any more.
   - `collect.ts` still makes no DOM writes, and `visibility.ts` is unchanged.
2. **Extraction (pure).** `packages/extract/src/hidden-adjacency.ts`:
   - It computes `hidden = max(coverage.hiddenWordedRuns ?? 0, the number of suspicious snippets present that count)`.
     Taking the max means a missing, understated or forged coverage field cannot hide suspicious snippets that are
     actually in the capture.
   - If `hidden > 0`, `compileOffer` turns **every** fact that is `observed`, `derived`, `not_applicable` or `alternatives`
     into `unknown`, with `HIDDEN_NEXT_TO_CITED_REASON` ("possibly hidden text on this page"). `conflict` and `unknown`
     stay as they are.
   - `unsupported` gains `hidden_text_next_to_cited_text`, so no definite outcome (SUPPORTED) can be produced.
   - F03 promise extraction skips every snippet with the reason `hidden`.
   - Both the rules path and the model path go through `compileOffer`.
   - The F42 scan keeps its specific reason, `hidden_text_near_price`.
3. **Evidence Hunter (F08).** The selection's own page is snapshotted while the selection is read, so the content script
   knows that page's count. If it is greater than 0, the selection result carries `hiddenOnPage: true`. The panel then adds
   the finding `hidden_text` ("Text that may be hidden is on that page, so Square Deal can't rely on what it says."), and
   the selection is **not used**. It is never applied as definite. This closes the pre-existing bypass in which hidden
   text in the selected sentence's paragraph was dropped, making the result more definite than its visible twin.
4. **Copy** (`packages/ui/src/view-model.ts`, `promise-view.ts`). Such an unknown reads "Can't rely on …: text that may be
   hidden is on this page". It is never shown as "Not stated on the page". The headline is "Depends on something we can't
   rely on: text that may be hidden is on this page". The places are the same as before: chips, the plain-language view,
   the crash/exit/lab headline, "Before you pay", and the promise tests.
5. **Unchanged.** Suspicious text is still never positive evidence (`checkCite`), and it is still never sent to N1.

## The allowlist and why it exists
`BENIGN_HIDDEN_PHRASES` is one reviewed, frozen constant. It holds exactly:
- `skip to main content`, `skip to content`, `skip navigation` (skip links);
- `opens in a new tab`, `opens in a new window`, `external link` (link hints);
- `menu`, `close`, `open menu`, `close menu`, `search` (button names);
- `loading` (status);
- `required` (form field marker).

Why these phrases are allowed:
- Real pages hide them for screen readers on almost every site.
- None of them can change what a price, a renewal or a cancellation term means.

How the match works:
- The whole normalised text must match. `(Opens in a new tab)` passes. `opens in a new tab yearly`, `close 2` and
  `first year search` do not (tests: `packages/extract/test/hidden-adjacency.test.ts` "allowlist", and the e2e pair
  `hv-benign` / `hv-benign-plus`).
- There are no prefixes, patterns or per-site entries.
- Changing the list needs a review under this ADR.

The fixture store needs no word on the list. Its only possibly-hidden run on every scenario was the visually-hidden
`<legend>Plan</legend>` of the plan radio group. That legend was removed: the fieldset is now named by its visible heading,
"Choose your plan" (`aria-labelledby`). "Plan" is not allowlisted, because a single word that names a plan could qualify a
term.

## Over-triggering (accepted, fail-closed)
**A real merchant page with ANY non-benign visually-hidden text shows "Depends", and every fact on it reads "Can't rely on".
This is deliberate.** For example:
- an `.sr-only` heading;
- a hidden price-per-unit note;
- a decorative hidden label;
- a hidden footnote;
- a cookie-banner remnant;
- text the verdict flags only because of low contrast.

The rule cannot tell those from a hidden qualifier, and an allowlist that grows by "looks benign" would reopen every
bypass. The fixture `rvc-vis-nav.html` is an example. The real verdict flags one visible-looking nav link ("Help topic 14"),
and the page is therefore unreliable as a whole (`tests/e2e/panel-hidden-page.spec.ts`).

## Known limits
- **It is not a definition of honesty.** An allowlisted phrase can still sit next to a price. It cannot qualify the price by
  its own wording, so that is accepted.
- **Letter-free and digit-free hidden text** (`★`, `—`, `·`, `•`) does not count.
- Text the capture never reads cannot be counted: shadow-root internals, iframes, `::before`/`::after`, `visibility:hidden`
  text and `title` tooltips. Wider capture coverage is a separate follow-up.
- Evidence Hunter judges the selection's own page by the same rule. A help page with any counted hidden text cannot
  supply evidence.
- The cancel-step classifier is not covered by this addendum. It already returns `unknown` on any hidden text.

## History (v1, v2)
- **c0d828c (confirmation review).** Three block-structure patches: a symbol-only mixed block counts as hidden, a hidden
  edge run reaches outside its block, and the linkage spreads per block. A union with a run-level chain over wholly
  hidden blocks was added.
- **a161f85 (confirmation review, BLOCKING).** Three more bypasses, each with a definite ✕ on the panel:
  - a hidden span ending a nested `<p>` right before the parent's price text (`hr-nestfwd.html`);
  - a hidden span in the parent right after a nested price `<p>` (`hr-childafter.html`);
  - a footnote mark `¹`/`†` as the only visible part of a mixed block. `\p{N}` matched U+00B9, so it counted as a word
    (`hr-footdigit*.html`).

  Instead of a third round of block patches, the neighbour logic was **replaced** by the single run-sequence rule above.

  Removed from the capture:
  - the snippet-level chain (`chainC`);
  - the block-key run chain over "wholly hidden worded blocks";
  - the edge-of-mixed-block rule;
  - the per-block spreading of flags.

  Why they could go: every snippet's text is made of page runs, so the rule sees each of their neighbours directly, at
  run level and in true document order:
  - a wholly hidden block is a sequence of suspicious runs;
  - a hidden edge run is a suspicious run next to the outside text;
  - a symbol-only or footnote-only visible part is transparent;
  - a nested child is just a run between the parent's runs.

  Chunks of one block hold the same runs, so they are flagged together. Only aria-label-only names and policy-link
  duplicates were seen by the old chain and not by the new rule. Neither is page text, so neither may qualify a
  neighbour. `block` is kept as an extra trigger.

- **cfaa4f0 (v2 review, BLOCKING).** Six more findings:
  - (a) a letter footnote mark (`ᵃ`, `<sup>a</sup>`) or a short word ("Terms", "Note") in front of the hidden qualifier;
  - (b) a digits-only hidden qualifier (`× 2`). This was a regression in v2;
  - (c) CSS `order` or absolute position;
  - (d) a forged `possiblyHiddenRuns` marker that disabled the fallback;
  - (e) a policy-link duplicate that was never flagged;
  - (f) Evidence Hunter dropping hidden text in the selection's paragraph.

  Each of these fails with a definite result at cfaa4f0. v3 replaces adjacency with the page rule above and fixes all six.
  (d) is closed by the max with the snippets present and by the schema minimum of 1.

## Proof
- `packages/extract/test/hidden-adjacency.test.ts`:
  - the page rule, wherever the qualifier sits;
  - every definite fact becomes unknown;
  - what counts (digits, `ᵃ`, short words) and what does not (symbol-only text);
  - every allowlisted phrase alone, and with one extra word;
  - the max with the snippets present;
  - the schema bounds;
  - promises.
- `packages/extract/test/hidden-adjacency.prop.ts`:
  - adding suspicious snippets anywhere never makes a fact more definite, and a counted one leaves no definite fact at all;
  - hiding the tail of any visible snippet, with the caps simulated, is never more definite than showing it;
  - random pages.
- `tests/e2e/panel-hidden-page.spec.ts`. Every hidden page has a visible control:
  - the v2 bypasses: `hv-*` (supa, sup, terms, note, hidnum, plusdigits, flexorder, abs, plink, plink2, benign-plus);
  - every earlier case: `hr-*`, `hq-*`, `plink-*`, `rvc-*` and the repro page.
- `tests/e2e/panel-hidden-qualifier.spec.ts`: the repro, the visible control, the honest baseline and the caps.
- `tests/e2e/evidence-hunter.spec.ts`: the hidden and visible help-page pair. Neither is applied.
- `tests/e2e/capture-store.spec.ts`: the fixture store has no possibly-hidden text.
- `tests/e2e/capture-no-hidden-identical.spec.ts`: hidden-free pages are byte-identical.
