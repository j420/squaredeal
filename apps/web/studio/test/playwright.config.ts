/**
 * Studio smoke (lane F). tests/e2e is not in this lane's ownership, so the spec lives here.
 * Prerequisite: `cd apps/web && npx vite build` (no VITE_FIREBASE_CONFIG → "not configured").
 * Run: npx playwright test --config apps/web/studio/test/playwright.config.ts --trace off
 */
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: /studio-.*\.spec\.ts$/,
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
  use: { trace: 'off' },
});
