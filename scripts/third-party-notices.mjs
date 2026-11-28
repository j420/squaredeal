/**
 * THIRD_PARTY_NOTICES generator (submission audit A9). Lists every npm package whose code the
 * bundler actually put into a built output. Fully offline: nothing is fetched and no licence text is
 * written by hand. Output is sorted and has no timestamps or absolute paths, so builds stay
 * reproducible.
 *
 * - `noticesCollector()` returns a Vite/Rolldown plugin that records the module ids of every emitted
 *   chunk, plus `write(dir, opts)`. One collector can be shared by several builds that write into
 *   the same output directory (the extension's page build and content-script build).
 * - `noticesPlugin()` is the single-build form: it emits both files into the bundle.
 * - Each output gets `THIRD_PARTY_NOTICES.txt` and `THIRD_PARTY_NOTICES.inputs.json` (the bundled
 *   module ids relative to the repository, the output label and the text's sha256).
 *   `checkNotices(dir)` regenerates the text from those inputs and the installed packages and
 *   compares it byte for byte, so an edited, truncated or stale notices file fails verify:release.
 *
 * A package with no licence file of its own (the Firebase JS SDK packages ship none) is listed with
 * the licence its package.json declares and the copyright lines found in the bundled source files.
 * For Apache-2.0 the full licence text is appended once, copied from this repository's LICENSE
 * file (the unmodified Apache License 2.0 text). Any other licence without a file fails the build,
 * so a notice is never silently incomplete.
 */
import { readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const NOTICES_FILE = 'THIRD_PARTY_NOTICES.txt';
export const NOTICES_INPUTS_FILE = 'THIRD_PARTY_NOTICES.inputs.json';
export const NOTICES_HEADER = 'Square Deal: third-party software notices';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const LICENCE_FILE = /^(licen[cs]e|copying)(\.(md|txt|markdown))?$/i;
const NM = '/node_modules/';

/**
 * Package root for a module id inside node_modules, or null for workspace/own code.
 * Separator-agnostic: Vite/Rolldown hand us forward-slash ids even on Windows
 * (E:/squaredeal/node_modules/...), while ids we build with path.join use `\`. Matching on the
 * platform `sep` found NO npm package on Windows, so the notices silently listed only the bundler
 * (independent review, 28 Nov 2026). Node's fs accepts `/` on Windows, so the result is usable as is.
 */
export function packageRootOf(id) {
  const clean = id.split('?')[0].replace(/\\/g, '/');
  const i = clean.lastIndexOf(NM);
  if (i < 0) return null;
  const rest = clean.slice(i + NM.length).split('/');
  const take = rest[0]?.startsWith('@') ? 2 : 1;
  if (!rest[take - 1]) return null;
  return clean.slice(0, i + NM.length) + rest.slice(0, take).join('/');
}

/**
 * Packages every Square Deal output bundles (extension panel and hosted web app alike). If one is
 * missing from the notices, package detection is broken: fail closed rather than ship an incomplete
 * licence notice that still "matches" its own (equally incomplete) build record.
 */
export const REQUIRED_NOTICE_PACKAGES = ['firebase', 'react', 'zod'];

/**
 * Bundler-injected virtual modules (`\0vite/...`, `\0rolldown/runtime.js`) are code from the build
 * tool itself; attribute them to the installed tool package.
 */
function virtualOwner(id) {
  if (!id.startsWith('\0')) return null;
  const viteRoot = dirname(createRequire(join(repo, 'apps/web/package.json')).resolve('vite/package.json'));
  if (id.startsWith('\0vite/')) return viteRoot;
  if (id.startsWith('\0rolldown/')) return dirname(createRequire(join(viteRoot, 'package.json')).resolve('rolldown/package.json'));
  return null;
}

function copyrightLines(files) {
  const lines = new Set();
  for (const f of files) {
    if (!existsSync(f)) continue;
    for (const m of readFileSync(f, 'utf8').matchAll(/^[\s/*#!]*(Copyright (?:\(c\) |©\s*)?\d{4}[^\n*]*?)\s*(?:\*\/)?\s*$/gim)) lines.add(m[1].trim());
  }
  return [...lines].sort();
}

/** Resolve package info from module ids. Unattributed virtual ids are returned separately. */
export function packagesFor(ids) {
  const byRoot = new Map();
  const unknownVirtual = new Set();
  for (const id of ids) {
    const root = virtualOwner(id) ?? packageRootOf(id);
    if (!root) { if (id.startsWith('\0')) unknownVirtual.add(id); continue; }
    if (!byRoot.has(root)) byRoot.set(root, new Set());
    if (!id.startsWith('\0')) byRoot.get(root).add(id.split('?')[0]);
  }
  if (unknownVirtual.size) throw new Error(`[notices] cannot attribute bundler module(s): ${[...unknownVirtual].map((x) => JSON.stringify(x)).join(', ')}`);
  const byKey = new Map();
  for (const [root, files] of byRoot) {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const key = `${pkg.name}@${pkg.version}`;
    if (byKey.has(key)) { for (const f of files) byKey.get(key).files.add(f); continue; }
    const licenceFiles = readdirSync(root).filter((f) => LICENCE_FILE.test(f)).sort();
    const licence = typeof pkg.license === 'string' ? pkg.license : (pkg.license?.type ?? 'UNDECLARED');
    byKey.set(key, { name: pkg.name, version: pkg.version, licence, root, licenceFiles, files: new Set(files) });
  }
  return [...byKey.values()].sort((a, b) => (a.name === b.name ? a.version.localeCompare(b.version) : a.name < b.name ? -1 : 1));
}

/** Deterministic notices text for the given module ids. */
export function renderNotices(ids, { output } = {}) {
  const pkgs = packagesFor(ids);
  const rule = '='.repeat(78);
  const out = [
    NOTICES_HEADER, '',
    `This file lists the third-party open-source packages whose code is bundled into ${output ?? 'this build'}.`,
    'Square Deal itself is licensed under the Apache License, Version 2.0. Each package below remains under',
    'its own licence. Where an installed package ships a licence file, its text is copied from that file.',
    'Where it ships none, the package is listed with the licence its package.json declares and the copyright',
    'lines found in its bundled source files; for Apache-2.0 the licence text is copied once, at the end, from',
    'the Square Deal repository LICENSE file. Nothing was retrieved online.',
    '',
    'Packages:',
    ...pkgs.map((p) => `  - ${p.name} ${p.version} (${p.licence})`),
    '',
  ];
  let needsApache = false;
  for (const p of pkgs) {
    out.push(rule, `${p.name} ${p.version}`, `Licence (package.json): ${p.licence}`);
    if (p.licenceFiles.length) {
      for (const f of p.licenceFiles) out.push(`Licence file: ${f}`, '', readFileSync(join(p.root, f), 'utf8').replace(/\r\n/g, '\n').trimEnd(), '');
      continue;
    }
    if (p.licence !== 'Apache-2.0') throw new Error(`[notices] ${p.name}@${p.version}: no licence file and licence "${p.licence}" has no bundled text`);
    needsApache = true;
    const cr = copyrightLines([...p.files]);
    out.push('The installed package contains no licence file. Copyright notices found in its bundled source files:');
    out.push(...(cr.length ? cr.map((l) => `  ${l}`) : ['  (none found)']));
    out.push('The Apache License 2.0 text is reproduced at the end of this file.', '');
  }
  if (needsApache) {
    out.push(rule, 'Apache License 2.0 (text from the Square Deal repository LICENSE file)', '', readFileSync(join(repo, 'LICENSE'), 'utf8').replace(/\r\n/g, '\n').trimEnd(), '');
  }
  return out.join('\n');
}

function recordChunks(ids) {
  return {
    generateBundle(_opts, bundle) {
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const id of chunk.moduleIds ?? Object.keys(chunk.modules ?? {})) ids.add(id);
      }
    },
  };
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex');

/** The recorded inputs plus the rendered text for one output. Module ids are stored repo-relative. */
export function noticesArtifacts(ids, { output } = {}) {
  const text = renderNotices(ids, { output });
  const modules = [...new Set([...ids].filter((id) => id.startsWith('\0') || packageRootOf(id)).map((id) => (id.startsWith('\0') ? id : relative(repo, id.split('?')[0]).split(sep).join('/'))))].sort();
  const inputs = JSON.stringify({ format: 1, output: output ?? null, sha256: sha256(text), modules }, null, 2) + '\n';
  return { text, inputs };
}

/**
 * Problems with the notices in a built output directory ([] = OK): both files present, and the text
 * equal byte for byte to the text regenerated from the recorded inputs and the installed packages.
 */
export function checkNotices(dir, label = dir) {
  const txt = join(dir, NOTICES_FILE);
  const inp = join(dir, NOTICES_INPUTS_FILE);
  if (!existsSync(txt)) return [`${label}: ${NOTICES_FILE} missing (third-party licence notices)`];
  if (!existsSync(inp)) return [`${label}: ${NOTICES_INPUTS_FILE} missing (cannot regenerate the notices)`];
  let rec;
  try { rec = JSON.parse(readFileSync(inp, 'utf8')); } catch { return [`${label}: ${NOTICES_INPUTS_FILE} is not valid JSON`]; }
  const okModule = (m) => typeof m === 'string' && (m.startsWith('\0') || (m.startsWith('node_modules/') && !isAbsolute(m) && !m.split('/').includes('..')));
  if (rec?.format !== 1 || typeof rec.sha256 !== 'string' || !Array.isArray(rec.modules) || rec.modules.length === 0 || !rec.modules.every(okModule)) {
    return [`${label}: ${NOTICES_INPUTS_FILE} has an unexpected shape`];
  }
  const actual = readFileSync(txt, 'utf8');
  const problems = [];
  if (sha256(actual) !== rec.sha256) problems.push(`${label}: ${NOTICES_FILE} sha256 differs from the build record (edited or truncated)`);
  let expected;
  try { expected = renderNotices(rec.modules.map((m) => (m.startsWith('\0') ? m : join(repo, m))), { output: rec.output ?? undefined }); }
  catch (e) { return [...problems, `${label}: cannot regenerate the notices (${e instanceof Error ? e.message : 'error'})`]; }
  if (expected !== actual) problems.push(`${label}: ${NOTICES_FILE} differs from the regenerated text (edited, truncated or stale)`);
  for (const pkg of REQUIRED_NOTICE_PACKAGES)
    if (!new RegExp(`^  - ${pkg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\S+ \\(`, 'm').test(actual)) problems.push(`${label}: ${NOTICES_FILE} does not list ${pkg} (package detection failed; notices incomplete)`);
  return problems;
}

/** Shared collector for several builds into one output directory. */
export function noticesCollector() {
  const ids = new Set();
  return {
    plugin: () => ({ name: 'sd-third-party-notices-collect', ...recordChunks(ids) }),
    write(dir, opts) {
      const { text, inputs } = noticesArtifacts(ids, opts);
      writeFileSync(join(dir, NOTICES_FILE), text);
      writeFileSync(join(dir, NOTICES_INPUTS_FILE), inputs);
    },
  };
}

/** Single-build plugin: emits THIRD_PARTY_NOTICES.txt at the root of the build output. */
export function noticesPlugin({ output } = {}) {
  const ids = new Set();
  const rec = recordChunks(ids);
  return {
    name: 'sd-third-party-notices',
    enforce: 'post',
    generateBundle(opts, bundle) {
      rec.generateBundle.call(this, opts, bundle);
      const { text, inputs } = noticesArtifacts(ids, { output });
      this.emitFile({ type: 'asset', fileName: NOTICES_FILE, source: text });
      this.emitFile({ type: 'asset', fileName: NOTICES_INPUTS_FILE, source: inputs });
    },
  };
}
