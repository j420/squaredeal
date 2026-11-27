/**
 * Shared helpers for the judge walkthrough (evidence only, not CI). Every step records what was
 * actually observed; nothing here asserts an expected answer for the product.
 */
import type { Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const OUT = resolve('evidence/judge-walkthrough');
export const SHOTS = join(OUT, 'screenshots');
mkdirSync(SHOTS, { recursive: true });
const LOG = join(OUT, 'observations.jsonl');

export function resetLog(name: string): void { writeFileSync(join(OUT, `observations-${name}.jsonl`), ''); }
export function note(surface: string, step: string, observed: unknown): void {
  const line = JSON.stringify({ surface, step, observed });
  console.log(`[obs] ${line.slice(0, 1500)}`);
  appendFileSync(LOG, line + '\n');
}
export async function step(surface: string, id: string, fn: () => Promise<unknown>): Promise<void> {
  try { note(surface, id, await fn()); } catch (err) { note(surface, id, { ERROR: String((err as Error).message).split('\n').slice(0, 6).join(' / ') }); }
}
export async function shot(page: Page, name: string, opts: { fullPage?: boolean; locator?: ReturnType<Page['locator']> } = {}): Promise<string> {
  const path = join(SHOTS, `${name}.png`);
  if (opts.locator) await opts.locator.screenshot({ path });
  else await page.screenshot({ path, fullPage: opts.fullPage ?? false });
  return path;
}
type V = { id: string; impact?: string | null; help: string; nodes: { target: unknown }[] };
export async function axe(page: Page, surface: string, include?: string): Promise<void> {
  let b = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice']);
  if (include) b = b.include(include);
  const r = await b.analyze();
  const vs = r.violations as V[];
  note(surface, 'axe', {
    total: vs.length,
    seriousOrCritical: vs.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} (${v.impact}): ${v.help} — ${v.nodes.slice(0, 4).map((n) => JSON.stringify(n.target)).join(', ')}${v.nodes.length > 4 ? ` +${v.nodes.length - 4} more` : ''}`),
    other: vs.filter((v) => !(v.impact === 'serious' || v.impact === 'critical')).map((v) => `${v.id} (${v.impact}) x${v.nodes.length}`),
  });
}
export const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();
