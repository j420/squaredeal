# WP6 proof: F38, F42, F45, F46 (synthetic data only)

All data is fictional and synthetic. No model is used (not real inference, and no fake adapter
either). No network: every e2e spec asserts zero egress. Persistence stays off: the records store is
the in-memory `EphemeralRecordStore`, as in the panel.

Branch `claude/sharp-mendel-4xqboq-wp6`, verified at code commit ea4f7cf (27 Nov 2026, container Chromium).

| Check | Command | Result |
|---|---|---|
| Types | `pnpm typecheck` | exit 0 |
| Lint | `pnpm lint` | exit 0 |
| Boundaries | `pnpm check:boundaries` | no violations (211 modules, 730 dependencies) |
| Secrets | `pnpm check:secrets` | exit 0 |
| Build | `pnpm build` | exit 0 |
| Unit + SDK + studio | `vitest run --project unit --project unit-browser-sdk --project studio --maxWorkers=2` | 89 files, 1650/1650 |
| Property | `vitest run --project property --maxWorkers=2` | 10 files, 42/42 |
| All four projects at ea4f7cf | same, combined | 99 files, 1694/1694 |
| Playwright, full | `playwright test --workers=2 --trace off` (all projects, at 8849a6e) | 419/419; no ✘, failed or flaky lines |
| Playwright at ea4f7cf | panel-ledger, panel-ledger-pack and panel-records specs, `--workers=2` | 10/10 |
| Release audit | `pnpm verify:release` | test: OK; release: BLOCKED (owner Firebase config, pre-existing) |

Tests added:
- `packages/records/test/reminders.test.ts` and `reminders.prop.ts` (F42)
- `contingent.test.ts` and `portfolio-currency.prop.ts` (F46)
- `receipt-offer.test.ts` (F45)
- `apps/extension/test/ledger-refresh-contingent.test.tsx`, `panel-portfolio-delete.test.tsx` and `compare-panel.test.tsx`
- `tests/e2e/panel-ledger.spec.ts`, which drives `test-pages/ledger-harness.html` (test build only) and the real panel.
