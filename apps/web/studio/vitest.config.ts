/**
 * Studio tests (lane F). The root `unit` project does not include apps/web/studio/test yet
 * (requested from the lead); run with: npx vitest run --config apps/web/studio/vitest.config.ts
 */
import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  resolve: { conditions: ['browser', 'import', 'module', 'default'] },
  test: { include: ['test/**/*.test.ts', 'test/**/*.test.tsx'], environment: 'jsdom', testTimeout: 30000 },
});
