/**
 * Extension build (ADR-010). Variants:
 *   release  – shipped build; requires owner-provided public Firebase web config; no test pages.
 *   test     – same code + CSP, synthetic config, plus test-pages/ (egress probes).
 *   control  – test build with the CSP REMOVED. Exists only to prove the egress harness can see
 *              leaks; it must make the security suite's leak assertions observe traffic.
 * Usage: node build.mjs [release|test|control|all]
 */
import { build } from 'vite';
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { EXTENSION_PAGES_CSP } from './csp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SYNTHETIC_CONFIG = { apiKey: 'test-not-a-real-key', projectId: 'sd-ci-synthetic', appId: '1:0:web:0' };

function ownerConfig() {
  const p = join(here, 'firebase.web-config.local.json'); // gitignored; public web config
  if (!existsSync(p)) return null;
  const c = JSON.parse(readFileSync(p, 'utf8'));
  for (const k of ['apiKey', 'projectId', 'appId']) if (typeof c[k] !== 'string' || !c[k]) throw new Error(`firebase config missing ${k}`);
  return { apiKey: c.apiKey, projectId: c.projectId, appId: c.appId, ...(c.authDomain ? { authDomain: c.authDomain } : {}) };
}

async function buildVariant(variant) {
  const out = join(here, 'dist', variant);
  const config = variant === 'release' ? ownerConfig() : SYNTHETIC_CONFIG;
  if (!config) { console.error('[build] release: BLOCKED — apps/extension/firebase.web-config.local.json not present (owner action).'); return false; }
  rmSync(out, { recursive: true, force: true });
  const input = { panel: join(here, 'panel.html'), sw: join(here, 'src/sw.ts') };
  if (variant !== 'release') { input['sdk-probe'] = join(here, 'test-pages/sdk-probe.html'); input['nano-harness'] = join(here, 'test-pages/nano-harness.html'); }
  await build({
    root: here, logLevel: 'warn', configFile: false,
    resolve: { conditions: ['browser', 'import', 'module', 'default'] },
    define: { __SD_FIREBASE_CONFIG__: JSON.stringify(config) },
    build: {
      outDir: out, emptyOutDir: true, target: 'chrome138', modulePreload: false, minify: true, sourcemap: false,
      rollupOptions: { input, output: { entryFileNames: (c) => (c.name === 'sw' ? 'sw.js' : 'assets/[name]-[hash].js'), chunkFileNames: 'assets/[name]-[hash].js', assetFileNames: 'assets/[name]-[hash][extname]' } },
    },
  });
  const manifest = JSON.parse(readFileSync(join(here, 'manifest.base.json'), 'utf8'));
  const pkg = JSON.parse(readFileSync(join(here, '..', '..', 'package.json'), 'utf8'));
  manifest.version = pkg.version;
  if (variant !== 'control') manifest.content_security_policy = { extension_pages: EXTENSION_PAGES_CSP };
  if (variant !== 'release') manifest.name = `Square Deal (${variant.toUpperCase()} BUILD — not for release)`;
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log(`[build] ${variant}: ${out}`);
  return true;
}

const which = process.argv[2] ?? 'all';
const variants = which === 'all' ? ['release', 'test', 'control'] : [which];
let ok = true;
for (const v of variants) ok = (await buildVariant(v)) && ok;
if (which === 'release' && !ok) process.exit(2);
