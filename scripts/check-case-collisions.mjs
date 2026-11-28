#!/usr/bin/env node
/**
 * Fails when two tracked source modules would resolve to the same path on a case-insensitive
 * filesystem (Windows, default macOS): e.g. Invoice.tsx and invoice.ts, imported as './Invoice'.
 * Compares tracked paths lower-cased, and module paths (.ts/.tsx/.js/.jsx/.mjs/.cjs) lower-cased with
 * the extension removed. Different file types with the same base (x.html + x.ts) are fine.
 */
import { execFileSync } from 'node:child_process';
import { isMainModule } from './node-bin.mjs';

const MODULE = /\.(?:[cm]?[jt]sx?)$/i;
export function caseCollisions(paths) {
  const groups = new Map();
  const add = (key, p) => groups.set(key, [...(groups.get(key) ?? []), p]);
  for (const p of paths) {
    add(`path:${p.toLowerCase()}`, p);
    if (MODULE.test(p)) add(`module:${p.replace(MODULE, '').toLowerCase()}`, p);
  }
  const out = new Map();
  for (const [key, group] of groups) {
    const distinct = [...new Set(group)].sort();
    // path: two tracked paths equal ignoring case. module: two module files whose extension-less
    // paths are equal ignoring case but not exactly (x.ts + x.tsx with the same case is not a case issue).
    const clash = key.startsWith('path:') ? distinct.length > 1 : new Set(distinct.map((p) => p.replace(MODULE, ''))).size > 1;
    if (clash) out.set(distinct.join('|'), distinct);
  }
  return [...out.values()];
}

if (isMainModule(import.meta.url)) {
  const files = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);
  const found = caseCollisions(files);
  for (const g of found) console.error(`case collision: ${g.join('  <->  ')}`);
  console.log(found.length === 0 ? 'check:case — no case-insensitive path or module collisions' : `check:case — ${found.length} collision(s)`);
  process.exit(found.length === 0 ? 0 : 1);
}
