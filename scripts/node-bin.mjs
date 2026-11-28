/**
 * Run a pinned package's CLI with THIS Node binary: [process.execPath, [<bin script>, ...args]].
 *
 * Why: on Windows `pnpm`/`npx`/`eslint`/`vite` are .cmd shims. Since Node 20.12 (CVE-2024-27980)
 * spawnSync/execFileSync refuse to start .cmd/.bat files without `shell: true` (EINVAL), and
 * without the extension they are not found at all (ENOENT). A shell would bring quoting hazards,
 * so instead we resolve the package's own bin script and run it with node: no shell, same
 * behaviour on Linux, macOS and Windows (owner's Windows run, 28 Nov 2026).
 */
import { createRequire } from 'node:module';
import { readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');

/** @param {string} pkg npm package name  @param {string[]} args  @param {string} [fromDir] dir whose package.json resolves pkg */
export function nodeBin(pkg, args, fromDir = REPO) {
  const pj = createRequire(join(fromDir, 'package.json')).resolve(`${pkg}/package.json`);
  const { bin } = JSON.parse(readFileSync(pj, 'utf8'));
  const name = pkg.split('/').pop();
  const rel = typeof bin === 'string' ? bin : bin?.[name];
  if (typeof rel !== 'string') throw new Error(`${pkg} declares no "${name}" bin`);
  return [process.execPath, [join(dirname(pj), rel), ...args]];
}

/** `vite build` for @sd/web (what `pnpm --filter @sd/web build` runs), without pnpm. */
export function webViteBuild(extraArgs = []) {
  const cwd = join(REPO, 'apps/web');
  const [cmd, args] = nodeBin('vite', ['build', ...extraArgs], cwd);
  return { cmd, args, cwd };
}

/**
 * True when the module with this `import.meta.url` is the script node was started with.
 * Works on Windows, where `file://${process.argv[1]}` never equals import.meta.url
 * (E:\\x vs file:///E:/x), drive-letter case can differ, and paths are case-insensitive.
 */
export function isMainModule(metaUrl) {
  const a = process.argv[1];
  if (!a) return false;
  const norm = (p) => { const r = realpathSync(resolve(p)); return process.platform === 'win32' ? r.toLowerCase() : r; };
  try { return norm(a) === norm(fileURLToPath(metaUrl)); } catch { return false; }
}
