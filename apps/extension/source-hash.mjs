/** Deterministic hash of everything that goes into the extension bundle (build stamp, review M2). */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const ROOTS = ['apps/extension/src', 'apps/extension/test-pages', 'apps/extension/panel.html', 'apps/extension/manifest.base.json', 'apps/extension/csp.mjs', 'apps/extension/build.mjs', 'apps/extension/content.build.mjs', 'scripts/third-party-notices.mjs', 'LICENSE', 'packages/domain/src', 'packages/engine/src', 'packages/ai-local/src', 'packages/ui/src', 'packages/extract/src', 'packages/records/src', 'pnpm-lock.yaml'];
function files(p) {
  const abs = join(repo, p);
  if (!existsSync(abs)) return [];
  return statSync(abs).isDirectory() ? readdirSync(abs).flatMap((f) => files(join(p, f))) : [p];
}
export function sourceHash() {
  const h = createHash('sha256');
  for (const f of ROOTS.flatMap(files).sort()) h.update(relative(repo, join(repo, f)).split(sep).join('/')).update('\0').update(readFileSync(join(repo, f))).update('\0');
  return h.digest('hex');
}
