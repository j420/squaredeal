# WP5 proof (synthetic data only)

Re-run after the judge-walkthrough UX fix (base dfb6c0b plus that commit). The logs are the raw output of these commands, run in this order:
- `static-checks.log`: typecheck, lint, check:boundaries, check:secrets, build (all exit 0).
- `vitest-unit.log`: `vitest run --project unit --project unit-browser-sdk --project studio --maxWorkers=2`. Result: 85 files, 1649 passed.
- `vitest-property.log`: `vitest run --project property --maxWorkers=2`. Result: 9 files, 40 passed.
- `playwright-full.log`: `playwright test --workers=2 --trace off` covering all projects (security, e2e, records-browser, studio). Result: 415 passed, 0 failed, 0 flaky. This is the real-Chromium run log of `tests/e2e/panel-records.spec.ts` and `tests/e2e/studio-casefile.spec.ts`.

Tests that use the CI generator stub say "fake adapter, not real inference" in their titles (`apps/web/studio/test/casefile-payload.test.ts`). Real C3 inference: NOT RUN (G0c, owner-blocked). No real Nano or real cloud call was made.
