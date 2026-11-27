// @vitest-environment jsdom
/**
 * F29 ScanFindings: renders REAL detector output (@sd/extract rules → compile → scanPatterns on
 * synthetic fictional store captures). Quotes first, neutral copy, "Why this is shown", unknown
 * wording, live region, no accusation/assurance words or raw ids.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import type { CaptureResult, Evidence } from '@sd/domain';
import { compileOffer, rulesExtract, scanPage, validateProposal } from '../../extract/src/index.js';
import { CTX } from '../../extract/test/fixtures.js';
import { storeTrial } from '../../extract/test/store-fixtures.js';
import { ScanFindings, SCAN_COPY } from '../src/index.js';
import { bannedIn } from './cases.js';

afterEach(cleanup);
const ACCUSE = ['dark pattern', 'deceptive', 'trick', 'scam', 'illegal'];
const RAW = ['preselected_optional_addon', 'renewal_not_near_price', 'initial_state_not_observed', 'ctl_', 'ev_', 'addon_', 'confidence'];

async function run(c: CaptureResult, first: CaptureResult | null = c) {
  const v = validateProposal(rulesExtract(c), c);
  const r = await compileOffer(v.proposal!, c, CTX);
  const registry = new Map<string, Evidence>(r.evidence.map((e) => [e.id, e]));
  const result = scanPage({ capture: c, offer: r.offer, firstCapture: first });
  return { findings: result.findings, result, registry, revision: c.revision };
}

/** Store page with the renewal only in the fine print (price line without a period). */
function renewalOnlyInFinePrint(): CaptureResult {
  const c = storeTrial({ selected: 'annual', addOnChecked: true });
  // single-plan variant: drop the monthly radio/price so one plan is shown; price line names no period.
  return {
    ...c,
    controls: c.controls.filter((x) => x.controlId !== 'ctl_plan-monthly'),
    snippets: c.snippets.filter((s) => s.evidenceId !== 'ev_monthly' && s.evidenceId !== 'ev_monthly_price' && s.evidenceId !== 'ev_terms_prices')
      .map((s) => (s.evidenceId === 'ev_annual_price' ? { ...s, text: '7-day free trial, then $119.88' } : s)),
  };
}

const allText = (el: HTMLElement): string => `${el.textContent ?? ''} ${[...el.querySelectorAll('*')].map((e) => e.getAttribute('aria-label') ?? '').join(' ')}`;

describe('F29 ScanFindings', () => {
  it('observed add-on finding: quotes first, then the first-read observation, then the neutral sentence and why', async () => {
    const r = await run(storeTrial({ addOnChecked: true }));
    expect(r.findings.some((f) => f.status === 'observed')).toBe(true);
    const { container } = render(<ScanFindings findings={r.result} registry={r.registry} currentRevision={r.revision} />);
    const item = screen.getByRole('article');
    const text = item.textContent ?? '';
    expect(text).toMatch(/Noted/);
    expect(text).toMatch(/Optional add-on already ticked: Add Priority Support/);
    const iQuote = text.indexOf('“Optional”');
    const iFirst = text.indexOf(SCAN_COPY.firstRead);
    const iMean = text.indexOf(SCAN_COPY.mayMean);
    expect(iQuote).toBeGreaterThan(0);
    expect(iFirst).toBeGreaterThan(iQuote);
    expect(iMean).toBeGreaterThan(iFirst);
    expect(text).toMatch(/When Square Deal first read this page: ticked/);
    expect(within(item).getByText(SCAN_COPY.whyShown).tagName).toBe('SUMMARY');
    expect(container.querySelector('[aria-live="polite"]')?.contains(item)).toBe(true);
    expect(screen.getByRole('region', { name: SCAN_COPY.title })).toBeTruthy();
  });

  it('observed renewal finding cites the fine print and the price line', async () => {
    const r = await run(renewalOnlyInFinePrint());
    const f = r.findings.find((x) => x.category === 'renewal_not_near_price');
    expect(f?.status).toBe('observed');
    render(<ScanFindings findings={r.result} registry={r.registry} currentRevision={r.revision} />);
    const items = screen.getAllByRole('article');
    const ren = items.find((i) => /Renewal stated away from the price/.test(i.textContent ?? ''));
    expect(ren?.textContent).toMatch(/renews automatically/);
    expect(ren?.textContent).toMatch(/“7-day free trial, then \$119\.88”/);
    expect(ren?.textContent).toMatch(/Renews automatically — stated in the fine print, not next to the price\./);
    // quotes are located exactly in the saved page text: no "not found" badge
    expect(ren?.textContent).not.toMatch(/Not found exactly once/);
  });

  it('unknown finding says what can\'t be told and suggests no pattern', async () => {
    const r = await run(storeTrial({ addOnChecked: true }), null);
    expect(r.findings[0]).toMatchObject({ status: 'unknown', unknownBecause: 'initial_state_not_observed' });
    render(<ScanFindings findings={r.result} registry={r.registry} currentRevision={r.revision} />);
    const text = screen.getByRole('article').textContent ?? '';
    expect(text).toMatch(/Can’t tell/);
    expect(text).toMatch(/can’t tell whether it was preselected/);
    expect(text).not.toMatch(/What this may mean/);
    expect(text).toMatch(/Not seen when Square Deal first read this page/);
  });

  it('honest page: a plain "nothing to note"; stale: refresh notice; null: renders nothing', async () => {
    const r = await run(storeTrial());
    expect(r.findings).toEqual([]);
    const a = render(<ScanFindings findings={r.result} />);
    expect(a.container.textContent).toMatch(SCAN_COPY.none);
    cleanup();
    const b = render(<ScanFindings findings={{ status: 'checked', findings: [] }} stale />);
    expect(b.container.textContent).toMatch(/Check it again/);
    cleanup();
    const c = render(<ScanFindings findings={null} />);
    expect(c.container.textContent).toBe('');
  });

  it('no accusation or assurance words, no raw ids/enums, no numeric score in any rendering', async () => {
    const pages: [CaptureResult, CaptureResult | null][] = [
      [storeTrial({ addOnChecked: true }), null], [storeTrial({ addOnChecked: true }), storeTrial({ addOnChecked: true })], [renewalOnlyInFinePrint(), renewalOnlyInFinePrint()],
      [{ ...renewalOnlyInFinePrint(), coverage: { crossOriginFrames: 1, truncated: false, excludedSensitiveFields: 0 } }, null],
    ];
    for (const [c, first] of pages) {
      const r = await run(c, first);
      const { container } = render(<ScanFindings findings={r.result} registry={r.registry} currentRevision={r.revision} />);
      const t = allText(container);
      expect(bannedIn(t)).toEqual([]);
      for (const w of ACCUSE) expect(t.toLowerCase()).not.toContain(w);
      for (const w of RAW) expect(t).not.toContain(w);
      expect(t).not.toMatch(/\d+\s?%|score/i);
      cleanup();
    }
    // the copy map itself is clean too
    const copy = JSON.stringify(SCAN_COPY).toLowerCase();
    for (const w of ACCUSE) expect(copy).not.toContain(w);
  });
});
