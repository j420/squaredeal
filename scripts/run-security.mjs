#!/usr/bin/env node
/**
 * F27: runs the FULL Playwright `security` project and writes a report that verify:release can bind
 * to the sources AND the built dist it ran against (scripts/release-gates.mjs).
 *
 * Refuses (no stamp, non-zero exit) when:
 *  - any Playwright argument other than --workers is given (no --grep/-g/--grep-invert/--shard/
 *    --last-failed/--only-changed/--repeat-each/file filters): a filtered run is never a release proof;
 *  - the test or control build is missing or was built from other sources (run `pnpm build` first);
 *  - the sources or the built trees change during the run.
 * The stamp records the argv, the full test listing taken before the run, and each tested tree's hash.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sourceHash } from '../apps/extension/source-hash.mjs';
import {
  SECURITY_DIST_VARIANTS, SECURITY_REPORT_DIR, SECURITY_REPORT_FILE, SECURITY_STAMP_FILE,
  currentDistState, disallowedRunArgs, listSecurityTests, playwrightCommand, securitySourceHash, sha256,
} from './release-gates.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const reportPath = join(repo, SECURITY_REPORT_FILE);
const stampPath = join(repo, SECURITY_STAMP_FILE);
mkdirSync(join(repo, SECURITY_REPORT_DIR), { recursive: true });
// Never leave an older report behind if this run is refused or dies before writing a new one.
rmSync(reportPath, { force: true });
rmSync(stampPath, { force: true });
const refuse = (msg) => { console.error(`[run-security] ${msg}; no stamp written.`); process.exit(2); };

const argv = process.argv.slice(2);
const bad = disallowedRunArgs(argv);
if (bad.length) refuse(`refusing a filtered or altered run (${bad.join(' ')}); only --workers is allowed`);

const srcHash = sourceHash();
const distBefore = currentDistState();
for (const v of SECURITY_DIST_VARIANTS) {
  if (!distBefore[v].treeHash) refuse(`${v} build missing (run pnpm build)`);
  if (distBefore[v].buildSourceHash !== srcHash) refuse(`${v} build is stale: built from other sources (run pnpm build)`);
}
const listed = listSecurityTests();
if (!listed || listed.length === 0) refuse('could not list the security project');

const before = securitySourceHash();
const args = ['test', '--project', 'security', '--reporter=list,json', ...argv];
const [cmd, cmdArgs] = playwrightCommand(args);
const r = spawnSync(cmd, cmdArgs, { cwd: repo, stdio: 'inherit', env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: reportPath } });
const exitCode = r.status ?? 1;
const after = securitySourceHash();
const distAfter = currentDistState();

if (!existsSync(reportPath)) { console.error('[run-security] Playwright wrote no JSON report; no stamp written.'); process.exit(exitCode || 1); }
if (before !== after) { rmSync(reportPath, { force: true }); refuse('sources changed during the run (re-run on a quiet tree)'); }
if (JSON.stringify(distBefore) !== JSON.stringify(distAfter)) { rmSync(reportPath, { force: true }); refuse('a build changed during the run (re-run after pnpm build)'); }

const reportText = readFileSync(reportPath, 'utf8');
writeFileSync(stampPath, JSON.stringify({
  securitySourceHash: before, reportSha256: sha256(reportText), exitCode, argv,
  listedTests: listed, dist: distBefore, finishedAt: new Date().toISOString(),
}, null, 2) + '\n');
console.log(`[run-security] exit ${exitCode}; ${listed.length} listed tests; report ${SECURITY_REPORT_FILE} bound to source ${before.slice(0, 12)}… and the ${SECURITY_DIST_VARIANTS.join('+')} builds`);
process.exit(exitCode);
