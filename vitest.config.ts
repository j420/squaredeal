import { defineConfig } from 'vitest/config';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

// The browser ESM build of @firebase/ai (what Vite bundles into the extension). Resolved from the
// ai-local package so it is the exact pinned version, not a guess.
const req = createRequire(new URL('./packages/ai-local/package.json', import.meta.url));
const firebasePkg = dirname(req.resolve('firebase/package.json'));
const reqFb = createRequire(join(firebasePkg, 'package.json'));
const aiBrowserEsm = join(dirname(reqFb.resolve('@firebase/ai/package.json')), 'dist/esm/index.esm.js');

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['packages/*/test/**/*.test.ts', 'packages/*/test/**/*.test.tsx', 'apps/*/test/**/*.test.ts', 'apps/*/test/**/*.test.tsx'], exclude: ['**/*.browser-sdk.test.ts', '**/node_modules/**'], environment: 'node' } },
      {
        // Resolve packages with the 'browser' export condition so @firebase/ai uses the same
        // build the extension bundles (the Node build has no Chrome adapter at all).
        resolve: { conditions: ['browser', 'import', 'module', 'default'], alias: [{ find: /^@firebase\/ai$/, replacement: aiBrowserEsm }] },
        test: {
          name: 'unit-browser-sdk', include: ['packages/*/test/**/*.browser-sdk.test.ts'], environment: 'node',
          server: { deps: { inline: [/[\\/]@?firebase[\\/]/] } },
        },
      },
      {
        // Hosted studio tests (lane F; review M-6): jsdom, browser export conditions.
        resolve: { conditions: ['browser', 'import', 'module', 'default'] },
        test: { name: 'studio', include: ['apps/web/studio/test/**/*.test.ts', 'apps/web/studio/test/**/*.test.tsx'], environment: 'jsdom', testTimeout: 30000 },
      },
      {
        // D1 hosted hybrid fixture route: jsdom, browser export conditions; fake generators are test-only.
        resolve: { conditions: ['browser', 'import', 'module', 'default'] },
        test: { name: 'hybrid', include: ['apps/web/hybrid/test/**/*.test.ts', 'apps/web/hybrid/test/**/*.test.tsx'], environment: 'jsdom', testTimeout: 30000 },
      },
      { test: { name: 'property', include: ['packages/*/test/**/*.prop.ts', 'apps/extension/test/**/*.prop.ts'], environment: 'node', testTimeout: 60000 } },
    ],
  },
});
