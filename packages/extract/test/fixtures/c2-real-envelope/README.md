# Recorded real C2 envelopes (empty until owner G0c)

This folder is intentionally empty. It is the slot for **real** Firebase AI Logic C1/C2 envelopes
recorded by the owner after the G0c cloud run, so they can be pinned **without code changes**.
Nothing here today is real inference; `packages/extract/test/c2-replay.test.ts` reports
`NOT RUN: no real C2 envelope recorded yet` while the folder has no `.json` file.

## Adding one (owner, after G0c)

1. Run the studio against the allowlisted **synthetic** document only (never private data).
2. Save one file per run, e.g. `g0c-2026-11-28-fitness.json`, with the same shape as
   `evidence/WP1/c2-validator-fake-adapter.json`:
   - `label`: a plain description (for example `real Firebase AI Logic run, synthetic input`);
   - `report`: a harness report that passes `evidence/schema/harness-report.schema.json`
     (`harness: "G0c-cloud-policy"`, `inferenceSource` exactly as the SDK reported it, model id,
     SDK version, UTC timestamp, `syntheticOnly: true`);
   - `docId`, `now`, and the raw `c1` / `c2` envelopes exactly as returned (no edits);
   - `expected`: the pins after you reviewed them — `c1`/`c2` accepted counts and rejected reasons,
     and `material` per intent (`no-access-need`, `access-through-trial`).
3. Run `pnpm test:unit`. The replay must reproduce `expected` exactly; a mismatch fails the test.

Do not commit API keys, App Check tokens, request headers or any personal data. If the run's
`inferenceSource` is not `in_cloud`, record it honestly; the test then fails rather than pinning it.
