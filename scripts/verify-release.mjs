#!/usr/bin/env node
/**
 * Release bundle audit (ADR-002/010). Fails if the release extension:
 *  - is missing (release BLOCKED until owner config exists — reported, exit 2),
 *  - lacks the exact normative CSP or adds risky manifest keys,
 *  - contains test pages, test-kit/fake code, oracle markers, debug tokens or forbidden Firebase
 *    modules (App Check/reCAPTCHA, Installations, Remote Config, Analytics, Auth, Firestore).
 * Also checks the TEST build the same way except for test pages, so CI exercises the scanner.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { EXTENSION_PAGES_CSP } from '../apps/extension/csp.mjs';

const FORBIDDEN_MARKERS = [
  ['recaptcha', 'App Check / reCAPTCHA code in private build'],
  ['FIREBASE_APPCHECK_DEBUG_TOKEN', 'App Check debug token handling'],
  ['firebaseinstallations.googleapis.com', 'Firebase Installations'],
  ['firebaseremoteconfig.googleapis.com', 'Remote Config'],
  ['google-analytics.com', 'Analytics'],
  ['identitytoolkit.googleapis.com', 'Auth'],
  ['firestore.googleapis.com', 'Firestore'],
  ['makeFakeLanguageModel', 'test kit fake'],
  ['makeRecordingFetch', 'test kit fake'],
  ['SDCANARY-', 'canary marker'],
  ['__SD_ORACLE__', 'oracle answer key'],
  ['ORACLE_EXPECTED', 'oracle answer key'],
  ['sdk-probe', 'egress probe page'],
  ['nano-harness', 'owner harness page'],
  ['N1_harness', 'owner harness prompt'],
];
const ALLOWED_MANIFEST_KEYS = new Set(['manifest_version', 'name', 'description', 'version', 'minimum_chrome_version', 'action', 'side_panel', 'background', 'permissions', 'externally_connectable', 'content_security_policy', 'icons', 'optional_permissions', 'host_permissions', 'key']);

function walk(dir) { return readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : [p]; }); }

function audit(variant) {
  const root = join('apps/extension/dist', variant);
  const problems = [];
  if (!existsSync(join(root, 'manifest.json'))) return { problems: [`${variant}: build missing`], files: [] };
  const m = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8'));
  if (m.content_security_policy?.extension_pages !== EXTENSION_PAGES_CSP) problems.push('CSP differs from normative policy');
  for (const k of Object.keys(m)) if (!ALLOWED_MANIFEST_KEYS.has(k)) problems.push(`unexpected manifest key: ${k}`);
  if (m.web_accessible_resources) problems.push('web_accessible_resources present');
  if (JSON.stringify(m.externally_connectable) !== '{"ids":[]}') problems.push('externally_connectable not locked down');
  if ((m.host_permissions ?? []).some((h) => h.includes('<all_urls>') || h.startsWith('*://*/'))) problems.push('broad host permission');
  const files = walk(root);
  for (const f of files) {
    const rel = f.slice(root.length + 1);
    if (variant === 'release' && rel.startsWith('test-pages')) problems.push(`test page shipped: ${rel}`);
    if (!/\.(js|html|css|json)$/.test(f)) continue;
    const text = readFileSync(f, 'utf8');
    for (const [marker, why] of FORBIDDEN_MARKERS) {
      if (variant !== 'release' && ['sdk-probe', 'SDCANARY-', 'nano-harness', 'N1_harness'].includes(marker) && (rel.startsWith('test-pages') || rel.includes('sdk-probe') || rel.includes('nano-harness'))) continue;
      if (text.includes(marker)) problems.push(`${rel}: ${why} (${marker})`);
    }
    if (/\beval\(|new Function\(/.test(text)) problems.push(`${rel}: eval/new Function`);
  }
  return { problems, files };
}

let failed = false;
for (const variant of ['test', 'release']) {
  if (variant === 'release' && !existsSync('apps/extension/dist/release/manifest.json')) {
    console.log('verify:release — release build: BLOCKED (owner Firebase web config not provided). Not a pass.');
    failed = true; continue;
  }
  const { problems, files } = audit(variant);
  if (problems.length) { failed = true; console.log(`verify:release — ${variant}: FAIL`); for (const p of problems) console.log('  - ' + p); }
  else {
    const h = createHash('sha256'); for (const f of files.sort()) h.update(f).update(readFileSync(f));
    console.log(`verify:release — ${variant}: OK (${files.length} files, tree sha256 ${h.digest('hex').slice(0, 16)}…)`);
  }
}
process.exit(failed ? 1 : 0);
