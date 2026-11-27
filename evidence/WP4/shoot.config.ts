import { defineConfig } from '@playwright/test';
// WP4 evidence screenshots only (not part of any test project). See shoot.spec.ts.
export default defineConfig({ testDir: '.', testMatch: /shoot\.spec\.ts$/, timeout: 60_000, workers: 1, reporter: [['list']], use: { trace: 'off' } });
