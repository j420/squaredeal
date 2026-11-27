import { defineConfig } from '@playwright/test';

// Uses the preinstalled Chromium (Chrome for Testing 158) via @playwright/test 1.63.0. Extensions
// load only with channel 'chromium' (the default headless shell silently ignores them).
export default defineConfig({
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
  use: { trace: 'off' },
  projects: [
    { name: 'security', testDir: 'tests/security' },
    { name: 'e2e', testDir: 'tests/e2e' },
    { name: 'records-browser', testDir: 'packages/records/test/browser' },
    { name: 'studio', testDir: 'apps/web/studio/test', testMatch: /studio-.*\.spec\.ts$/ },
    { name: 'hybrid', testDir: 'apps/web/hybrid/test', testMatch: /hybrid-.*\.spec\.ts$/ },
  ],
});
