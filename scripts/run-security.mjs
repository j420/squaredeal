#!/usr/bin/env node
/**
 * F27: runs the Playwright `security` project and writes a report that verify:release can bind to
 * the sources it ran against (scripts/release-gates.mjs). Extra arguments pass through to Playwright
 * (e.g. `--workers=2`); a filtered run still writes a report, and the release gate rejects it as partial.
 *
 * The stamp records the security source hash taken BEFORE the run and refuses to write a passing
 * stamp if the sources changed DURING the run (the report would describe neither version).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SECURITY_REPORT_DIR, SECURITY_REPORT_FILE, SECURITY_STAMP_FILE, securitySourceHash, sha256 } from './release-gates.mjs';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const reportPath = join(repo, SECURITY_REPORT_FILE);
const stampPath = join(repo, SECURITY_STAMP_FILE);
mkdirSync(join(repo, SECURITY_REPORT_DIR), { recursive: true });
// Never leave an older report behind if this run dies before writing a new one.
rmSync(reportPath, { force: true });
rmSync(stampPath, { force: true });

const before = securitySourceHash();
const args = ['exec', 'playwright', 'test', '--project', 'security', '--reporter=list,json', ...process.argv.slice(2)];
const r = spawnSync('pnpm', args, { cwd: repo, stdio: 'inherit', env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_FILE: reportPath } });
const exitCode = r.status ?? 1;
const after = securitySourceHash();

if (!existsSync(reportPath)) {
  console.error('[run-security] Playwright wrote no JSON report; no stamp written.');
  process.exit(exitCode || 1);
}
if (before !== after) {
  console.error('[run-security] sources changed during the run; no stamp written (re-run on a quiet tree).');
  process.exit(1);
}
const reportText = readFileSync(reportPath, 'utf8');
writeFileSync(stampPath, JSON.stringify({ securitySourceHash: before, reportSha256: sha256(reportText), exitCode, finishedAt: new Date().toISOString() }, null, 2) + '\n');
console.log(`[run-security] exit ${exitCode}; report ${SECURITY_REPORT_FILE} bound to source ${before.slice(0, 12)}…`);
process.exit(exitCode);
