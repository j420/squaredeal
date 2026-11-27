import { defineConfig } from '@playwright/test';
// UX polish before/after screenshots (evidence only; not CI). From a repo root after `pnpm build`:
//   UX_LABEL=after pnpm exec playwright test -c evidence/ux-polish/playwright.config.ts
export default defineConfig({
  timeout: 300_000, workers: 1, reporter: [['list']], testDir: '.', testMatch: /ux-shots\.spec\.ts$/, use: { trace: 'off', actionTimeout: 10_000 },
});
