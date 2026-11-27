#!/usr/bin/env node
/**
 * Release bundle audit (ADR-002/010). Fails if the release extension:
 *  - is missing (release BLOCKED until owner config exists — reported, exit 2),
 *  - lacks the exact normative CSP or adds risky manifest keys,
 *  - contains test pages, test-kit/fake code, oracle markers, debug tokens or forbidden Firebase
 *    modules (App Check/reCAPTCHA, Installations, Remote Config, Analytics, Auth, Firestore).
 *  - contains the fictional-shop fixture policy pack (ADR-0007: compiled into the TEST build only).
 *  - lacks THIRD_PARTY_NOTICES.txt (A9: licences of the bundled npm packages; also required in apps/web/dist).
 * Also checks the TEST build the same way except for test pages and the fixture pack, so CI
 * exercises the scanner; the CONTROL build (if present) is checked for the fixture pack only.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { EXTENSION_PAGES_CSP } from '../apps/extension/csp.mjs';
import { NOTICES_FILE, NOTICES_HEADER } from './third-party-notices.mjs';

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
  ['test-not-a-real-key', 'synthetic test config in release'],
  ['sd-ci-synthetic', 'synthetic test config in release'],
  ['nano-harness', 'owner harness page'],
  ['records-harness', 'records harness page'],
  ['N1_harness', 'owner harness prompt'],
];
/** Markers of the test-only fixture policy pack (apps/extension/src/panel/packs/). */
const FIXTURE_PACK_MARKERS = ['pk_sd-fixture-shop-brightline', 'fictional-brightline-annual-terms'];
function fixturePackHits(root) {
  if (!existsSync(root)) return [];
  return walk(root).filter((f) => /\.(js|html|css|json)$/.test(f))
    .flatMap((f) => FIXTURE_PACK_MARKERS.filter((m) => readFileSync(f, 'utf8').includes(m)).map((m) => `${f.slice(root.length + 1)}: test-only fixture policy pack shipped (${m})`));
}
const ALLOWED_MANIFEST_KEYS = new Set(['manifest_version', 'name', 'description', 'version', 'minimum_chrome_version', 'action', 'side_panel', 'background', 'permissions', 'externally_connectable', 'content_security_policy', 'icons', 'optional_permissions', 'host_permissions', 'key']);

import { sourceHash } from '../apps/extension/source-hash.mjs';
import { CONTENT_FORBIDDEN, singleSiteViolations } from '../apps/extension/content.build.mjs';

/** A9: the built output must ship the third-party licence notices written by the build. */
function noticesProblems(root, label) {
  const p = join(root, NOTICES_FILE);
  if (!existsSync(p)) return [`${label}: ${NOTICES_FILE} missing (third-party licence notices)`];
  const text = readFileSync(p, 'utf8');
  if (!text.startsWith(NOTICES_HEADER)) return [`${label}: ${NOTICES_FILE} has an unexpected header`];
  if (!/^ {2}- \S+ \S+ \(.+\)$/m.test(text)) return [`${label}: ${NOTICES_FILE} lists no packages`];
  return [];
}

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
  // H2: permissions are an exact allowlist; any host/optional permission needs an ADR first.
  const EXPECTED_PERMISSIONS = ['activeTab', 'scripting', 'sidePanel'];
  if (JSON.stringify([...(m.permissions ?? [])].sort()) !== JSON.stringify(EXPECTED_PERMISSIONS)) problems.push(`permissions differ from allowlist: ${JSON.stringify(m.permissions)}`);
  for (const k of ['host_permissions', 'optional_permissions', 'optional_host_permissions', 'content_scripts', 'oauth2', 'key']) if (m[k] !== undefined) problems.push(`${k} present without ADR allowlist`);
  // M2: the tree must come from the current sources (stamp written by build.mjs).
  if (variant === 'release') {
    const stampPath = join(root, 'build-info.json');
    if (!existsSync(stampPath)) problems.push('build-info.json stamp missing');
    else if (JSON.parse(readFileSync(stampPath, 'utf8')).sourceHash !== sourceHash()) problems.push('stale build: source hash differs from current sources');
  }
  const files = walk(root);
  for (const f of files) {
    const rel = f.slice(root.length + 1);
    if (variant === 'release' && rel.startsWith('test-pages')) problems.push(`test page shipped: ${rel}`);
    if (!/\.(js|html|css|json)$/.test(f)) continue;
    const text = readFileSync(f, 'utf8');
    const testOnlyAsset = rel.startsWith('test-pages') || rel.includes('sdk-probe') || rel.includes('nano-harness') || rel.includes('records-harness');
    for (const [marker, why] of FORBIDDEN_MARKERS) {
      // The test build legitimately carries the synthetic config and its probe/harness pages.
      if (variant !== 'release' && (marker === 'test-not-a-real-key' || marker === 'sd-ci-synthetic')) continue;
      if (variant !== 'release' && ['sdk-probe', 'SDCANARY-', 'nano-harness', 'N1_harness', 'records-harness'].includes(marker) && testOnlyAsset) continue;
      if (text.includes(marker)) problems.push(`${rel}: ${why} (${marker})`);
    }
    if (/\beval\(|new Function\(/.test(text)) problems.push(`${rel}: eval/new Function`);
    // H1: channels the CSP does not govern must not appear outside the boot hardening code.
    if (variant === 'release' || !testOnlyAsset) {
      if (/new RTCPeerConnection|webkitRTCPeerConnection\(/.test(text)) problems.push(`${rel}: WebRTC constructor`);
      if (/\btabs\.(create|update)\(|windows\.create\(|sendNativeMessage|connectNative|downloads\.download/.test(text)) problems.push(`${rel}: CSP-bypassing chrome API call`);
    }
  }
  // Content script (lane C): classic IIFE, no module syntax, no egress/sink constructs.
  const contentPath = join(root, 'content.js');
  if (!existsSync(contentPath)) problems.push('content.js missing');
  else {
    const c = readFileSync(contentPath, 'utf8');
    if (!c.trimStart().startsWith('(function(')) problems.push('content.js is not a self-contained IIFE');
    if (/^\s*(import|export)\s/m.test(c)) problems.push('content.js contains module syntax');
    for (const f of CONTENT_FORBIDDEN) { const re = f instanceof RegExp ? f : null; const hit = re ? re.test(c) : c.includes(String(f)); if (hit) problems.push(`content.js: forbidden construct ${String(f)}`); }
    for (const v of singleSiteViolations(c)) problems.push(`content.js: F25 single-site construct used more than once: ${v}`);
  }
  if (variant === 'release') problems.push(...fixturePackHits(root));
  problems.push(...noticesProblems(root, variant));
  // The runtime egress hardening must be present (not compiled out) in shipped builds.
  const all = files.filter((f) => f.endsWith('.js')).map((f) => readFileSync(f, 'utf8')).join('\n');
  if (!all.includes('is disabled in Square Deal private pages')) problems.push('runtime egress hardening missing from bundle');
  return { problems, files };
}

let failed = false;
// The control build must not carry the fixture pack either (only `test` defines it in).
const controlHits = fixturePackHits('apps/extension/dist/control');
if (controlHits.length) { failed = true; console.log('verify:release — control: FAIL'); for (const p of controlHits) console.log('  - ' + p); }
else if (existsSync('apps/extension/dist/control')) console.log('verify:release — control: no fixture pack (OK)');
// A9: the hosted web app (firebase.json serves apps/web/dist) ships the notices too.
{
  const webProblems = existsSync('apps/web/dist') ? noticesProblems('apps/web/dist', 'web') : ['web: apps/web/dist missing (run pnpm build)'];
  if (webProblems.length) { failed = true; console.log('verify:release — web: FAIL'); for (const p of webProblems) console.log('  - ' + p); }
  else console.log(`verify:release — web: ${NOTICES_FILE} present (OK)`);
}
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
