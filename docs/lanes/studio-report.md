# Lane F (studio) report — F21 cloud half, F22, F23, F26 (pack part), G3 studio

Branch `claude/lane-studio`, based on `901a1f0`. Status as of Thu 26 Nov 2026, ~15:30 UTC.

**Overall:** everything is built and tested against the real adapter with fake fetches/generators, and is **PARTIAL** pending real cloud.
No Firebase project exists yet, so **no real cloud call has been made**. Every result marked "RR" below is **NOT RUN**.
No model output in this lane is real. All "model replies" in tests are hand-written fakes, labelled as such in the test files.

**Push status:** the commits are local only. `git push -u origin claude/lane-studio` was refused by the session's permission classifier. Pushing needs the owner's go-ahead or a push by the lead.

## Files (all inside lane F paths)

| Path | What |
|---|---|
| `packages/extract/src/pack/cloud-output.ts` | Strict C1/C2 item schemas derived from `@sd/domain` pack.ts. Clause facts are `ClauseFact` with `ref` swapped for `quote`. Candidates are `ScenarioCandidate` with `id`/`evidenceRefs` swapped for `evidenceQuotes`. Per-item envelopes. |
| `packages/extract/src/pack/derive.ts` | Quote locator: NFC/whitespace normalisation, unique match, ≥8 chars and ≥2 words. Also keyword tables (negation within the clause, longest-phrase masking), topic guards and the duration parser (fixed units only; business/working days rejected). |
| `packages/extract/src/pack/validate.ts` | `validateCloudClauseFacts`, `validateScenarioCandidates`, `candidateKey` (template + JCS(variables)) and deterministic `candidateId`. Every rejected item carries machine reasons. |
| `packages/extract/src/pack/jcs.ts` | RFC 8785 JCS for the integer subset; it throws outside that subset. `sha256Hex`, `jcsDigest`, and FNV-1a, used for ids only. |
| `packages/extract/src/pack/verify.ts` | Whole-pack re-verification shared by the builder and the importer. |
| `packages/extract/src/pack/build.ts` | `buildPack` (always `reviewState:'candidate'`) and `packDigest`. |
| `packages/extract/src/pack/import.ts` | `importPack(bytes, manifest, {now})` and `safeJsonParse`. |
| `packages/extract/src/pack/bundledPacks.ts` | `BUNDLED_PACK_MANIFEST = []`, plus the script-free procedure for adding a reviewed digest (in the file header). |
| `packages/extract/src/pack/hints.ts` | `packToEngineHints`. The engine is injected (see contract requests). |
| `packages/ai-cloud/src/prompts/{model,json-schema,c1,c2,index}.ts` | `CLOUD_MODEL_ID`, `toCloudJsonSchema`, `C1_INTERPRET_POLICY`, `C2_GENERATE_TESTS`, `c2Extra`. |
| `apps/web/studio/**` | `index.html` and `src/{main.tsx,App.tsx,firebase.ts,logic.ts,demo.ts,deps.ts,studio.css}`, plus `tsconfig.json`, `vitest.config.ts` and the tests. |
| `packages/extract/test/pack-*.ts`, `packages/ai-cloud/test/prompts.test.ts` | Unit and property tests. |

## Commits (local)

```
0423fa2 test(G3 studio): real-Chromium smoke of the built studio under strict CSP
3f085de feat(G3 studio): public policy studio page with honest cloud-off state
1981bd9 feat(F21/F22 cloud): C1/C2 prompt specs with strict JSON schemas
abc749a feat(F22/F23): pure pack validator, JCS builder, importer and engine hints
```

## Commands run and real output tails (26 Nov, container, Node 22)

```
$ pnpm install --frozen-lockfile                         → Done in 683ms using pnpm v10.28.0
$ npx tsc -p tsconfig.json --noEmit                      → exit 0
$ npx tsc -p apps/web/studio/tsconfig.json --noEmit      → exit 0
$ npx eslint .                                           → exit 0
$ npx depcruise packages apps --config .dependency-cruiser.cjs
✔ no dependency violations found (83 modules, 213 dependencies cruised)
$ pnpm test:unit
 Test Files  12 passed (12)
      Tests  127 passed (127)
$ npx vitest run --project unit packages/extract packages/ai-cloud/test/prompts.test.ts   (lane-owned subset)
 Test Files  4 passed (4)
      Tests  43 passed (43)
$ npx vitest run --config apps/web/studio/vitest.config.ts
 Test Files  3 passed (3)
      Tests  7 passed (7)
$ (cd apps/web && npx vite build)
dist/studio/index.html             0.55 kB
dist/assets/studio-BK86ZMBM.css    2.56 kB
dist/assets/studio-BrBYOCG4.js   538.10 kB │ gzip: 168.00 kB      (chunk-size warning only)
✓ built in 317ms
$ npx playwright test --config apps/web/studio/test/playwright.config.ts --trace off
  ✓  1 studio-smoke.spec.ts › not configured: honest state under strict CSP, no egress, accessible
  ✓  2 studio-smoke.spec.ts › phone width: columns collapse to a stepper
  2 passed (1.9s)
```

The smoke test serves the build with `default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'; frame-ancestors 'none'`. Results:
- 0 CSP console errors
- 0 page errors
- 0 off-origin requests
- axe: 0 serious/critical violations

Bundle checks run by hand:
- The production bundle does **not** contain our `FIREBASE_APPCHECK_DEBUG_TOKEN = true` setter (compiled out). The only match is the SDK's own read of that global.
- No `eval(`.
- No `new Function`.

## Design decisions worth reviewing

### 1. The model never chooses ids or offsets
- C1 returns `{key, value, quote}`. C2 returns `{template, variables, evidenceQuotes, rationale}`.
- The validator locates each quote (it must be verbatim and unique), builds `EvidenceRef{evidenceId: ev_pub_<docId>, quote, start, end}`, and assigns `sc_<template>_<fnv(JCS key)>`.

### 2. Per-item rejection
- The adapter-side `schema` is a strict envelope whose items are `unknown`, capped at twice the accepted maximum.
- The JSON Schema sent to the model is the fully strict one.
- One bad item is therefore rejected with a reason, instead of the whole reply becoming `invalid_output`. Showing those rejections is part of the trust-model demo.

### 3. Re-derivation
A value is accepted only if the cited quote states it:

| Value type | Rule |
|---|---|
| Hours | One fixed-unit duration, plus an upper-bound word ("within", "up to", …), plus a processing topic word. |
| Enums | Exactly one keyword class matches, after masking and negation handling. |
| Region | A small ISO table; unlisted codes are rejected. |
| Processing probe (C2) | Must not exceed the stated or validated bound. |
| Anchor and hypothesis fields | Must be mentioned by a cited quote. |
| Rationale | Rejected if it contains a URL, markup, code-like text or a selector. |

Unsure → reject.

### 4. Trust comes from provenance only
- `importPack` decides trust: `bundled-reviewed` requires the digest **and** packId/version to be in the manifest.
- The studio re-imports its own export, so the trust it displays is the importer's verdict.

### 5. `packToEngineHints` cannot strengthen a result on its own
- **Reviewed facts:** merged only when the pack is `bundled-reviewed` and its scope applies. They fill only `unknown` fields; a disagreement with an observed fact becomes `conflict`.
- **Hypotheses:** injected as **non-exhaustive** `hypothesis` alternatives. The engine itself then adds a `non_exhaustive` gap (no SUPPORTED) and requires the unlisted reading to violate too (no hypothesis-only definite violation).
- **Witnesses:** forced to `definite:false` unless the pack is bundled-reviewed **and** the run injected no hypothesis.
- **State:** the returned `state` is always the baseline's.
- **Property test:** 40 seeded random candidate sets × 3 intents, imported → state unchanged and no definite witness.

### 6. "Material" (REVIEW §3.11)
- Definition: distinct `(template, constraint)` VIOL pairs not already produced by the deterministic baseline. The baseline is `evaluate` on the as-selected plan plus `planExits` with engine-generated boundary plans.
- Measured on the synthetic demo:

| Candidate and intent | Material count |
|---|---|
| Monotone timing probe | **0** (the baseline already explores the boundary) |
| `accessEnd=on_request` hypothesis, intent needing access through the trial | **1** (`cancel_timing|access`, conditional) |

Both are asserted in tests. The studio shows the count, including 0.

## Feature acceptance (REVIEW §7) — lane-F part

| ID | Criterion | State | Evidence |
|---|---|---|---|
| F21 (cloud half) | A real cloud C1 run on a public/synthetic policy, with the correct `inferenceSource` | **BLOCKED / NOT RUN**: no Firebase project. C1 spec, adapter request shape (allowlisted doc id+text only, pinned model, our system text, strict schema) and the fail-closed path (edited/private text → 0 requests) are tested with a recording fetch. | `packages/ai-cloud/test/prompts.test.ts` |
| F22 | A real C2 run returns candidates | **NOT RUN** (owner config). | — |
| F22 | Invalid evidence, template or out-of-range values rejected with logged reasons | **PASS (CI, fake outputs)** | `pack-validate.test.ts`. Studio shows ✓/✗ + reason (`app.test.tsx`). |
| F22 | Witness count vs baseline reported, including 0 | **PASS (CI, fake candidates, real engine)** | `pack-hints.test.ts`, `logic.test.ts`. Comparison panel. |
| F23 | The same reviewed pack gives different results for 2 intents | **PASS (CI)** with a test-built pack placed in a test manifest. VIOLATION_FOUND vs SUPPORTED_IN_MODEL. Exit search: SUPPORTED with reviewed facts vs not SUPPORTED without. **No pack is bundled yet** (manifest empty, needs a real reviewed cloud pack). | `pack-hints.test.ts` |
| F23 | Version and digest visible | **PASS (studio UI)** | `app.test.tsx` |
| F23 | Stale, invalid and >256 KB packs rejected | **PASS (CI)**. Oversize is checked before parse. Also rejected: `__proto__`/`constructor`, invalid UTF-8, unknown schema version, extra fields, wrong digest, lying values with a recomputed digest, edited source text, region mismatch. | `pack-import.test.ts` |
| F23 | Imported pack forced to candidate | **PASS (CI)**. A self-declared `reviewed` pack is still `imported-candidate`. | `pack-import.test.ts` |
| F26 (pack part) | Bundled-pack fixture re-evaluates offline with 0 sink hits | **PARTIAL**. `importPack` and `packToEngineHints` are pure (no network code; ESLint/depcruise `extract-pure` hold). The extension-side offline re-evaluation and canary run belong to the lead/extension, and need a bundled pack first. | — |
| F28 | Hosted cloud route accepts only enums | **PASS (design + CI)**. The studio has no free-text input. Its cloud inputs are a corpus doc picked by radio button (the adapter re-checks it by SHA-256) and, for C2, `key=value` enum tokens (`c2Extra` throws otherwise). Arbitrary edits stay on the store page, outside this lane. | `prompts.test.ts`, smoke test |
| G3 | ≥1 real C1/C2 run validated, and the accepted/rejected record | **NOT RUN** | Owner steps below |

## Known limitations (honest)

- **Supported JSON Schema keywords:** the pinned model's support for the keywords we emit is **unverified**: `anyOf`, `const`, `pattern`, `additionalProperties:false`, `maxItems`, and nullable expressed as `anyOf` with `{type:'null'}`. We convert `oneOf`→`anyOf` and drop `$schema`. If the backend rejects the schema, the studio shows `sdk_error`; nothing is substituted.
- **Model id:** `gemini-3.5-flash-lite` is pinned in `packages/ai-cloud/src/prompts/model.ts` and flagged `CLOUD_MODEL_VERIFIED = false`. The UI labels it "requested, pinned". The adapter does not expose the resolved model version.
- **Keyword re-derivation:** English-only and deliberately strict. It rejects some true paraphrases ("cancel effective at end of processing" is not in the table). **Correction:** an earlier version of this report claimed the rules caused "false rejection, never false acceptance". That was wrong. The four-eyes review found 10 accepted contradictions (negations, conditions, decimal and grouped numbers, lower bounds, refund-processing quotes). They are fixed and pinned by regression tests (see "Review fixes" below). The goal stays: false rejection is acceptable, false acceptance is not. No keyword method can prove the absence of false acceptance, so treat it as a tested property over the probes, not a guarantee.
- **Templates:** only `cancel_timing` and `access_retention` exist in the frozen contract. Meal-box-style commitments get no candidates, and its comparison will honestly show 0.
- **`access_retention`:** applied only when the user's intent has `accessUntil`. `needAccessDays` is carried but not used to modify the confirmed intent, because intents are never modified.
- **Synthetic demo checkouts** (`apps/web/studio/src/demo.ts`) are inputs to the engine, not expected answers. They exist so the studio can show baseline-vs-cloud counts.
- **Bundle size:** the studio bundle is 538 kB (firebase + engine + react). Code-splitting is not done.

## Contract / config change requests (for the lead)

1. **Re-exports.** Export the pack module from `@sd/extract` (`packages/extract/src/index.ts`, owned by lane B): `export * from './pack/index.js'`. Export the prompts from `@sd/ai-cloud` (`packages/ai-cloud/src/index.ts`): `export * from './prompts/index.js'`.
   - Until then, `apps/web/studio/src/deps.ts` and `packages/ai-cloud/src/prompts/c{1,2}.ts` use relative cross-package imports.
   - `ai-cloud → extract/src/pack/cloud-output.ts` is a relative import because ai-cloud's package.json does not list `@sd/extract`. Suggest adding `"@sd/extract": "workspace:*"` there (dependency change, so it's the lead's call).
2. **Engine dependency.** `packToEngineHints` takes `{evaluate, planExits}` by injection because the `extract-pure` depcruise rule forbids `extract → engine`. Options: allow `extract → engine` in `.dependency-cruiser.cjs` (engine is pure), or keep injection.
3. **Root configs.**
   - Add `apps/web/studio/**/*.{ts,tsx}` to the root `tsconfig.json` include (with `vite/client` types).
   - Add `apps/web/studio/test/**/*.test.{ts,tsx}` to a jsdom vitest project, so `pnpm test:unit` covers the studio.
   - Optionally add the smoke spec to the Playwright `e2e` project.
   - ESLint's test override is `**/test/**/*.ts` and does not cover `.tsx`.
4. **Hosting headers** (`firebase.json`, the lead's path), per ADR-015. Hosts were taken from the built bundle; verify on the first deploy.
   - `script-src 'self' https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/`
   - `frame-src https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/`
   - `connect-src 'self' https://firebasevertexai.googleapis.com https://content-firebaseappcheck.googleapis.com`
   - `style-src 'self'`
   - `frame-ancestors 'none'`
   - `Referrer-Policy: no-referrer`
5. **Domain (frozen).** A `PublicDocumentRef.docId` longer than 60 characters cannot form an `ev_pub_` evidence id. Either cap it at 60 in the schema, or define the public evidence-id rule in the domain.

## Owner steps for the first real cloud run (G3 / F21 cloud / F22 RR)

1. **Firebase project and AI Logic.** Create the project and confirm billing, region and data terms (§5.3). Register a web app. Enable Firebase AI Logic with the Gemini Developer API backend (`GoogleAIBackend`, which the adapter uses).
2. **Verify the model.** Check that `gemini-3.5-flash-lite` is listed and has quota. If it doesn't, change only `packages/ai-cloud/src/prompts/model.ts`.
3. **App Check.**
   - Create a reCAPTCHA Enterprise key for the Hosting domain and for `localhost`.
   - Register the app with the reCAPTCHA Enterprise provider.
   - Turn on **enforcement** for Firebase AI Logic.
   - For local runs: start the dev server with `VITE_APPCHECK_DEBUG=true`, copy the debug token the SDK prints in the browser console into App Check → Manage debug tokens, and keep it private (not in the repo, not in screenshots).
4. **Local env** (`apps/web/.env.local` is git-ignored by `.env.*`; never commit it):
   ```
   VITE_FIREBASE_CONFIG={"apiKey":"…","authDomain":"…","projectId":"…","appId":"…"}
   VITE_APPCHECK_SITE_KEY=…
   VITE_APPCHECK_DEBUG=true      # dev server only; ignored and compiled out in production builds
   ```
5. **Run.** `cd apps/web && npx vite` → open `/studio/`. The status line must read "Cloud configured … App Check: debug token (dev only)". Then:
   - Pick "Fictional Fitness Plus".
   - Click **Ask cloud: interpret policy (C1)**.
   - Click **Ask cloud: generate tests (C2)**.
   - Click **Build pack from accepted items**.
   - Click **Export pack JSON**.
   - Repeat for "Fictional Meal Box".
6. **Record** in `evidence/release/<commit>/cloud/`, synthetic only:
   - SDK version: `firebase@13.4.0`.
   - Requested model id and project alias (not the API key).
   - UTC time.
   - The `source` shown on each card (`in_cloud`), `durationMs`, and prompt ids/versions.
   - Screenshots of all four columns, with accepted/rejected counts and the reasons.
   - The exported pack JSON and its digest.
   - The comparison table (baseline witnesses vs added material, **including 0**).
   - Per ADR-018, run each document **N=5 times** and report k/N per field. Runs vary; do not cherry-pick.
   - On failure (`sdk_error`, `invalid_output`, schema rejection), record it as a failure. Do not substitute results.
7. **Optional review → bundled.** To make a run's pack the demo pack:
   - Review every item against the source text.
   - Commit the JSON.
   - Append `{packId, version, digest, reviewedBy, reviewedAt, note}` to `BUNDLED_PACK_MANIFEST` (procedure in `bundledPacks.ts`).
   - Re-run `pnpm test:unit`.

   Then F23/F26 can be demonstrated offline in the extension.
8. **Production.** Build with the same env minus `VITE_APPCHECK_DEBUG`. Deploy only with owner approval (O4), with the headers from request 4 and App Check enforced.

## Privacy / architecture impact

- No change to the extension or its egress.
- `@sd/extract/pack` is pure. It is checked by ESLint's pure-package bans and the depcruise `extract-pure` rule, and it never imports firebase or ai-cloud.
- The studio imports firebase `app`, `app-check` and `ai` only, and runs only on the hosted web, never in the extension.
- The cloud receives only allowlisted synthetic text plus enum tokens.
- No secrets in the repo, build or logs. Debug-token mode is dev-only and compiled out of production builds.

## Review fixes (four-eyes review of the merged lane, 26 Nov)

All fixes are inside lane F paths. Each one has a regression test in `packages/extract/test/pack-review-regressions.test.ts`, except M-4, whose tests are in `apps/web/studio/test/{logic,app}.test.ts*`.

| ID | Finding | Fix |
|---|---|---|
| H-1 | Re-derivation accepted values the quote contradicts (10 probes) | Each supporting keyword phrase is masked; any remaining negation, condition or exception token rejects the fact (`negation_or_condition_in_quote`). Exact benign phrases are exempt: "unless cancelled" for renewal, and "no more than"/"no later than" for bounds. Decimal or digit-grouped numbers are rejected (`number_format_unsupported`), and a number is never read from inside a larger one. Lower-bound wording ("at least", "more than", "or more", "after", …) is rejected. The processing topic requires a "cancel…" word. C2 processing probes use the same derivation. Each probe is asserted to fail with its intended reason, and the corpus facts are still accepted. |
| M-1 | `importPack` threw on a lone surrogate or `-0`; `buildPack` threw on explicit `undefined` | Digest and verification are wrapped: `non_canonical_value`. `buildPack` drops `undefined` keys and never throws. |
| M-2 | A pack without `validTo` never went stale | `scope.validTo` is required, and `validTo − observedAt ≤ 366 days` (`MAX_PACK_VALIDITY_DAYS`). The studio emits observedAt + 365 days. |
| M-3 | A region fact was bypassed when scope or offer region was absent | Verify requires `scope.region === region fact` (`scope:region_missing` / `scope:region_mismatch`). Hints give `unknown` applicability when the offer region is unknown, so reviewed facts are not merged. |
| M-4 | Switching documents during an in-flight call mixed runs | Each run is stamped with `docId`. Stale results are dropped (checked against a ref after each await). Radios are disabled while busy. `assemblePack` refuses mismatched runs, and `runC2` refuses facts from another document. |
| L-1 | Imported `scope.zone` refs were not verified | Packs may not carry `scope.zone` (`scope:zone_not_supported`). Zones are evidenced on the private offer only. |
| L-2 | Dedupe could be bypassed with leading zeros | The validator canonicalises digit strings with `BigInt(x).toString()`. Verify rejects non-canonical numbers in packs. |
| L-3 | Prose filter lacked ADR-007 assurance words and did not cover every pack text field | Added safe/guaranteed/verified/approved/certified/risk-free. The filter now applies to rationale, assumptions, unsupported, doc titles and rightsNotes. |
| L-4 | Candidate ids used FNV-1a (32-bit) | Ids are now the first 64 bits of SHA-256 of the canonical key. A synchronous FIPS 180-4 implementation is cross-checked against WebCrypto and the "abc" test vector. |

M-5, M-6 and M-7 are the lead's (cloud-adapter `extra` override, CI wiring of the studio tests, kill switch and rate limit before deploy). They are not touched here.
