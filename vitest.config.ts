import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['packages/*/test/**/*.test.ts', 'apps/*/test/**/*.test.ts'], environment: 'node' } },
      { test: { name: 'property', include: ['packages/*/test/**/*.prop.ts'], environment: 'node', testTimeout: 60000 } },
    ],
  },
});
