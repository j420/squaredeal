# WP1 evidence (synthetic data only)

Nothing in this folder is real model output. No file here records a real Gemini Nano (G0b) or
Firebase AI Logic (G0c) run: those are **NOT RUN** (owner-blocked).

| File | What it is | Used by |
|---|---|---|
| `c2-validator-fake-adapter.json` | **fake adapter, not real inference.** A persisted C1/C2 run log whose envelopes are hand-written fake model replies about the fictional "Fitness Plus" terms, with a `ci-fake-adapter` harness report. | `packages/extract/test/c2-replay.test.ts` replays it through the real validator, pack builder and `packToEngineHints`, and pins accepted/rejected counts with reasons and the added material witnesses (0 for the no-access intent, 1 for the access intent). |
| `studio-export-fake-adapter.candidate.json` | **fake adapter, not real inference.** The exact bytes the Policy Studio's "Export pack JSON (candidate)" produces from the fake C1/C2 replies (`apps/web/studio/test/fake-generator.ts`), built by the real studio validator and pack builder. `createdWith.modelId` is `fake-model-not-real-inference`. Scoped to the fictional merchant `fictional-fitness-plus`. | `apps/web/studio/test/export.test.ts` (must match byte for byte), `tests/e2e/pack-import.spec.ts` and `tests/e2e/preview-flow.spec.ts` (real-Chromium import round trip). |
| `harness-report.fake-adapter.sample.json` | **fake adapter, not real inference.** A sample harness report that passes `evidence/schema/harness-report.schema.json`. | `apps/extension/test/harness-report-schema.test.ts`. |

The schema for real harness reports is `evidence/schema/harness-report.schema.json`; check a report
with `node evidence/schema/validate-harness-report.mjs <report.json>`. The checker is a consistency check, not proof of
a real run: real G0b/G0c runs are produced by the owner on their own hardware and account, with their evidence
(saved harness JSON, screenshots of the SDK source badge, console logs) recorded next to the report. Real C2 envelopes recorded
after G0c go in `packages/extract/test/fixtures/c2-real-envelope/` (see its README).
