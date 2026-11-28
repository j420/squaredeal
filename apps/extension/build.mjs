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
import { sourceHash } from './source-hash.mjs';
import { buildContent } from './content.build.mjs';
import { noticesCollector } from '../../scripts/third-party-notices.mjs';
import { recordsPersist } from './records-persist.mjs';

/**
 * Origins of the hosted FICTIONAL test store where the content script may skip the store's own
 * demo controls ([data-sd-demo-controls]). Exact https origins only, from the build environment
 * (owner sets it once Hosting exists, e.g. https://<project>.web.app). Never page-supplied.
 */
function demoStoreOrigins(variant) {
  const raw = (process.env.SD_DEMO_STORE_ORIGINS ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  for (const o of raw) if (!/^https:\/\/[a-z0-9.-]+$/.test(o)) throw new Error(`SD_DEMO_STORE_ORIGINS: not an exact https origin: ${o}`);
  return variant === 'test' ? [...raw, 'http://shop.sd-fixture.test'] : raw;
}

const here = dirname(fileURLToPath(import.meta.url));
const SYNTHETIC_CONFIG = { apiKey: 'test-not-a-real-key', projectId: 'sd-ci-synthetic', appId: '1:0:web:0' };

function ownerConfig() {
  const p = join(here, 'firebase.web-config.local.json'); // gitignored; public web config
  if (!existsSync(p)) return null;
  const c = JSON.parse(readFileSync(p, 'utf8'));
  for (const k of ['apiKey', 'projectId', 'appId']) if (typeof c[k] !== 'string' || !c[k]) throw new Error(`firebase config missing ${k}`);
  // Printable ASCII only (an invisible pasted character breaks request headers at runtime). Field name only.
  for (const k of ['apiKey', 'projectId', 'appId', 'authDomain']) if (c[k] !== undefined && (typeof c[k] !== 'string' || !/^[\x21-\x7E]{1,200}$/.test(c[k]))) throw new Error(`firebase config field ${k} has unexpected characters (printable ASCII only; re-type it)`);
  return { apiKey: c.apiKey, projectId: c.projectId, appId: c.appId, ...(c.authDomain ? { authDomain: c.authDomain } : {}) };
}

async function buildVariant(variant) {
  const out = join(here, 'dist', variant);
  rmSync(out, { recursive: true, force: true }); // never leave a stale tree behind (review M2)
  const config = variant === 'release' ? ownerConfig() : SYNTHETIC_CONFIG;
  if (!config) { console.error('[build] release: BLOCKED — apps/extension/firebase.web-config.local.json not present (owner action).'); return false; }
  rmSync(out, { recursive: true, force: true });
  // A9: one THIRD_PARTY_NOTICES.txt for every npm package bundled into this variant (pages + content.js).
  const notices = noticesCollector();
  const input = { panel: join(here, 'panel.html'), sw: join(here, 'src/sw.ts') };
  if (variant !== 'release') { input['sdk-probe'] = join(here, 'test-pages/sdk-probe.html'); input['nano-harness'] = join(here, 'test-pages/nano-harness.html'); input['records-harness'] = join(here, 'test-pages/records-harness.html'); input['ledger-harness'] = join(here, 'test-pages/ledger-harness.html'); }
  await build({
    root: here, logLevel: 'warn', configFile: false, plugins: [notices.plugin()],
    resolve: { conditions: ['browser', 'import', 'module', 'default'] },
    define: {
      __SD_FIREBASE_CONFIG__: JSON.stringify(config), __SD_DISABLE_HARDENING__: JSON.stringify(variant === 'control'),
      // F32: the panel offers "Untick add-on (preview)" only on these origins (same list as content.js).
      __SD_DEMO_STORE_ORIGINS__: JSON.stringify([...new Set(demoStoreOrigins(variant))].sort()),
      // F01/F23 fixture policy pack (fictional test shop): compiled into the TEST build only (ADR-0007).
      __SD_BUNDLE_TEST_PACKS__: JSON.stringify(variant === 'test'),
      // WP2 (F40/F19 e2e): the CI fake local adapter (test-pages/fake-local-port.ts), TEST build only.
      __SD_TEST_FAKE_LOCAL__: JSON.stringify(variant === 'test'),
      // F33 (WP2): encrypted on-device records. DEFAULT OFF in every build. 'on' only when the owner
      // builds with SD_RECORDS_PERSIST=1 (G4); the TEST build alone offers a per-page e2e opt-in.
      __SD_RECORDS_PERSIST__: JSON.stringify(recordsPersist(variant)),
    },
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
  writeFileSync(join(out, 'build-info.json'), JSON.stringify({ variant, sourceHash: sourceHash(), recordsPersist: recordsPersist(variant) }, null, 2) + '\n');
  await buildContent(out, { harness: variant === 'test', demoStoreOrigins: demoStoreOrigins(variant), plugins: [notices.plugin()] });
  notices.write(out, { output: `the Square Deal Chrome extension (${variant} build)` });
  console.log(`[build] ${variant}: ${out}`);
  return true;
}

const which = process.argv[2] ?? 'all';
const variants = which === 'all' ? ['release', 'test', 'control'] : [which];
let ok = true;
for (const v of variants) ok = (await buildVariant(v)) && ok;
// `all` (CI) still succeeds when only the release is blocked, but says so loudly; `release` fails.
if (!ok) { console.error('[build] RESULT: release BLOCKED — not a releasable build.'); if (which === 'release') process.exit(2); }
