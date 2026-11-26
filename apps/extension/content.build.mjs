/**
 * Content-script build (ADR-010): one self-contained classic-script IIFE, no code splitting,
 * no runtime imports, written to `<outDir>/content.js`. The panel injects it on a user click via
 * chrome.scripting.executeScript({ files: ['content.js'] }); it is NOT a manifest content script.
 *
 * Optionally (test builds only) also builds the capture test harness extension page into
 * `<outDir>/test-pages/capture/capture-harness.html` (source: tests/fixtures/pages/extension-harness).
 *
 * Usage:  node apps/extension/content.build.mjs <outDir> [--harness]
 * API:    import { buildContent } from './content.build.mjs'; await buildContent(outDir, { harness })
 */
import { build } from 'vite';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..');

/** Identifiers that must never appear as calls in the shipped content script (T6). */
export const CONTENT_FORBIDDEN = [
  /\bfetch\s*\(/, /\bXMLHttpRequest\b/, /\bWebSocket\b/, /\bEventSource\b/, /\bsendBeacon\b/, /\bRTCPeerConnection\b/,
  /\bpostMessage\s*\(/, /\bnew\s+Image\s*\(/, /\bwindow\.open\s*\(/, /\blocation\.(assign|replace)\s*\(/, /\bimportScripts\b/,
  /\bnew\s+Function\s*\(/, /\beval\s*\(/, /\bdocument\.write\b/, /\binnerHTML\b/, /\bouterHTML\b/, /\binsertAdjacentHTML\b/,
  /\.src\s*=/, /\.href\s*=/, /\bsetAttribute\s*\(/, /\bappendChild\s*\(/, /\binsertBefore\s*\(/, /\bsendNativeMessage\b/,
  /\bconnectNative\b/,
];

export async function buildContent(outDir, { harness = false } = {}) {
  const out = resolve(outDir);
  if (!existsSync(out) || !statSync(out).isDirectory()) throw new Error(`[content] outDir does not exist: ${out} (run build.mjs first)`);
  await build({
    root: here, logLevel: 'warn', configFile: false, publicDir: false,
    resolve: { conditions: ['browser', 'import', 'module', 'default'] },
    build: {
      outDir: out, emptyOutDir: false, target: 'chrome138', minify: true, sourcemap: false, copyPublicDir: false,
      lib: { entry: join(here, 'src/content/capture.ts'), formats: ['iife'], name: 'sdContent', fileName: () => 'content.js' },
    },
  });
  const js = readFileSync(join(out, 'content.js'), 'utf8');
  const hits = CONTENT_FORBIDDEN.filter((re) => re.test(js)).map(String);
  if (hits.length) throw new Error(`[content] forbidden constructs in content.js: ${hits.join(', ')}`);
  console.log(`[content] ${join(out, 'content.js')} (${js.length} bytes)`);
  if (harness) {
    const root = join(repo, 'tests/fixtures/pages/extension-harness');
    await build({
      root, base: '/test-pages/capture/', logLevel: 'warn', configFile: false, publicDir: false,
      resolve: { conditions: ['browser', 'import', 'module', 'default'] },
      build: {
        outDir: join(out, 'test-pages', 'capture'), emptyOutDir: true, target: 'chrome138', modulePreload: false, minify: true, sourcemap: false,
        rollupOptions: { input: { 'capture-harness': join(root, 'capture-harness.html') } },
      },
    });
    console.log(`[content] harness: ${join(out, 'test-pages/capture/capture-harness.html')}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outDir = process.argv[2];
  if (!outDir) { console.error('usage: node apps/extension/content.build.mjs <outDir> [--harness]'); process.exit(64); }
  await buildContent(outDir, { harness: process.argv.includes('--harness') });
}
