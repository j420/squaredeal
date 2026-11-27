/**
 * Hosted web (Firebase Hosting): fictional test store (store/, lane D) and public policy studio
 * (studio/, lane F) as separate pages. Arbitrary judge text never reaches the cloud (ADR-014).
 */
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
// A9: THIRD_PARTY_NOTICES.txt for the npm packages bundled into dist (offline, from node_modules).
import { noticesPlugin } from '../../scripts/third-party-notices.mjs';

const pages: Record<string, string> = {};
for (const name of ['store', 'studio', 'preview']) {
  const p = resolve(__dirname, name, 'index.html');
  if (existsSync(p)) pages[name] = p;
}

export default defineConfig({
  plugins: [react(), noticesPlugin({ output: 'the Square Deal web app (apps/web/dist: store, web preview, policy studio)' })],
  resolve: { conditions: ['browser', 'import', 'module', 'default'] },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2022', rollupOptions: { input: pages } },
});
