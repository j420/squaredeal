/**
 * Content-script build (ADR-010): one self-contained classic-script IIFE, no code splitting,
 * no runtime imports, written to `<outDir>/content.js`. The panel injects it on a user click via
 * chrome.scripting.executeScript({ files: ['content.js'] }); it is NOT a manifest content script.
 *
 * Optionally (test builds only) also builds the capture test harness extension page into
 * `<outDir>/test-pages/capture/capture-harness.html` (source: tests/fixtures/pages/extension-harness).
 *
 * `plugins`: extra Vite plugins for both builds (build.mjs passes its THIRD_PARTY_NOTICES collector).
 *
 * `demoStoreOrigins`: exact http(s) origins of the fictional demo store (lane D) on which the
 * `[data-sd-demo-controls]` harness UI is excluded from capture. Default []: never excluded.
 *
 * Usage:  node apps/extension/content.build.mjs <outDir> [--harness] [--demo-origin=<origin>]...
 * API:    import { buildContent } from './content.build.mjs'; await buildContent(outDir, { harness, demoStoreOrigins })
 */
import { build } from 'vite';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { isMainModule } from '../../scripts/node-bin.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..');

/** Identifiers that must never appear as calls in the shipped content script (T6). */
export const CONTENT_FORBIDDEN = [
  /\bfetch\s*\(/, /\bXMLHttpRequest\b/, /\bWebSocket\b/, /\bEventSource\b/, /\bsendBeacon\b/, /\bRTCPeerConnection\b/,
  /\bpostMessage\s*\(/, /\bnew\s+Image\s*\(/, /\bwindow\.open\s*\(/, /\blocation\.(assign|replace)\s*\(/, /\bimportScripts\b/,
  /\bnew\s+Function\s*\(/, /\beval\s*\(/, /\bdocument\.write\b/, /\binnerHTML\b/, /\bouterHTML\b/, /\binsertAdjacentHTML\b/,
  /\.src\s*=/, /\.href\s*=/, /\bsetAttribute\s*\(/, /\bappendChild\s*\(/, /\binsertBefore\s*\(/, /\bsendNativeMessage\b/,
  /\bconnectNative\b/,
  // Review L4: dynamic code loading, workers, and anything that could act on the page.
  /\bimport\s*\(/, /\bnew\s+(Shared)?Worker\b/, /\.submit\s*\(/, /\brequestSubmit\b/, /\.click\s*\(/,
  /\.dispatchEvent\s*\(/, /\.focus\s*\(/, /\bscrollTo\b/, /\bscrollBy\b/, /\.scrollIntoView\s*\(/, /\bscrollIntoViewIfNeeded\b/,
  // F25: the only selection change is removeAllRanges + addRange (CONTENT_SINGLE_SITE); no other selection writes.
  /\bselectAllChildren\b/, /\bsetBaseAndExtent\b/, /\bdeleteFromDocument\b/, /\.collapseToStart\b/, /\.collapseToEnd\b/,
  // Review N2: no other scroll, selection, caret, range-write, editing-mode, fragment or focus constructs.
  /\.scroll\s*\(/, /\.scrollTo\s*\(/, /\.scroll(Top|Left)\s*=[^=]/, /\.select\s*\(\s*\)/, /\bsetSelectionRange\b/,
  /\.(collapse|modify|setPosition)\s*\(/, /\bremoveRange\b/,
  // Selection#extend by receiver (zod's own `.extend(` on schemas is not a Selection call): prototype
  // extraction, or a call on getSelection()'s result.
  /Selection\.prototype\.(collapse|extend|modify|removeRange|setPosition|empty)\b/, /getSelection\(\)\??\.(extend|empty)\s*\(/,
  /\b(surroundContents|insertNode|deleteContents|extractContents)\b/,
  /\.contentEditable\s*=[^=]/, /\.designMode\s*=[^=]/, /\.hash\s*=[^=]/, /\.blur\s*\(/, /\bfocus\.call\b/, /\bprototype\.(focus|blur)\b/,
  // F32 (action.ts may dispatch only plain `input`/`change` Events on one checkbox): no synthetic
  // pointer/keyboard/submit events, no form/selection APIs, no unload hooks.
  /\b(Mouse|Pointer|Keyboard|Submit|Touch|Wheel|Drag|Focus|Composition)Event\b/, /\.reset\s*\(/, /\.showPicker\s*\(/,
  /\.setRangeText\s*\(/, /\.execCommand\s*\(/, /\bbeforeunload\b/, /\.forms\b/,
];

/**
 * F25 "Show on page": page effects that may appear at most ONCE in the shipped content script — the
 * single audited site in src/content/show-on-page.ts, which calls them through prototype references
 * (never `.scrollIntoView(`, which CONTENT_FORBIDDEN bans). Selection and scrolling do not write the DOM.
 */
export const CONTENT_SINGLE_SITE = [/\bscrollIntoView\b/g, /\baddRange\b/g, /\bremoveAllRanges\b/g];
/** Patterns of CONTENT_SINGLE_SITE that appear more than once in `js` (as strings, for messages). */
export function singleSiteViolations(js) {
  return CONTENT_SINGLE_SITE.filter((re) => (js.match(re) ?? []).length > 1).map((re) => `${String(re)} x${(js.match(re) ?? []).length}`);
}

function checkOrigins(list) {
  for (const o of list) {
    let u;
    try { u = new URL(o); } catch { throw new Error(`[content] invalid demo origin: ${o}`); }
    if (!/^https?:$/.test(u.protocol) || u.origin !== o) throw new Error(`[content] demo origin must be an exact http(s) origin: ${o}`);
  }
  return [...new Set(list)].sort();
}

export async function buildContent(outDir, { harness = false, demoStoreOrigins = [], plugins = [] } = {}) {
  const out = resolve(outDir);
  const origins = checkOrigins(demoStoreOrigins);
  if (!existsSync(out) || !statSync(out).isDirectory()) throw new Error(`[content] outDir does not exist: ${out} (run build.mjs first)`);
  await build({
    root: here, logLevel: 'warn', configFile: false, publicDir: false, plugins,
    resolve: { conditions: ['browser', 'import', 'module', 'default'] },
    define: { __SD_DEMO_STORE_ORIGINS__: JSON.stringify(origins) },
    build: {
      outDir: out, emptyOutDir: false, target: 'chrome138', minify: true, sourcemap: false, copyPublicDir: false,
      lib: { entry: join(here, 'src/content/capture.ts'), formats: ['iife'], name: 'sdContent', fileName: () => 'content.js' },
    },
  });
  const js = readFileSync(join(out, 'content.js'), 'utf8');
  const hits = CONTENT_FORBIDDEN.filter((re) => re.test(js)).map(String);
  if (hits.length) throw new Error(`[content] forbidden constructs in content.js: ${hits.join(', ')}`);
  const many = singleSiteViolations(js);
  if (many.length) throw new Error(`[content] F25 single-site constructs used more than once in content.js: ${many.join(', ')}`);
  console.log(`[content] ${join(out, 'content.js')} (${js.length} bytes; demo-store origins: ${origins.length ? origins.join(', ') : 'none'})`);
  if (harness) {
    const root = join(repo, 'tests/fixtures/pages/extension-harness');
    await build({
      root, base: '/test-pages/capture/', logLevel: 'warn', configFile: false, publicDir: false, plugins,
      resolve: { conditions: ['browser', 'import', 'module', 'default'] },
      build: {
        outDir: join(out, 'test-pages', 'capture'), emptyOutDir: true, target: 'chrome138', modulePreload: false, minify: true, sourcemap: false,
        rollupOptions: { input: { 'capture-harness': join(root, 'capture-harness.html') } },
      },
    });
    console.log(`[content] harness: ${join(out, 'test-pages/capture/capture-harness.html')}`);
  }
}

if (isMainModule(import.meta.url)) {
  const outDir = process.argv[2];
  if (!outDir) { console.error('usage: node apps/extension/content.build.mjs <outDir> [--harness]'); process.exit(64); }
  const demoStoreOrigins = process.argv.filter((a) => a.startsWith('--demo-origin=')).map((a) => a.slice('--demo-origin='.length));
  await buildContent(outDir, { harness: process.argv.includes('--harness'), demoStoreOrigins });
}
