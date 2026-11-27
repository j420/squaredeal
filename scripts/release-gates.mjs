/**
 * Release gates used by scripts/verify-release.mjs (WP2: F27, F21). Pure functions over inputs the
 * caller reads from disk, so each rule is unit-tested with planted inputs
 * (apps/extension/test/release-gates.test.ts).
 *
 *  1. F27 security-report gate: the release needs a FRESH, PASSING Playwright `--project security`
 *     report bound to the current security source hash (extension sources + lockfile, the security
 *     specs, the shared fixtures and the Playwright config). A missing, stale, altered, failing, flaky,
 *     skipped, partial or empty report blocks the release. This is a local integrity check written by
 *     scripts/run-security.mjs, not a signature: it stops a stale or failing run from passing, not
 *     someone who forges the stamp on purpose.
 *  2. F21 built-bundle separation: the PRIVATE extension bundles must not carry the public cloud
 *     adapter (@sd/ai-cloud: its prompt ids, public corpus and model id), select a cloud inference
 *     mode, pass cloud model params, or name a cloud AI endpoint. The pinned @firebase/ai SDK chunk
 *     itself defines the cloud enum values, its endpoint constant and one default model id; those are
 *     allowed ONLY inside that SDK chunk (they are SDK code the guard never reaches with a cloud mode,
 *     and the CSP blocks the endpoint). Everything else is a violation.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sourceHash } from '../apps/extension/source-hash.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');

/** Where scripts/run-security.mjs writes the report and its stamp (gitignored). */
export const SECURITY_REPORT_DIR = '.reports/security';
export const SECURITY_REPORT_FILE = `${SECURITY_REPORT_DIR}/report.json`;
export const SECURITY_STAMP_FILE = `${SECURITY_REPORT_DIR}/stamp.json`;
export const SECURITY_SPEC_DIR = 'tests/security';
/** Inputs to the security run beyond the extension sources that sourceHash() already covers. */
const SECURITY_ROOTS = ['tests/security', 'tests/fixtures', 'playwright.config.ts', 'package.json'];

function filesUnder(p) {
  const abs = join(repo, p);
  if (!existsSync(abs)) return [];
  return statSync(abs).isDirectory() ? readdirSync(abs).flatMap((f) => filesUnder(join(p, f))) : [p];
}

export const sha256 = (data) => createHash('sha256').update(data).digest('hex');

/** The hash a security report must be bound to. Changes when any input of the run changes. */
export function securitySourceHash() {
  const h = createHash('sha256');
  h.update('extension\0').update(sourceHash()).update('\0');
  for (const f of SECURITY_ROOTS.flatMap(filesUnder).sort()) h.update(relative(repo, join(repo, f))).update('\0').update(readFileSync(join(repo, f))).update('\0');
  return h.digest('hex');
}

/**
 * The spec files the report must cover (a --grep or single-file run is a partial report), as
 * repo-relative paths: Playwright's JSON reporter names files relative to its rootDir (the repo).
 */
export function securitySpecFiles() {
  return filesUnder(SECURITY_SPEC_DIR).filter((f) => f.endsWith('.spec.ts')).map((f) => f.split('\\').join('/')).sort();
}

function collectSpecs(suite, out) {
  for (const s of suite.specs ?? []) out.push({ file: s.file ?? suite.file, tests: s.tests ?? [] });
  for (const c of suite.suites ?? []) collectSpecs(c, out);
}

/**
 * F27: decide whether the security report allows a release.
 * @param {{ stampText: string|null, reportText: string|null, currentHash: string, specFiles: string[] }} input
 * @returns {{ ok: boolean, problems: string[], summary: string }}
 */
export function evaluateSecurityReport({ stampText, reportText, currentHash, specFiles }) {
  const fail = (...problems) => ({ ok: false, problems, summary: problems[0] });
  if (stampText === null || reportText === null) return fail('security report missing: run `pnpm test:security` (writes .reports/security/) before verify:release');
  let stamp, report;
  try { stamp = JSON.parse(stampText); } catch { return fail('security stamp is not valid JSON'); }
  try { report = JSON.parse(reportText); } catch { return fail('security report is not valid JSON'); }
  if (typeof stamp !== 'object' || stamp === null || typeof stamp.securitySourceHash !== 'string' || typeof stamp.reportSha256 !== 'string') return fail('security stamp malformed');
  const problems = [];
  if (stamp.reportSha256 !== sha256(reportText)) problems.push('security report does not match its stamp (altered or replaced after the run)');
  if (stamp.securitySourceHash !== currentHash) problems.push('security report is stale: sources, security specs, fixtures or config changed since it ran');
  if (stamp.exitCode !== 0) problems.push(`security run exited with code ${String(stamp.exitCode)}`);
  const st = report.stats ?? {};
  const n = (k) => (Number.isInteger(st[k]) ? st[k] : null);
  if (n('expected') === null || n('unexpected') === null || n('flaky') === null || n('skipped') === null) problems.push('security report has no usable stats');
  else {
    if (n('unexpected') > 0) problems.push(`security report has ${n('unexpected')} failing test(s)`);
    if (n('flaky') > 0) problems.push(`security report has ${n('flaky')} flaky test(s) (a retry passed; not a clean pass)`);
    if (n('skipped') > 0) problems.push(`security report has ${n('skipped')} skipped test(s)`);
    if (n('expected') === 0) problems.push('security report ran no tests');
  }
  if (Array.isArray(report.errors) && report.errors.length > 0) problems.push(`security report has ${report.errors.length} top-level error(s)`);
  const specs = [];
  for (const s of report.suites ?? []) collectSpecs(s, specs);
  const otherProject = specs.flatMap((s) => s.tests).filter((t) => t.projectName !== 'security');
  if (otherProject.length) problems.push(`security report contains ${otherProject.length} test(s) from other projects`);
  const covered = new Set(specs.map((s) => String(s.file).split('\\').join('/')));
  const missing = specFiles.filter((f) => !covered.has(f));
  if (missing.length) problems.push(`security report is partial: no results for ${missing.join(', ')}`);
  if (problems.length) return { ok: false, problems, summary: problems[0] };
  return { ok: true, problems: [], summary: `${n('expected')} passed in ${covered.size} spec file(s), bound to source ${currentHash.slice(0, 12)}…` };
}

/** Reads the report from disk and evaluates it against the current sources. */
export function checkSecurityReport() {
  const read = (p) => (existsSync(join(repo, p)) ? readFileSync(join(repo, p), 'utf8') : null);
  return evaluateSecurityReport({ stampText: read(SECURITY_STAMP_FILE), reportText: read(SECURITY_REPORT_FILE), currentHash: securitySourceHash(), specFiles: securitySpecFiles() });
}

// ---------------------------------------------------------------------------------------------
// F21: built-bundle separation (private extension vs public cloud adapter)

/** Strings that exist only in @sd/ai-cloud (its prompt ids and synthetic public corpus). */
export const CLOUD_ADAPTER_MARKERS = [
  'C1_interpretPublicPolicy', 'C2_generateTestCandidates', 'C3_reviewCaseFile',
  'Fictional Fitness Plus — membership terms (synthetic)', 'Fictional Meal Box — intro offer terms (synthetic)',
  '@sd/ai-cloud', 'packages/ai-cloud',
];
/** Cloud AI endpoints no private bundle may name (the SDK's own constant is handled separately). */
const CLOUD_ENDPOINTS_ANYWHERE = ['generativelanguage.googleapis.com', 'aiplatform.googleapis.com'];
const SDK_ENDPOINT = 'firebasevertexai.googleapis.com';
/** Choosing a cloud or hybrid inference mode at a call site (enum member or its string value). */
const CLOUD_MODE_SELECT = /\bmode\s*:\s*(?:[\w$]+\.)?(?:ONLY_IN_CLOUD|PREFER_IN_CLOUD|PREFER_ON_DEVICE)\b|\bmode\s*:\s*[`'"](?:only_in_cloud|prefer_in_cloud|prefer_on_device)[`'"]/;
/** Passing cloud model params (the SDK only reads this key; it never writes it as an object key). */
const CLOUD_PARAMS_KEY = /\binCloudParams\s*:/;
const MODEL_ID = /gemini-\d[\w.-]*/g;

/** The pinned @firebase/ai SDK chunk: it names the SDK component and its endpoint constant. */
export function isFirebaseAiSdkChunk(text) {
  return text.includes(SDK_ENDPOINT) && /[`'"]@firebase\/ai[`'"]/.test(text);
}

/**
 * @param {{ rel: string, text: string }[]} files the variant's .js/.html/.json/.css files
 * @returns {string[]} problems (empty = clean)
 */
export function cloudBundleViolations(files) {
  const problems = [];
  for (const { rel, text } of files) {
    for (const m of CLOUD_ADAPTER_MARKERS) if (text.includes(m)) problems.push(`${rel}: public cloud adapter code in a private bundle (${m})`);
    for (const ep of CLOUD_ENDPOINTS_ANYWHERE) if (text.includes(ep)) problems.push(`${rel}: cloud AI endpoint named (${ep})`);
    const sel = CLOUD_MODE_SELECT.exec(text);
    if (sel) problems.push(`${rel}: cloud/hybrid inference mode selected (${sel[0].replace(/\s+/g, '')})`);
    if (CLOUD_PARAMS_KEY.test(text)) problems.push(`${rel}: cloud model params passed (inCloudParams)`);
    const sdk = isFirebaseAiSdkChunk(text);
    if (!sdk && text.includes(SDK_ENDPOINT)) problems.push(`${rel}: cloud AI endpoint named outside the pinned SDK chunk (${SDK_ENDPOINT})`);
    const ids = text.match(MODEL_ID) ?? [];
    // The SDK chunk carries exactly one default model id of its own; any other is ours (a cloud model choice).
    if (ids.length > (sdk ? 1 : 0)) problems.push(`${rel}: cloud model id(s) in a private bundle (${[...new Set(ids)].join(', ')})`);
  }
  return problems;
}
