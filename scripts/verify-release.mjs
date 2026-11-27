#!/usr/bin/env node
/**
 * Release bundle audit (ADR-002/010). Fails if the release extension:
 *  - is missing (release BLOCKED until owner config exists — reported, exit 2),
 *  - lacks the exact normative CSP or adds risky manifest keys,
 *  - contains test pages, test-kit/fake code, oracle markers, debug tokens or forbidden Firebase
 *    modules (App Check/reCAPTCHA, Installations, Remote Config, Analytics, Auth, Firestore).
 *  - contains the fictional-shop fixture policy pack (ADR-0007: compiled into the TEST build only).
 *  - has a THIRD_PARTY_NOTICES.txt that is missing or not byte-identical to the text regenerated from
 *    its recorded inputs and the installed packages (A9; scripts/third-party-notices.mjs).
 *  - (F21, WP2) carries the public cloud adapter or selects a cloud mode/model/endpoint outside the
 *    pinned SDK chunk — checked on EVERY private variant (release, test, control).
 *  - (F27, WP2) lacks a fresh, passing `--project security` report bound to the current sources.
 * Also checks the TEST build the same way except for test pages and the fixture pack, so CI
 * exercises the scanner. The CONTROL build (if present) is checked for the fixture pack and the
 * notices only. apps/web/dist (served by Firebase Hosting) is checked for the notices.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { EXTENSION_PAGES_CSP } from '../apps/extension/csp.mjs';
import { NOTICES_FILE, checkNotices } from './third-party-notices.mjs';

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
  // WP2: the CI fake local adapter (test-pages/fake-local-port.ts) is compiled into the TEST build only.
  ['makeFakeSdkResultPort', 'CI fake local adapter'],
  ['sdFakeLocal', 'CI fake local adapter switch'],
  ['fake-local-port', 'CI fake local adapter chunk'],
  ['fake local adapter, not real inference', 'CI fake local adapter banner'],
  // WP2 F33: the per-page persistence opt-in exists in the TEST build only.
  ['sdPersistRecords', 'test-build records persistence opt-in'],
];
/** Markers the TEST build legitimately carries (its CI fake local adapter); still forbidden in release/control. */
const TEST_BUILD_ONLY_MARKERS = new Set(['makeFakeSdkResultPort', 'sdFakeLocal', 'fake-local-port', 'fake local adapter, not real inference', 'sdPersistRecords']);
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
import { checkSecurityReport, cloudBundleViolations, persistenceViolations } from './release-gates.mjs';

/** build-info.json + every .js/.html text of a built variant, for the persistence gate. */
function persistenceProblems(variant) {
  const root = join('apps/extension/dist', variant);
  const infoPath = join(root, 'build-info.json');
  let buildInfo;
  try { buildInfo = existsSync(infoPath) ? JSON.parse(readFileSync(infoPath, 'utf8')) : null; } catch { buildInfo = null; }
  const bundleTexts = walk(root).filter((f) => /\.(js|html)$/.test(f)).map((f) => ({ rel: f.slice(root.length + 1), text: readFileSync(f, 'utf8') }));
  return persistenceViolations(variant, { buildInfo, bundleTexts });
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
  if (variant === 'release') problems.push(...persistenceProblems('release'));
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
      if (variant === 'test' && TEST_BUILD_ONLY_MARKERS.has(marker)) continue;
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
  problems.push(...checkNotices(root, variant));
  problems.push(...cloudBundleViolations(files.filter((f) => /\.(js|html|css|json)$/.test(f)).map((f) => ({ rel: f.slice(root.length + 1), text: readFileSync(f, 'utf8') }))));
  // The runtime egress hardening must be present (not compiled out) in shipped builds.
  const all = files.filter((f) => f.endsWith('.js')).map((f) => readFileSync(f, 'utf8')).join('\n');
  if (!all.includes('is disabled in Square Deal private pages')) problems.push('runtime egress hardening missing from bundle');
  return { problems, files };
}

let failed = false;
// The control build must not carry the fixture pack either (only `test` defines it in).
const controlHits = existsSync('apps/extension/dist/control') ? [...fixturePackHits('apps/extension/dist/control'), ...checkNotices('apps/extension/dist/control', 'control')] : [];
if (controlHits.length) { failed = true; console.log('verify:release — control: FAIL'); for (const p of controlHits) console.log('  - ' + p); }
else if (existsSync('apps/extension/dist/control')) console.log(`verify:release — control: no fixture pack, ${NOTICES_FILE} matches (OK)`);
// A9: the hosted web app (firebase.json serves apps/web/dist) ships the notices too.
{
  const webProblems = existsSync('apps/web/dist') ? checkNotices('apps/web/dist', 'web') : ['web: apps/web/dist missing (run pnpm build)'];
  if (webProblems.length) { failed = true; console.log('verify:release — web: FAIL'); for (const p of webProblems) console.log('  - ' + p); }
  else console.log(`verify:release — web: ${NOTICES_FILE} matches its regenerated text (OK)`);
}
// F21: the control build is private too (only its hardening is off): no cloud adapter in it either.
if (existsSync('apps/extension/dist/control')) {
  const croot = 'apps/extension/dist/control';
  const cfiles = walk(croot).filter((f) => /\.(js|html|css|json)$/.test(f)).map((f) => ({ rel: f.slice(croot.length + 1), text: readFileSync(f, 'utf8') }));
  const cloud = cloudBundleViolations(cfiles);
  // The CI fake local adapter is TEST-build only; the control build must not carry it either.
  for (const { rel, text } of cfiles) for (const m of TEST_BUILD_ONLY_MARKERS) if (text.includes(m)) cloud.push(`${rel}: CI fake local adapter in control build (${m})`);
  if (cloud.length) { failed = true; console.log('verify:release — control: FAIL (cloud separation / fake adapter)'); for (const p of cloud) console.log('  - ' + p); }
  else console.log('verify:release — control: no cloud adapter, no fake local adapter (OK)');
  const persist = persistenceProblems('control');
  if (persist.length) { failed = true; console.log('verify:release — control: FAIL (records persistence)'); for (const p of persist) console.log('  - ' + p); }
  else console.log('verify:release — control: recordsPersist off, no saved-requirements store (OK)');
}
// F27: a fresh, passing security report bound to the current sources is required.
{
  const sec = checkSecurityReport();
  if (sec.ok) console.log(`verify:release — security report: OK (${sec.summary})`);
  else { failed = true; console.log('verify:release — security report: FAIL'); for (const p of sec.problems) console.log('  - ' + p); }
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
