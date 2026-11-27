import { defineConfig } from '@playwright/test';
// Judge-walkthrough harness (evidence only; not part of CI or the release suite). Run from the repo root
// after `pnpm build`:
//   pnpm exec playwright test -c evidence/judge-walkthrough/playwright.config.ts
export default defineConfig({
  timeout: 300_000, workers: 1, reporter: [['list']], testDir: '.', testMatch: /walk-.*\.spec\.ts$/, use: { trace: 'off', actionTimeout: 8_000 },
});
