# WP5 proof (synthetic data only)

Re-run after the independent-review fixes, on the merge of main dc4568f into the WP5 branch. The logs are raw output, run in this order:
- `static-checks.log`: typecheck, lint, check:boundaries, check:secrets, build (all exit 0).
- `vitest-all.log`: `vitest run --maxWorkers=2` with all projects. Result: 119 files, 1921 passed, 1 skipped. The skip is main's existing c2-replay test, which is NOT RUN until a real C2 envelope exists (owner G0c).
- `playwright-full.log`: `playwright test --workers=2 --trace off` with all projects. Result: 526 passed, 0 failed, 0 flaky. The log shows two ✘ marks; both are `test.fail` known-gap tests in preview-flow.spec.ts (F28, main). They are expected failures and count as passing.

Tests that use the CI generator stub say "fake adapter, not real inference" in their titles. Real C3 inference: NOT RUN (G0c, owner-blocked).
