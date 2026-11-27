# WP4 evidence: fictional store and real-Chromium proof of the judge path

All data is synthetic and fictional (the lane D demo store). Real Chromium (Playwright 1.63.0's
bundled Chromium), the real unpacked TEST build of the extension, real content-script capture, the
real `@sd/extract` **rules** path (this Chromium has no on-device model, so the guard refuses before
model creation), the real pure engine. **Real Gemini Nano: NOT RUN. Real cloud: NOT RUN.** No fake
adapter is used by any WP4 test.

## Logs (`logs/`, saved as .txt because the repo ignores *.log)
- `playwright-full.txt`: full Playwright suite, `--workers=2`: 425 passed, 8 skipped, 0 failed, 0 flaky.
  The 8 skips are WP4 tests gated on integrator changes (see below), each with a NOT RUN reason.
- `vitest-summary.txt`: unit + unit-browser-sdk + studio + property, `--maxWorkers=2`: 94 files, 1668 tests passed.
- `flake-3x-*.txt`: each new or extended spec run 3 times (`--repeat-each=3`):
  judge path + panel-flow 30/30; store-pipeline 129/129; store specs with the integrator patch applied
  414 passed, 6 skipped (the F10 panel spec × 3, gated on the WP3 extractor).
- `ui-preview-show-on-page-check.txt`: dev-only `packages/ui/preview` built and opened in Chromium; 0
  "Show on page" / "Check this page" / "Save a record" buttons after the fix (control run on the old
  file: 32 dead "Show on page" buttons and 2 dead action buttons in the "ambiguous" case).

## Screenshots (`screenshots/`, deviceScaleFactor 2)
Reproduce with `pnpm build && pnpm exec playwright test --config evidence/WP4/shoot.config.ts`
(the invoice shot needs `integrator-route-and-scenario.patch` applied).
- `f43-invoice.png`: fictional invoice, exact cents, stated tax rounding.
- `f02-futurelab-due-now-trial-a.png`, `f05-crash-groups-trial-a.png`: request at renewal − 24 h.
- `f09-exit-ties-trial-a.png`, `f31-true-total-trial-g.png`, `f35-f25-before-you-pay-stale.png`.

## Integrator patch
`integrator-route-and-scenario.patch`: routes `#v=invoice` in `apps/web/store/src/main.tsx`, appends
`EXTRA_SCENARIOS` to `SCENARIOS`, adds `member-monthly-a` to `SCENARIO_IDS`. Apply after D1 lands.
With it applied, `pnpm check:boundaries` and `pnpm typecheck` pass (verified).
