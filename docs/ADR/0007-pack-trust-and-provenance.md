# ADR-0007 — Policy pack trust and provenance

**Status:** Accepted (panel-wiring lane, 26 Nov 2026). Owner sign-off of any bundled pack is still pending; see owner-runbook-g0c §6.

Earlier code comments cited this decision as "ADR-009", which did not exist; they now point here. Note that `docs/audits/status-audit-2026-11-26.md` also proposes a `0007` file for draft grounding (F20). That file should take the next free number.

## Context
A policy pack (F22/F23) is untrusted data: clause facts and template-bound candidate tests, all with quotes from public text. Two questions are easy to answer dishonestly:
1. **May it be trusted?** This governs whether its facts may merge and whether its witnesses may be definite.
2. **Who or what made it?**

The pack file itself can claim anything, so neither answer may come from the file.

## Decision

### Trust: three levels, assigned by the importer from provenance only
| Trust | When | Effect |
|---|---|---|
| `bundled-reviewed` | The recomputed JCS digest, packId and version match an entry in `BUNDLED_PACK_MANIFEST` (packages/extract/src/pack/bundledPacks.ts). That entry is the owner's sign-off. | Reviewed clause facts may fill unknown offer fields (a disagreement becomes a conflict). A candidate run with no injected reading may keep a definite witness. |
| `bundled-unreviewed` | The bytes are compiled into the build (`importPack(..., { source: 'bundled' })`) and have no manifest entry. | Candidate only: no fact merge, no definite witness. The UI says "Bundled test pack (synthetic; not yet reviewed by the owner)". |
| `imported-candidate` | Anything else, e.g. a file a user imports. | Same as `bundled-unreviewed`. |

- The `reviewState` field inside a pack is ignored.
- Any edit changes the digest, so a reviewed entry stops matching and the pack fails closed to an unreviewed level.
- In every case, pack candidates never change the baseline decision (`verify`, `plan`, `total`). They only add a separate list of tests.
- The manifest stays **empty** until the owner reviews a pack. A development agent never adds an entry.

### Provenance: `createdWith` is a strict discriminated union
- `{ provider: 'firebase-ai-logic', modelId, promptVersion, generatedAt }` is validated C1/C2 cloud output from the public studio. This is the existing format, unchanged.
- `{ provider: 'developer-authored', author, authoredAt, tooling }` means the project's developers wrote the pack.
  - They may use coding assistants; `tooling` discloses what was used, e.g. "Claude Code (AI coding assistant)".
  - It is **not runtime-model output**: neither Square Deal's on-device model nor a cloud call made it.
  - It has no runtime-model fields (strict schema).
  - The verifier rejects it if it claims to be cloud output: "Cloud flagged" ambiguity notes, or a Firebase AI Logic or C1/C2 claim in `author` or `tooling`. The builder refuses it together with cloud ambiguities.
  - Links, code-like text and assurance words are rejected in `author` and `tooling`, as in all pack prose. A future `authoredAt` is rejected too.
  - Naming a model or assistant is honest disclosure and is allowed.

The UI shows fixed copy chosen from `provider` and `trust`, never the pack's free text:
- developer-authored: "A synthetic test pack written by the project's developers [with an AI coding assistant]. It was not produced by Square Deal's runtime AI or by a cloud model, and it does not come from your page." The bracketed part appears only when `tooling` names an AI tool.
- firebase-ai-logic, reviewed: "Proposed by a cloud model…".
- firebase-ai-logic, not reviewed: "The pack says it was proposed by a cloud model…".
- The copy never says "no AI" or "hand-written".

### Fixture packs are test-build only
The fictional-shop fixture pack is compiled only into the `test` extension variant (`__SD_BUNDLE_TEST_PACKS__` in build.mjs). `scripts/verify-release.mjs` fails if its markers appear in the release or control build.

### Store policy is a separate approval (not obtained)
Pack import is user-initiated, finite, validated DATA only: the importer re-checks size before parsing,
strict schema, digest and every quote, and the extension runs no logic from a pack. That design is meant
to stay within Manifest V3 remote-code rules, but it has **not** been reviewed by the Chrome Web Store, and
no store submission or policy review has been requested. The H build is loaded unpacked for evaluation;
that is not a store listing or an approval claim. A store release needs that review first, or must drop
import and bundle owner-reviewed packs with the release (see docs/known-limitations.md, "Release and hosting").

## Consequences
- The panel's "Extra tests" list is honest at every trust level. It always shows the count of new conflicts, including 0.
- The owner can promote a specific pack version by adding one manifest entry (runbook §6). No code change is needed beyond updating the tests that pin the unreviewed state.
- A pack built in the studio from real cloud output keeps `firebase-ai-logic`. It is shown as the pack's own claim until it is reviewed.
