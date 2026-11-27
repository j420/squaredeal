/**
 * ADR-0010 invariant: the hidden-text handling (now `coverage.hiddenWordedRuns`) never touches a page that holds
 * no possibly-hidden text. For every fixture page whose capture has no 'suspicious' snippet, the
 * capture (snippets, controls, metadata, coverage) and its revision must be BYTE-IDENTICAL to the
 * capture of the same page before the linkage existed.
 *
 * The golden digests in capture-no-hidden-identical.golden.json were recorded with this spec on the
 * commit BEFORE the ADR-0010 review fixes (f75f9b8), with SD_CAPTURE_GOLDEN_WRITE=<path>. Real
 * Chromium, real test build, real content script; fictional fixture pages only.
 */
import { test, expect } from '@playwright/test';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { canonicalJson, type Json } from '../../apps/extension/src/content/digest.js';
import { launch, teardown, openFixture, capture, type Env } from '../fixtures/pages/_support/env.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const PAGES = join(HERE, '../fixtures/pages');
const GOLDEN = join(HERE, 'capture-no-hidden-identical.golden.json');
const WRITE = process.env.SD_CAPTURE_GOLDEN_WRITE;

let e: Env;
test.beforeAll(async () => { e = await launch(); });
test.afterAll(async () => { await teardown(e); });

test('pages without possibly-hidden text: captures and revisions byte-identical to the pre-linkage golden', async () => {
  test.setTimeout(240_000);
  const golden = WRITE ? {} : JSON.parse(readFileSync(GOLDEN, 'utf8')) as Record<string, { revision: string; digest: string }>;
  const out: Record<string, { revision: string; digest: string }> = {};
  const pages = readdirSync(PAGES).filter((f) => f.endsWith('.html')).sort();
  let compared = 0;
  const withGap: string[] = [];
  const mismatched: string[] = [];
  for (const f of pages) {
    const { tabId } = await openFixture(e, f);
    let r;
    try { r = await capture(e, tabId); } catch { continue; } // pages that refuse capture are out of scope
    const snippets = r.snippets as (Record<string, unknown> & { visibility: string })[];
    // Hidden-free = nothing suspicious captured and nothing cut by the caps (a truncated capture may
    // have dropped hidden runs, so it proves nothing about the page).
    if (r.coverage.truncated || snippets.some((s) => s.visibility !== 'visible')) continue;
    // No hidden text → no linkage field may appear at all.
    for (const s of snippets) { expect(s['block'], f).toBeUndefined(); expect(s['nearHidden'], f).toBeUndefined(); }
    expect((r.coverage as Record<string, unknown>)['hiddenWordedRuns'], f).toBeUndefined();
    // ADR-0010 v3.1: a page with unread worded content (a coverage gap) gains ONLY the additive
    // coverage.unreadWordedContent; everything else must still be byte-identical.
    const { unreadWordedContent, ...coverage } = r.coverage as Record<string, unknown>;
    if (unreadWordedContent !== undefined) withGap.push(f);
    const body = {
      snippets: snippets.map((s) => Object.fromEntries(Object.entries(s).filter(([k]) => k !== 'metrics'))), controls: r.controls,
      revision: r.revision, title: r.title, language: r.language, sanitizedUrl: r.sanitizedUrl, coverage,
    } as unknown as Json;
    const digest = createHash('sha256').update(canonicalJson(body), 'utf8').digest('hex');
    out[f] = { revision: r.revision, digest };
    if (!WRITE && golden[f]) { if (JSON.stringify(out[f]) !== JSON.stringify(golden[f])) mismatched.push(f); compared += 1; }
  }
  if (WRITE) { writeFileSync(WRITE, `${JSON.stringify(out, null, 2)}\n`); return; }
  expect(mismatched).toEqual([]);
  // The only golden pages with a coverage gap: canary-inputs.html holds a contenteditable element with
  // text (counted, never read) and shadow-content.html a shadow root with text (shadowRootsSkipped).
  expect(withGap.filter((f) => golden[f] !== undefined)).toEqual(['canary-inputs.html', 'shadow-content.html']);
  // Every golden page must still be hidden-free and still compared (none silently skipped).
  expect(Object.keys(out).filter((k) => golden[k] !== undefined).sort()).toEqual(Object.keys(golden).sort());
  expect(compared).toBe(Object.keys(golden).length);
  expect(compared).toBeGreaterThanOrEqual(30);
  console.log(`[observation] ${compared} hidden-free fixture pages byte-identical to the pre-linkage golden`);
});
