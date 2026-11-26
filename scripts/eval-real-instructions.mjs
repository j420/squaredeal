#!/usr/bin/env node
/**
 * `pnpm eval:real` — real-model evaluation cannot run in CI or in the build container (no
 * Gemini Nano, no Firebase project). This prints the owner-run procedures instead of pretending.
 */
console.log(`Square Deal real-model evaluation (owner-run; NOT executed by this command)

1. Real on-device (Gemini Nano via Firebase AI Logic):  docs/owner-runbook-g0b.md
   - pnpm build, load apps/extension/dist/test unpacked, open test-pages/nano-harness.html,
     Arm, Run (5 runs per case), Save JSON; repeat offline; commit reports under evidence/g0b/.
2. Real cloud (Firebase AI Logic + App Check, synthetic/public text only):  docs/owner-runbook-g0c.md
3. Results are recorded in docs/STATUS.md exactly as measured (k/N per field, failures included).
`);
process.exitCode = 0;
