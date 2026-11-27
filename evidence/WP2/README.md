# WP2 proof: fail-closed privacy and provenance labels (F27, F21, F40, F39, F19, F33 stretch)

Synthetic data only (fictional checkout `panel-honest-trial.html` on `shop.sd-fixture.test`, canary strings).
**Real Gemini Nano: NOT RUN. Real Firebase AI Logic cloud: NOT RUN.** Every test that uses the CI
fake local adapter (`apps/extension/test-pages/fake-local-port.ts`, TEST build only) says
`fake adapter, not real inference` in its title; the fake never returns a usable result.

| File | What it shows |
|---|---|
| `security-run.txt` | `node scripts/run-security.mjs --workers=2` (= `pnpm test:security` after build): 21/21 security tests, real Chromium |
| `security-report-summary.json` | the stamp (security source hash, report sha256, exit code) and per-test status of that report |
| `verify-release.txt` | `pnpm verify:release` on the same tree: control + web NOTICES OK, control cloud/fake scan OK, test OK, security report OK and bound, **release BLOCKED (owner Firebase web config)** → exit 1 |
| `wp2-e2e-run.txt` | the WP2 e2e specs from the full e2e/records-browser/studio run (405/405), plus observations (meter run line, IndexedDB dump size) |
| `adversarial.txt` | planted leaks and report tampering, each caught by `verify:release` |

Commands and counts (27 Nov 2026, this container, review round 2, merged with origin 1d8542a):
- `pnpm typecheck`, `pnpm lint`, `pnpm check:boundaries` (0 violations), `pnpm check:secrets`, `pnpm build` (release BLOCKED as expected): all exit 0.
- `vitest --project unit --project unit-browser-sdk --project studio --project hybrid --maxWorkers=2`: 125 files, 2024 passed, 2 skipped.
- `vitest --project property --maxWorkers=2`: 14 files, 52 passed.
- `node scripts/run-security.mjs --workers=2`: 21 passed.
- `playwright test --project e2e --project records-browser --project studio --project hybrid --workers=2`: 570 passed, 2 skipped (WP4 store-reversibility, skipped by their own conditions), 0 failed, 0 flaky (2 of the passes are main's `test.fail` KNOWN GAP F28 cases).
