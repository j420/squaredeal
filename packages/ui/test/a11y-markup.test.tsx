// @vitest-environment jsdom
/**
 * Markup-level accessibility checks over the full flow rendered from real engine outputs: every form
 * control has a label, every button an accessible name, every id is unique, every ARIA id reference
 * resolves, live regions exist, and no inline style attribute is needed (strict style-src CSP).
 * (axe in real Chrome is the lead's e2e job; this is the jsdom-level gate.)
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { DecisionFlow, FutureLab, IntentForm } from '../src/index.js';
import { ALL_CASES, B_NOW, ambiguousB, registryFor, type Case } from './cases.js';

afterEach(cleanup);

function textOfIds(ids: string | null): string {
  return (ids ?? '').split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent?.trim() ?? '').join(' ').trim();
}

function labelOf(el: HTMLElement): string {
  const aria = el.getAttribute('aria-label')?.trim();
  if (aria) return aria;
  const by = textOfIds(el.getAttribute('aria-labelledby'));
  if (by) return by;
  if (el.id) {
    const l = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (l?.textContent?.trim()) return l.textContent.trim();
  }
  const wrap = el.closest('label');
  return wrap?.textContent?.trim() ?? '';
}

function nameOfButton(el: HTMLElement): string {
  return el.getAttribute('aria-label')?.trim() || textOfIds(el.getAttribute('aria-labelledby')) || el.textContent?.trim() || '';
}

function audit(root: HTMLElement): string[] {
  const problems: string[] = [];
  for (const el of root.querySelectorAll<HTMLElement>('input, select, textarea')) {
    if (!labelOf(el)) problems.push(`unlabelled ${el.tagName.toLowerCase()} ${el.outerHTML.slice(0, 80)}`);
  }
  for (const el of root.querySelectorAll<HTMLElement>('button, [role="button"]')) {
    if (!nameOfButton(el)) problems.push(`unnamed button ${el.outerHTML.slice(0, 80)}`);
  }
  // WCAG 2.5.3 label-in-name: an aria-label must contain the visible text (axe label-content-name-mismatch).
  for (const el of root.querySelectorAll<HTMLElement>('button[aria-label], a[aria-label], [role="button"][aria-label]')) {
    const visible = (el.textContent ?? '').trim().toLowerCase();
    if (visible && !(el.getAttribute('aria-label') ?? '').toLowerCase().includes(visible)) problems.push(`label-in-name mismatch "${visible}"`);
  }
  const ids = [...root.querySelectorAll('[id]')].map((e) => e.id);
  const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dup.length) problems.push(`duplicate ids ${dup.join(',')}`);
  for (const attr of ['aria-labelledby', 'aria-describedby', 'aria-controls']) {
    for (const el of root.querySelectorAll<HTMLElement>(`[${attr}]`)) {
      for (const id of (el.getAttribute(attr) ?? '').split(/\s+/).filter(Boolean)) {
        if (!document.getElementById(id)) problems.push(`${attr} → missing #${id}`);
      }
    }
  }
  for (const el of root.querySelectorAll<HTMLElement>('section[aria-labelledby]')) {
    if (!textOfIds(el.getAttribute('aria-labelledby'))) problems.push('section with empty accessible name');
  }
  if (root.querySelector('[style]')) problems.push('inline style attribute present (breaks strict style-src)');
  for (const el of root.querySelectorAll('img, svg')) if (!el.getAttribute('alt') && el.getAttribute('aria-hidden') !== 'true') problems.push('image without text alternative');
  return problems;
}

const flow = (c: Case) => (
  <DecisionFlow capture={{ kind: 'captured', title: 'Fictional checkout', capturedAt: '2026-11-26T00:00:00Z' }} offer={c.offer} intent={c.intent}
    decision={c.decision} exitPlan={c.exitPlan} total={c.total} registry={registryFor(c.offer)} currentRevision="rev1"
    local={{ kind: 'inference', outcome: { ok: true, source: 'on_device', durationMs: 700 } }}
    pack={{ packId: 'pk_fictional-trial', version: '1.0.0', trust: 'bundled-reviewed', digest: `sha256:${'ef'.repeat(32)}` }}
    privacyEvents={[{ type: 'run', promptId: 'n1', source: 'on_device', ok: true, durationMs: 700, inputChars: 1000, at: 1 }]}
    clock={() => '2026-11-26T00:00:00Z'} cancelAt={c.decision.worlds[0]?.plan.cancelRequestAt ?? null}
    onCancelAtChange={vi.fn()} onCheckPage={vi.fn()} onShowOnPage={vi.fn()} onAnswer={vi.fn()} onIntentConfirmed={vi.fn()} onSaveRecord={vi.fn()} />
);

describe('a11y markup', () => {
  it.each(ALL_CASES.map((f) => [f().name, f] as const))('full flow: %s', (_n, f) => {
    const { container } = render(flow(f()));
    expect(audit(container)).toEqual([]);
    expect(container.querySelectorAll('[aria-live="polite"]').length).toBeGreaterThan(0);
  });

  it('intent form (no intent yet) and FutureLab on their own', () => {
    const { container } = render(
      <div>
        <IntentForm onConfirm={vi.fn()} clock={() => '2026-11-26T00:00:00Z'} />
        <FutureLab purchaseAt={B_NOW} horizonEnd="2027-12-01T00:00:00Z" value="2026-12-02T12:00:00Z" onChange={vi.fn()} result={ambiguousB().decision} offer={ambiguousB().offer} intent={ambiguousB().intent} />
      </div>,
    );
    expect(audit(container)).toEqual([]);
    // slider paired with a number input and ±1 h buttons (REVIEW §4 accessibility acceptance)
    expect(container.querySelector('input[type="range"]')).not.toBeNull();
    expect(container.querySelector('input[type="number"]')).not.toBeNull();
    expect([...container.querySelectorAll('button')].map((b) => b.textContent)).toEqual(expect.arrayContaining(['1 h earlier', '1 h later', '1 day earlier', '1 day later']));
  });

  it('the audit itself detects problems (negative control)', () => {
    const { container } = render(
      <div>
        <input type="text" />
        <button type="button" />
        <span id="dup" /><span id="dup" />
        <p aria-describedby="missing-id">x</p>
        <button type="button" aria-label="one hour later">+1 h</button>
      </div>,
    );
    const p = audit(container);
    expect(p.some((x) => x.startsWith('unlabelled input'))).toBe(true);
    expect(p.some((x) => x.startsWith('unnamed button'))).toBe(true);
    expect(p.some((x) => x.startsWith('duplicate ids'))).toBe(true);
    expect(p.some((x) => x.includes('missing #missing-id'))).toBe(true);
    expect(p.some((x) => x.startsWith('label-in-name mismatch'))).toBe(true);
  });
});
