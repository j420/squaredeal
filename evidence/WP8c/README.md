# WP8c evidence (Wave 8: F21, F22, F23, F26, F27, F29, F39, F40) — 2026-11-27

Synthetic data only. Every model run in these logs is a FAKE adapter or a mocked SDK response,
NOT real inference. Real Gemini Nano (G0b) and real Firebase cloud (G0c) are NOT RUN.

- `unit-run.txt` — `npx vitest run --maxWorkers=2`: 154 files, 2187 passed, 2 skipped across all projects (unit 2135 + property 52); `pnpm test:property`: 52/52.
- `e2e-run.txt` — `npx playwright test --workers=2`: 628 passed, 2 skipped, 0 flaky. The only ✘ lines
  are the two expected-fail F28 KNOWN GAP tests (preview-flow.spec.ts:292, :297, `test.fail`).
- `security-run.txt` — `node scripts/run-security.mjs --workers=2`: 21/21, stamped report.
- `verify-release.txt` — all checks OK except the release build: BLOCKED (owner Firebase web config not provided). Not a pass.

Re-run after the integrator review fixes (head 619f21a + this docs commit). `verify-release.txt` is from the first run (5792c88); verify:release was not re-run after the review fixes.
Latest re-run: after the confirmation-review fixes (8093c76); Playwright 628 passed / 2 skipped / 0 flaky; security 21/21.
Latest re-run: round-3 fixes merged onto main 9388dbf (c2a6602): vitest 171 files 2407 passed / 2 skipped (unit 2352 + property 55); Playwright 651 passed / 2 skipped / 0 flaky; security 21/21.
