# Integrator review of wp4

### [blocking] F35 fail-closed e2e fails deterministically once WP4 is merged into current claude/sharp-mendel-4xqboq
File: tests/e2e/store-judge-path.spec.ts

Repro: I reproduced it. Local HEAD is now 2f4f9bf, not 2c2c55a as the claim says. I made a detached worktree at /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp4-f35 and merged db85104 into it with no conflicts (merge commit f153a95). I applied evidence/WP4/integrator-route-and-scenario.patch cleanly, then ran `pnpm install --frozen-lockfile --offline` and `pnpm build`, which exited 0. Then I ran `npx playwright test --project=e2e tests/e2e/store-judge-path.spec.ts -g F35 --repeat-each=2`. Both runs failed: "2 failed". The failure is at tests/e2e/store-judge-path.spec.ts:243, `await expect(panel.locator('.sd-before')).toHaveCount(0)`, with Expected 0, Received 1; the locator resolved to 1 element 14 times. Main now has an unavailable-state "Before you pay" card that is meant to be there. Its copy "so no summary is shown" comes from packages/ui/src/components/BeforeYouPay.tsx and packages/ui/src/view-model.ts. Main's own tests/e2e/panel-unavailable.spec

Fix: In tests/e2e/store-judge-path.spec.ts F35 trial A, replace `expect(panel.locator('.sd-before')).toHaveCount(0)` with an assertion that the `.sd-before` card is the unavailable state: check that it contains "We couldn’t check this page right now, so no summary is shown." Keep the existing negatives: `.sd-statements, .sd-cost` count 0, no "Today you pay", `.sd-crash, .sd-total, .sd-exit` count 0, and no record button. This brings the test in line with main's fail-closed unavailable card rather than weakening what it checks.

### [blocking] store-scenarios-extra unit test fails once the integrator patch registers member-monthly-a
File: apps/web/test/store-scenarios-extra.test.ts

Repro: I reproduced the claim. Setup was a fresh detached worktree at /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp4-storeextra on local HEAD 2f4f9bf, with db85104 merged in. pnpm install --frozen-lockfile --offline succeeded.

- Without the integrator patch, `npx vitest run --project unit apps/web/test/store-scenarios-extra.test.ts` passes 6 of 6.
- After `git apply evidence/WP4/integrator-route-and-scenario.patch` (it touches apps/web/store/src/main.tsx, apps/web/store/src/scenarios.ts and tests/e2e/store-server.ts), the same command fails 1 of 6.
- The failing test is "shares the exact store sentences with scenarios.ts and does not reuse an existing id". It throws `AssertionError: expected [ 'trial-annual-a', …(14) ] to not include 'member-monthly-a'` at apps/web/test/store-scenarios-extra.test.ts:19:44, from `expect(SCENARIOS.map((x) => x.id)).not.toContain(s.id);`.

The test is only true before integration, so the unit suite goes red once the s

Fix: Make the test check for a duplicate id, not for absence, so it holds both before and after the patch. For example, `expect(SCENARIOS.filter((x) => x.id === s.id).length).toBeLessThanOrEqual(1)`, or compare against the ids from SCENARIOS that are not in EXTRA_SCENARIOS. Another option is to have the integrator patch update this assertion too.

### [non-blocking] Integrator route: switching between #v=invoice and checkout by changing the hash in the same document does not re-render
File: evidence/WP4/integrator-route-and-scenario.patch

Repro: I reproduced this in a detached worktree at /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp4-route. It is the local HEAD with db85104 merged in and evidence/WP4/integrator-route-and-scenario.patch applied with git apply. `pnpm install --frozen-lockfile --offline` and `pnpm build` both succeeded. I then ran a Playwright (@playwright/test chromium) script against apps/web/dist, served by a plain static server. The script is /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/route.mjs. Output:
START Fictional Fitness Plus membership
ROUTE1 Fictional Fitness Plus membership …/store/#v=invoice (the hash changed but the invoice did not render)
RELOAD Invoice FSB-DEMO-0001
ROUTE2 Invoice FSB-DEMO-0001 …/store/#s=trial-annual-a (the hash changed back but the invoice stays)

Root cause, in apps/web/store/src/main.tsx after the patch: `if (isInvoiceHash(window.location.hash)) return <InvoiceApp />;` reads the hash during 

Fix: Track the route in state. For example, keep `const [hash, setHash] = useState(window.location.hash)`, have the hashchange handler call setHash(window.location.hash), and work out the invoice and account routes from `hash`. Pass `onOpenCheckout={() => { history.replaceState(null, '', '#'); setHash(''); }}` to InvoiceApp. Add an e2e test that switches between checkout and the invoice by changing the hash in the same document.

### [blocking] Integrator patch makes WP4's own unit test fail: store-scenarios-extra.test.ts says member-monthly-a must not be in SCENARIOS
File: apps/web/test/store-scenarios-extra.test.ts

Repro: I reproduced this, so the claim holds. Worktree: /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp4-refute. The base was local HEAD aacc27d, not the 2c2c55a named in the claim. Merging db85104 into it had no conflicts. `git apply evidence/WP4/integrator-route-and-scenario.patch` then applied cleanly. The patch adds `import { EXTRA_SCENARIOS } from './scenarios-extra'` and `...EXTRA_SCENARIOS` to SCENARIOS in apps/web/store/src/scenarios.ts. `pnpm install --frozen-lockfile --offline` and `pnpm build` both exited 0. Next I ran `npx vitest run apps/web/test/store-scenarios-extra.test.ts`. One of its 6 tests failed: "shares the exact store sentences with scenarios.ts and does not reuse an existing id". The error was "AssertionError: expected [ 'trial-annual-a', …(14) ] to not include 'member-monthly-a'" at apps/web/test/store-scenarios-extra.test.ts:19:44. With the patch stashed, the same file passes 6/6. So the test only passes without the patch, an

Fix: Change line 19 of apps/web/test/store-scenarios-extra.test.ts so that, after the patch, it checks the id appears exactly once: `expect(SCENARIOS.filter((x) => x.id === s.id)).toHaveLength(1)`. Make this change in the integrator patch or with it, then run the full vitest suite with the patch applied.

### [blocking] F35 fail-closed e2e assumes no Before-you-pay or crash card at all; main's 072a1b4 now renders explicit UNAVAILABLE cards (an outdated expectation, not a product defect)
File: tests/e2e/store-judge-path.spec.ts

Repro: I reproduced the failure. I made a fresh detached worktree at /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp4-f35stale from local HEAD aacc27d, merged db85104 into it, and applied evidence/WP4/integrator-route-and-scenario.patch cleanly. `pnpm install --frozen-lockfile --offline` and `pnpm build` both succeeded (exit 0).

`npx playwright test tests/e2e/store-judge-path.spec.ts -g F35 --workers=1` gives 1 failed: 'F35 Before you pay when the check cannot run (WP4) > trial A: once the confirmed period has ended, a re-check fails closed'. It fails at line 243, `expect(panel.locator('.sd-before')).toHaveCount(0)`, with Expected 0, Received 1 (resolved 13 times over the 5s timeout).

Ancestry: `git merge-base --is-ancestor 072a1b4 0ea3c27` returns 1, so 072a1b4 is not in WP4's base. The same check against the merged HEAD returns 0, so it is in the merge. Commit 072a1b4 ('fix(panel): explicit UNAVAILABLE when the engine refuses ... no figures') chan

Fix: In tests/e2e/store-judge-path.spec.ts, F35 test after the re-check:
- Replace `expect(panel.locator('.sd-before')).toHaveCount(0)` with an assertion that `.sd-before` shows the unavailable notice ("We couldn't check this page right now"). Keep `.sd-before .sd-statements` and `.sd-before .sd-cost` at count 0.
- Replace `.sd-crash, .sd-total, .sd-exit` count 0 with two checks:
  - `[data-testid="crash-unavailable"]` / `.sd-crash.sd-crash--unavailable` has count 1;
  - `.sd-crash:not(.sd-crash--unavailable), .sd-total, .sd-exit` has count 0.
- Keep the 'Today you pay' absence check, the disabled record button check and the requirements check.

### [non-blocking] Invoice route only switches on full page load: a hash change into or out of #v=invoice does nothing, and the invoice page rewrites other hashes back to #v=invoice
File: evidence/WP4/integrator-route-and-scenario.patch

Repro: I reproduced this in a detached worktree at /tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/rv-wp4-route: the local HEAD with db85104 merged, the integrator patch applied, then `pnpm install --frozen-lockfile --offline` and `pnpm build`, both exit 0. I ran a temporary Playwright spec (tests/e2e/zz-rv-route.spec.ts, deleted afterwards) against startStoreServer().

Case 1, checkout to invoice. After loading #s=trial-annual-a, I set location.hash='#v=invoice&t=2026-12-01T00:00Z'. The h1 stayed 'Fictional Fitness Plus membership' and the URL became '#s=trial-annual-a&t=2026-12-01T00%3A00Z&m=none'. The invoice never shows. One detail differs from the claim: the claim says the URL keeps the invoice fragment, but the checkout's own hashchange handler actually rewrites it back to a checkout hash.

Case 2, invoice to checkout. On a fresh page at #v=invoice&t=2026-11-27T09:40Z the h1 is 'Invoice FSB-DEMO-0001'. After location.hash='#s=trial-annual-a' the h1 is

Fix: In Root, replace the `account` boolean with a view state ('checkout' | 'account' | 'invoice'), recomputed from window.location.hash in the hashchange handler. Render InvoiceApp only when that state is 'invoice', and pass it an onOpenCheckout that calls replaceState('#') and sets the view to 'checkout'. Optionally, InvoiceApp's own hashchange handler should ignore any hash for which isInvoiceHash is false, so it stops rewriting other routes back to #v=invoice.
