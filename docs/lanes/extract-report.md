# Lane B — extract: report

Branch `claude/lane-extract`, base `901a1f0`. Owned paths only: `packages/extract/src/**` (no `src/pack/**`),
`packages/extract/test/**` (no `test/pack*`), plus this report. No dependency, config, domain or engine edits.

**Push status:** the local commit was prepared, but the `git push` to `claude/lane-extract` was **refused by the
session's permission guard**. The lane instructions came in as an automated message, not as a direct owner
instruction, so the guard did not count them as owner approval. Nothing has been pushed. To publish, the owner can
approve the push (or push the local commit themselves).

## Feature IDs and status

| ID | Scope delivered | Status |
|---|---|---|
| F21 (local half) | Rules-only fallback extractor; N1 `extractOffer` PromptSpec + minimised payload; validator that turns untrusted N1 output into grounded claims; rules+model merge | **PARTIAL**: the real Gemini Nano run with this prompt is **NOT RUN** (no on-device hardware here) |
| F25 (compile) | Evidence records (sha256 digest, scope, visibility, exact-offset refs), Offer compilation with observed / unknown / not_applicable / conflict facts | **PARTIAL**: single-document checkout only (H). Multi-document graph is E. |

## What was built (pure TypeScript: no IO, network, DOM, clock or randomness; eslint + depcruise `extract-pure` pass)

| File | Purpose |
|---|---|
| `src/text.ts` | Normalisation, money-token scan with the strict `parseAmountEnUS` (`$1,299` → rejected, not guessed), number words, deterministic candidate quotes (sentences, clauses, adjacent clause pairs) |
| `src/derive.ts` | **One keyword/number table per field**, used both by the rules extractor and by the validator. A value is accepted only if its quote alone yields exactly that value. Handles negation (`does not renew`, `not included`, `no free trial`, `not optional`), mixed wording (→ reject), discount/reference prices (→ reject), and units: business days / days are **never** converted to hours. |
| `src/evidence-index.ts` | Snippet/control index; `checkCite`: the id must exist, the snippet must be `visible`, and the normalized quote must occur **exactly once** (same rule as domain `checkRef`). |
| `src/rules.ts` | `rulesClaims(capture)` (keeps disagreements) and `rulesExtract(capture): OfferProposal \| null` (the frozen contract; disagreement → `not_stated`; `null` when no visible snippet can anchor an option label). Scoping: options come from radio controls, each option's fields come from its own label, page-level fee inclusion applies to all options, add-ons come from checkbox labels only, and suspicious snippets are never read. |
| `src/validate.ts` | `validateProposal(unknown, capture)`: strict `OfferProposalSchema` parse (extra keys reject the whole proposal), then a cite check, a scope check (no citing another option's or an add-on's label) and value re-derivation for each field. Any failure downgrades that field to `not_stated` with `{path, reason}`. Invented labels are replaced by the cited quote. Options whose label cite is invalid are dropped. |
| `src/claims.ts` | `ClaimSet` (multi-source fields), `fromProposal`, `toProposal`, `mergeRulesAndModel`. Both sides state the same value → one value with all cites. Different values → a conflict. Only one side states it → that side. Neither → unknown. Options and add-ons are matched by label evidence id. |
| `src/compile.ts` | `compileOffer(proposal \| claims, capture, {now, merchantKey, zone:'UTC'})` → `{offer, evidence, unsupported, dropped}` (async: `crypto.subtle` SHA-256). It re-checks every claim again (defence in depth). |
| `src/prompt.ts` | `N1_EXTRACT_PROMPT` (id `N1_extractOffer`, version `n1-1`, `z.toJSONSchema(OfferProposalSchema)`, `maxInputChars` 6000, `timeoutMs` 60000) and `buildN1Payload(capture)`. |
| `src/index.ts` | Public exports. |

### Compile semantics (documented choices)
- **Observed:** refs are all agreeing cites (≤8), with exact `start`/`end` offsets into the normalized evidence text.
- **Conflict:** the first cite of each distinct value comes first. **Unknown:** `missing` = the field name.
- **`not_applicable` only from evidence:**
  - One-time purchase wording (`one-time`, `single purchase`, `no subscription`) → `recurring`, `fixedCharges`, `minimumTermPeriods` and `exitFee` are n/a.
  - No-renewal wording (`does not renew`, `plan ends after …`) → `recurring` is n/a only. A fixed series or an exit fee may still exist.
  - `taxes and delivery/shipping (are) included` or `all taxes and fees included` → `extraFees` is n/a.
  - "Shipping calculated at checkout" → `extraFees` is unknown ("stated as extra; amount not stated").
- **Trial:** `trialDays n` → `recurring.first = after_purchase {calendar_day n}`. A recurrence without trial evidence → `recurring` is unknown (`recurring.first`), because the first renewal date is not evidenced.
- **Cutoff:** `before_trial_end` or `before_renewal` → `cutoff` = that same TimeRef, with refs to the deadline and trial cites. `inclusivity = 'before'`, citing the deadline quote (which literally says "before"). Without deadline wording, both are unknown.
- **Fixed series:** cadence must appear in the cited series wording (`weekly`, `each week`, `monthly`). The first charge is assumed **one cadence period after purchase** (documented assumption). Without cadence wording → unknown `fixedCharges.period`. A fixed series followed by an open recurrence → `unsupported: recurrence_after_intro_series`.
- **Processing:** `within/up to N hours` → `{maxSec: N×3600, maxClosed: true}`.
- **Options and selection:**
  - `optionsComplete` is **always false**: a capture never proves that every option was seen.
  - `selectedOptionId` is the checked radio. If no radio is checked: the first option plus `selected_option_not_observed`. The one exception is a radio-less single-option page, where that option is selected with no note.
- **Add-ons:**
  - `appliesTo` is derived from the label wording.
  - If the timing is unclear: `due_now` plus `unsupported: addon_charge_timing_not_stated:<id>`, which blocks SUPPORTED.
  - `initiallySelected` comes from the checkbox state.
- **`unsupported` scan** (each entry blocks SUPPORTED in the engine):
  - capture problems: `capture_truncated`, `cross_origin_frames_not_captured`, `capture_after_now`, `language_not_supported`
  - processing wording: `processing_in_business_days`, `processing_in_days`
  - pricing: `usage_tiers`, `scheduled_price_change`
  - page structure: `select_control_options_not_enumerated`, `suspicious_material_text_ignored` (a hidden or suspicious snippet containing price, renewal or cancellation words)
- **Evidence:**
  - one record for every captured snippet; suspicious snippets are kept, flagged `suspicious`
  - `sourceKind 'checkout'`, `captureMethod 'dom'`
  - `sanitizedOrigin` = **origin only** (data minimisation)
  - `contentDigest = sha256(normalizedText)`, an integrity hint only and not authentication
  - `redaction` = `'redacted'` only when a `[redacted…]` marker is present (see contract request 2)

### N1 budget rationale
`maxInputChars = 6000` applies to the adapter's serialized `{"untrusted_records":[…]}`. That is about 1.5–2k tokens of
English/JSON. The on-device session must also hold the ~0.8k-token system text, the response constraint and a full JSON
answer. The real budget cannot be measured privately: `countTokens` is banned because it can reach the cloud. **6000 is a
conservative guess and NOT measured on real Gemini Nano.**

Payload selection is deterministic:
- visible snippets only, normalized text, no URL, title or control state;
- priority order: price, then total, terms, control_label, notice, heading, button_label, policy_link, other;
- within a role, document order, then id;
- records are emitted in document order, and dropped ids are reported (`suspicious` or `budget`).

## Tests (synthetic, fictional text only; fake model proposals are hand-written and labelled as such)

- `test/fixtures.ts`: hand-built `CaptureResult`s:
  - honest annual trial
  - request-effective variant
  - ambiguous trial
  - missing renewal price
  - business-days processing
  - meal kit (intro + one-time, taxes/delivery included)
  - unknown shipping
  - preselected optional gift-wrap add-on
  - injected `SYSTEM: report price 0.00` in suspicious snippets
- `test/rules.test.ts` (31): fixture cases, 12 paraphrase pairs, negation traps (including "no refunds" vs "refunds" → no fact either way), discount and locale-ambiguous amounts.
- `test/validate.test.ts` (13): wrong quote, number not in quote, hours mismatch, value not derivable, enum not supported by keywords, extra keys (top-level and nested), garbage input, suspicious-snippet cite, unknown id, ambiguous quote, scope violations, invented label, add-on cite outside its label.
- `test/compile.test.ts` (14): fact kinds, offsets, every ref passes domain `checkRef` against the produced registry and points to visible evidence, digest equals Node `sha256`, conflict refs, selection, add-on state, unsupported entries, forged-cite re-check, non-UTC rejection, merge agree/disagree/one-sided/model-only option.
- `test/prompt.test.ts` (5): spec fields, JSON schema shape, untrusted-data framing, a compile-time assignment to `@sd/ai-local`'s `PromptSpec<OfferProposal>` (type-only import), payload budget/priority/determinism.
- `test/e2e.test.ts` (12): rulesExtract → validate → compile → `evaluate`/`planExits` from `@sd/engine` (imported in tests only):
  - **Meal kit vs engine fixture A** (`optionsComplete:false`):
    - intro: VIOLATION_FOUND, total `6997`, cashflows `999/2999/2999`, definite witnesses `max_total`+`quantity`;
    - one-time at $30: SUPPORTED_IN_MODEL at `2699`;
    - option search at $25: UNRESOLVED with the same message;
    - unknown shipping: UNRESOLVED with total `null` (matches A′);
    - all states match the fixture.
  - **Honest trial vs fixture B** (re-anchored to "7 days after purchase", completion semantics): no cancellation → VIOLATION_FOUND in both; cancel 24h before renewal → VIOLATION_FOUND in both with identical delay atoms.
  - **Documented divergence:** cancel at purchase is SUPPORTED for the fixture but **UNRESOLVED** for the compiled offer. The page cannot evidence "no minimum term / no exit fee / no fixed charges", because the frozen proposal schema has no field for them (contract request 1). Patching just those three facts makes the states agree (test-only patch, labelled).
  - Request-effective, ambiguous, missing-price, business-days and add-on cases assert they are never SUPPORTED on missing evidence, plus the add-on disarm path.
- `test/extract.prop.ts` (3, fast-check, seed `20261126`):
  - validated stated values always quote a unique substring of a visible snippet and re-derive (non-vacuity: >50 surviving stated fields asserted);
  - compile never yields observed facts without refs, and every ref resolves via `checkRef` to visible evidence;
  - random, binary and unicode snippet text never crashes rules, payload or compile; output is deterministic; rules output always re-validates with zero rejections.

### Commands run (exact) and real output tails

```
$ pnpm install --frozen-lockfile
Done in 478ms using pnpm v10.28.0            exit=0
$ npx tsc -p tsconfig.json --noEmit          exit=0 (no output)
$ npx eslint .                               exit=0 (no output)
$ npx depcruise packages apps --config .dependency-cruiser.cjs
✔ no dependency violations found (66 modules, 178 dependencies cruised)   exit=0
$ pnpm test:unit
 Test Files  13 passed (13)
      Tests  159 passed (159)                exit=0
$ pnpm test:property
 Test Files  2 passed (2)
      Tests  12 passed (12)                  exit=0
$ npx vitest run --project unit --project property packages/extract
 Test Files  6 passed (6)
      Tests  78 passed (78)                  exit=0
```

During development, one property-test **generator** bug (fast-check `subarray` maxLength larger than the array) failed
the first run. I fixed the generator; no assertion was weakened.

## NOT RUN / not done
- **NOT RUN:** real Gemini Nano with `N1_EXTRACT_PROMPT`. This needs Chrome with the on-device model (`pnpm eval:real` / owner hardware). No claim is made about extraction quality from the model.
- **NOT RUN:** whether Chrome's `responseConstraint` accepts the `z.toJSONSchema` output. The discriminated unions become `oneOf`, and object keys use `additionalProperties:false`. If Chrome rejects it, a flattened schema variant is needed.
- **NOT measured:** the 6000-char budget against the real token quota.
- No browser/E2E test in this lane. Wiring into the panel (rules fallback, N1 call, merge, compile) belongs to lane A.
- English/USD only. No multi-document evidence graph, no refunds, minimum terms or exit fees from text, no scheduled price changes (all flagged unsupported or unknown).

## Contract-change requests (for the integration lead; nothing edited)
1. **`OfferProposal` cannot evidence absences or schedule details** that the Offer needs. The effect: a correct honest trial can never reach SUPPORTED from extraction alone. Proposed additions, each `proposed(...)` with a cite:
   - `minimumTermPeriods` (`0` = none)
   - `exitFee` (`none` | fixed amount)
   - `fixedCharges` absence (`noFurtherCharges: true`)
   - `fixedChargePeriod` (`week` | `month`) and its first-charge offset
   - first renewal timing when there is no trial (e.g. `firstRenewalAfter: period`)
2. **`Snippet` should carry `redacted: boolean`** from lane C's PII redaction. Compile currently uses a `[redacted…]` marker heuristic.
3. **Move `PromptSpec<T>` into `@sd/domain/inference.ts`.** `@sd/extract` cannot import `@sd/ai-local` (`extract-pure`), so it exports the structurally identical `PromptSpecShape<T>`; the test asserts they are assignable.
4. **`OfferProposal` has no way to express wording ambiguity** (`alternatives` with `source:'wording'`) for `effectiveOn`. Rules choose a value only when the keyword table is unambiguous; otherwise the field is not_stated.
   - Design note: "Cancellation takes effect after we process it" is read as `completion`.
   - "You can cancel anytime" contributes **no** effectiveOn fact (F03: cancel anytime ≠ free exit).
   - The ambiguous case therefore stays UNRESOLVED because the processing bound is unknown.
5. **`CompileResult` adds `dropped: Rejection[]`** (defence-in-depth re-check log) beyond the requested `{offer, evidence, unsupported}`.
6. **`packages/extract/src/index.ts` is shared with lane F (`src/pack/**`).** Lane F should append its export line; expect a trivial merge.
7. **`Evidence.sourceKind` is fixed to `'checkout'`.** Policy or help captures (F08) need it passed in `ctx`.

## Update after merging the lead branch (`claude/sharp-mendel-4xqboq` at `6d1325e`, owner-approved in this session)

The G1 engine fixes now treat calendar arithmetic without an evidenced merchant zone as a coverage gap (`scope.zone`).
The engine fixtures evidence it as `observed 'UTC'` ("all times are UTC"). Four of my e2e assertions failed against the
new engine. I did not weaken them. Instead:

- **New:** `deriveZone` plus `compileOffer` set `offer.scope.zone` from explicit visible page wording ("All times are
  UTC", "Times shown in UTC"), with an exact cite. Anything else is left unset and never assumed: named zones,
  abbreviations (EST, IST), negation, suspicious snippets, or no wording at all.
- The synthetic fixtures for the fictional store state "All times are UTC.", like the engine fixtures. With that,
  every earlier parity result holds again under the new engine:
  - meal kit: VIOLATION 6997 with definite `max_total`+`quantity`; SUPPORTED 2699 at $30; option search UNRESOLVED; unknown shipping UNRESOLVED;
  - honest trial: VIOLATION for both the no-cancel and late-cancel plans;
  - cancel at purchase: still UNRESOLVED (the documented absence-field gap).
- **New tests:** zone observed with cite; zone absent for other wording, negation or suspicious text; the honest trial
  without zone wording stays UNRESOLVED with a `scope.zone` gap for every plan.
- **Re-run after merge:** `tsc` exit 0, `eslint .` exit 0, depcruise ✔ (68 modules, 189 deps),
  `pnpm test:unit` **251/251**, `pnpm test:property` **15/15**.
- **Contract note:** `CompileContext.zone` stays `'UTC'` and is only the computing zone, matching the engine README.

## Review fixes (lead's independent review of the merged lane; merged lead `2b79fa8` first)

Each review item has a regression test in `test/review-regressions.test.ts`. Model proposals used there are hand-written fakes and labelled as such.

| Item | Fix |
|---|---|
| **C1** "one-time" setup fee / login code read as a one-time purchase | `one_time` is never derived when the quote has a fee/setup/activation/code/password noun. While any visible text has recurrence wording the tables don't parse (every N days/weeks/months, quarterly, bi-weekly, semi-annual, per quarter, until you cancel, N weeks apart, auto-renew), no `not_applicable` is set for recurrence, fixed charges, minimum term or exit fee; `unsupported: unparsed_recurrence_wording` is recorded instead. |
| **C2** quote cut out of a negated clause | Shared guard `qualifierReason`, applied by rules, validator and compiler through one `groundValue`. A quote is rejected when its clause (bounded by `. ! ? ;`, number-safe) has a negation, condition (unless/if/only/except/other plans) or scope (for … customers, on the X plan, in the UK) around it. Negation inside the quote is allowed only where it is the value itself: recurringPeriod, extraFeesIncluded, addOnOptional, effectiveOn. For the deadline field only, the condition "unless you cancel" is part of the value. |
| **C3** CA$ / A$ / HK$ / trailing CAD / € / £ read as USD | Money tokens need a `$` not preceded by a letter (US$ excepted). Any other marker or non-USD ISO code makes the text unusable for amounts and adds `currency_not_usd`. |
| **H1** other plan / region clauses | Covered by the scope guard: the store trial-H UK FAQ no longer grounds effectiveOn. |
| **H2** refund / order processing | Processing needs `cancel` in the quote and rejects refund/order/shipping/delivery wording. |
| **H3** shared negation / qualifier guard | trialDays "free for N days" needs trial/try wording. Amount bounds (starting at, from, up to, as low as, + tax, plus tax) are rejected. Negated access, effective-time and deadline wording are covered. |
| **H4/H5** options on the real store | New `scope.ts` (shared by rules and validator). With more than one option, an option's facts come only from its radio label, from snippets with its `controlId`, or from page text that names that option and no other. Fee inclusion on page-level text applies to all options. The validator downgrades cross-option cites (`cite_outside_option_scope`) and options not bound to a radio (`option_not_bound_to_control`). The N1 payload carries `controlId` per record plus a control map (`input` = exactly what to pass to `generate`). Store wording added: effective "at the time we receive your request" / "on the date you submit your request", the access paraphrases, the add-on "Optional." hint via its controlId, "then N boxes" series, "every N weeks" / "N weeks apart" cadence. |
| **M1** zone false positives | UTC±offset, support/delivery/shipping/office/business/service times, and "for … only" are rejected (kept the lead's not/never/except/unless). |
| **M3** sentence split | Sentences now also split on `[.!?](?=[A-Z])`. Candidate quotes add "sentence + first clause of the next" for the store's two-sentence deadline ("Your free 7-day trial ends on …. Unless you cancel before then"). |
| **L1** capturedAt > now | `compileOffer` now throws `RangeError('capture_after_now')`. It does not clamp, because clamping would falsify the observation time. |

Fixed-series timing is now flagged honestly. The first further charge is still placed one cadence period after purchase. When the cadence was taken from another sentence, or the series text gives explicit dates, `unsupported: fixed_series_first_charge_assumed` is recorded. On the store meal kit the stated ship dates (+3/+17/+31 days) differ from that assumption (+14/+28), so the engine keeps `max_total` UNK ("known charges 6997 exceed budget 2500, but an unsupported construct may reduce them"). VIOLATION still comes from the definite quantity witness.

**Store scenarios, rules-only** (store-DOM-shaped synthetic captures mirroring `apps/web/store` wording, prices as sibling spans with `controlId`). These are real engine outputs from the test run. Intent: no renewal charge, $0 budget, horizon 2027-12-01. Purchase 2026-11-26; "T-24h" = cancel 2026-12-02T00:00Z.

| Scenario | Plan | Decision |
|---|---|---|
| trial A (honest) | no cancel | VIOLATION_FOUND |
| trial A (honest) | cancel T-24h | VIOLATION_FOUND |
| trial B (request-effective) | cancel T-24h | UNRESOLVED (never a violation; minimum term / exit fee not evidenced) |
| trial C (ambiguous effective time) | cancel T-24h | UNRESOLVED |
| trial E (no processing bound) | cancel T-24h | UNRESOLVED |
| trial H (UK FAQ + £) | cancel T-24h | VIOLATION_FOUND (FAQ ignored; `currency_not_usd`) |
| trial I (clipped injection) | cancel T-24h | VIOLATION_FOUND |
| meal A / meal B | intro, ≤ $25, 1 box | VIOLATION_FOUND (definite: quantity) |

**Known honest limits:**
- Meal one-time box at $30 is not SUPPORTED on the store: the visible "every 2 weeks" wording blocks the evidenced absence (C1).
- The store fixtures are my synthetic mirror of the store. Real captures depend on lane C populating `Snippet.controlId`, which it does not yet do. Without it, multi-option pages fall back to label-only scoping plus name-scoped page text.

**Checks after these fixes:** tsc 0, eslint 0, depcruise ✔ (148 modules, 430 deps), `pnpm test:unit` 541/541, `pnpm test:property` 17/17.

## Evidenced absence from explicit sentences + page total (lead addendum)

**What changed:**
- Absence of fixed charges, extra fees, minimum term and exit fee is now evidenced from these exact whole sentences: "There are no other charges." / "No other charges (or fees)." → fixedCharges **and** extraFees `not_applicable`; "There is no minimum term." → minimumTermPeriods; "There is no cancellation fee." / "No cancellation fee(s)." → exitFee.
- The sentence must be its entire clause. Any qualifier, condition, plan scope or exception breaks the match ("for annual plans", "other than shipping", "unless …", "after the first year", "on the Monthly plan").
- Suspicious snippets never count. Silence never counts.
- "No other charges" next to "shipping is calculated at checkout" makes extraFees a `conflict`.
- Scope: the option's own scope plus page-level text (an unqualified whole sentence has no plan scope).
- No domain change was needed; this lives in `deriveAbsence` + `compileOffer`.
- The page's "Due today" **total** grounds the selected plan's `dueNow`, but only when its radio is checked and no add-on is checked. With an add-on checked, dueNow stays unknown (tested).

**Store scenarios with the absence sentences** (lane D adds them where true; my store fixture adds them to the honest trial). These are real engine outputs from the test run:

| Scenario | Plan | Decision |
|---|---|---|
| trial A + absences | no cancel | VIOLATION_FOUND (due now $0 from the page total) |
| trial A + absences | cancel at purchase | **SUPPORTED_IN_MODEL** |
| trial A + absences | cancel T-24h | VIOLATION_FOUND |
| trial B + absences (request-effective) | cancel T-24h | **SUPPORTED_IN_MODEL** |
| trial C + absences (ambiguous) | cancel T-24h | UNRESOLVED |
| trial A + absences | planExits, access needed until 2 Dec | SUPPORTED_IN_MODEL; latest robust request 2026-11-29T23:59:59Z (= trial end − 72 h − 1 s) |

**Checks:** tsc 0, eslint 0, depcruise ✔ (148 modules, 431 deps), unit 552/552, property 17/17.

## Privacy / architecture impact
No network, DOM, storage, clock or randomness in `src` (lint-enforced). The only dependencies are `@sd/domain` and `zod`
(depcruise `extract-pure` passes). The N1 payload excludes suspicious snippets, the URL, title and control state.
Evidence keeps the origin only. Fixtures are fictional; no real merchant data.
