# ADR-0009 — Draft grounding: a line allowlist over code-owned templates (F20/F37)

**Status:** Accepted (WP5, 27 Nov 2026). This is the "filter spec" that the 26 Nov status audit asked for under the number 0007. ADR-0007 took that number for pack trust, and another lane uses 0008 (hybrid fixture route), so this ADR takes 0009.

## Context
A Case File draft is a message the user may send to a merchant. It must never state a fact, date, amount or legal position that the saved evidence does not support. It must also never turn a disclosed renewal into an accusation.

Two kinds of draft exist:
- **Local panel draft** (`buildRequestDraft`, packages/records/src/draft.ts). This is fixed template text filled with formatted amounts and dates, original evidence quotes and two display labels. No model is involved, and nothing is sent.
- **Synthetic C3 review** (public studio, `apps/web/studio/src/CaseFile.tsx`). The model only chooses a code-owned template and points each slot at a payload fact id. The code then renders the text.

The first filter, `checkDraftGrounded`, was lexical only. After the facts and labels were removed, it rejected digits, banned words and links in what remained. A sentence with no digit and no banned word passed, for example "You never disclosed the renewal." The audit recorded this as an open F20 gap. Keyword blocklists have failed before in this repo. There are always more ways to phrase an accusation than a list can cover.

## Decision
`checkDraftGrounded(text, facts, lines = LOCAL_DRAFT_LINES)` is an **allowlist** and fails closed.

1. **Structure checks.** Labels must pass `labelUsable`. No fact or label may be empty or span lines. Text must be at most 8,000 characters and at most 64 lines, with no `\r`.
2. **Lexical layer (kept).** This is the earlier filter, now exported as `checkDraftLexical`. It is necessary but not sufficient.
3. **Line allowlist (new).** Each non-empty line must be **exactly** one template line. A template line is a sequence of fixed strings and slots:
   - A `fact` slot takes one *whole* entry of `facts.strings`: a formatted amount or date, or an original quote.
   - A `label` slot takes one *whole* label.
   - Labels never fill fact slots, and facts never fill label slots.
   - A quoted verbatim fact (`"<fact>"`) is also a template line. This covers the saved-terms quotes.
   - Matching backtracks over slot fillers. The inputs are small.

`LOCAL_DRAFT_LINES` lists every line `buildRequestDraft` can produce. These include the four charge phrasings × three outcome sentences, the frame lines and the question lines. The C3 path passes `C3_DRAFT_LINES`, which holds the C3 letter frame plus each C3 template body. That list is written out independently of the C3 renderer, so a renderer change that adds text is rejected rather than trusted.

### Review fixes (WP5 independent review)
- **Labels are names, never sentences (blocking).** `labelUsable` is an allowlist: letters, single spaces, `&`, `+`, and `-` or `'` between letters. A label may have at most 40 characters and 4 words, no edge spaces, and none of a closed set of statement words (pronouns, auxiliaries, negations such as "never" and "without"), digits, links or banned wording. An unusable merchant label becomes "this merchant". An unusable plan label selects the plan line that has no name. Label slots are positional: the `merchant` slot takes only `labels[0]` and the `plan` slot only `labels[1]`.
- **Lines are bound to the outcome and facts to their role (non-blocking).** `buildRequestDraft` records `facts.kind` (the computed reconciliation outcome) and `facts.typed` (each grounding string with its role: purchase_date, charge_amount, charge_date or quote). `checkDraftGrounded` then uses only `LOCAL_DRAFT_LINES_BY_KIND[kind]`, so a consistent draft cannot be edited into a "doesn't match" one. Each role slot takes only a fact of its role, so a charge-date slot cannot hold the purchase date and a quoted line holds only a saved quote. A typed fact that is not among the grounding strings is refused.

### Why whole lines, not a sentence splitter
A splitter must guess at "$9.99", "e.g.", "Inc." and quoted punctuation, and every wrong guess opens a gap. Matching whole lines against templates needs no splitter. Every sentence in an accepted line is, by construction, a sentence of a fixed template line, because:
- adding a sentence to a line makes that line unmatchable;
- splicing words into a line makes it unmatchable;
- paraphrasing a line makes it unmatchable.

A line made only of facts must use the quoted form.

### Consequences
- A user may *remove* template lines from a panel draft or reorder them, and the draft stays approvable, because every remaining line is still template text. A user may not *add* wording. To write their own message, the user writes it outside Square Deal.
- Approval (`approveDraft`, SHA-256 of the exact text) is offered only for text that passes the filter. Any edit invalidates it (`isApprovalCurrent`), and Copy is enabled only while the approval is current. This applies to the panel draft (F37) and to the C3 payload freeze in the studio.
- Adding a new template sentence means editing `LOCAL_DRAFT_LINES` in the same change. The tests pin both: every built draft must pass, and every literal must be free of digits and banned words.
- The check bounds what a draft can *say*. It does not make a draft true: the facts are saved observations and user reports, not authenticated merchant truth. Drafts are not legal advice and are never sent automatically.

## Tests
- `packages/records/test/draft.test.ts`, the "F20 sentence/line grounding" block. Accusations without digits are rejected, including "You never disclosed the renewal." and six paraphrases. The block also covers in-line appends, paraphrases, edited slot values, label/fact swaps, altered quotes, punctuation tricks, CR and multi-line facts, and size limits.
- `packages/records/test/draft.prop.ts`. A property checks that any inserted, appended or spliced line carrying a marker absent from all templates, facts and labels is rejected (400 runs). The oracle does not depend on the matcher.
- `apps/extension/test/panel-records.test.tsx` and `tests/e2e/panel-records.spec.ts`. These cover the panel flow: a consistent draft with an added false claim cannot be approved, and approve → frozen → edit → re-approve works.
- `apps/web/studio/test/casefile*.test.ts*`. These check that C3 drafts pass the filter with `C3_DRAFT_LINES`. They use the fake adapter, not real inference.
