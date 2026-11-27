/** F37 Case File wording (review WP5 judge walkthrough): plain field names, formats and case kinds. No model involved. */
import { describe, expect, it } from 'vitest';
import { checkC3Payload } from '@sd/ai-cloud';
import { KIND_TEXT, SYNTHETIC_CASES, formatHint, normalizeFactInput, reasonText } from '../src/CaseFile.js';

describe('Case File field wording', () => {
  it('an ISO date typed into a date field becomes the payload day format, keeping the field zone', () => {
    expect(normalizeFactInput('purchase_date', '2026-11-20', '19 Nov 2026 (UTC)')).toBe('20 Nov 2026 (UTC)');
    expect(normalizeFactInput('charge_date', ' 2026-12-03 ', '1 Dec 2026 (Europe/Berlin)')).toBe('3 Dec 2026 (Europe/Berlin)');
    expect(normalizeFactInput('charge_date', '2026-12-03', 'garbage')).toBe('3 Dec 2026 (UTC)');
    // impossible dates are rewritten but then refused by the payload check (never silently fixed)
    const bad = normalizeFactInput('charge_date', '2026-02-30', '1 Dec 2026 (UTC)');
    expect(bad).toBe('30 Feb 2026 (UTC)');
    const base = SYNTHETIC_CASES[0]!.payload;
    const r = checkC3Payload({ ...base, facts: base.facts.map((f) => (f.role === 'charge_date' ? { ...f, text: bad } : f)) });
    expect(r.ok ? [] : r.reasons).toContain('bad_format:charge_date');
    // not a date field, or not ISO: unchanged
    expect(normalizeFactInput('charge_amount', '2026-11-20', '$1.00')).toBe('2026-11-20');
    expect(normalizeFactInput('purchase_date', '20/11/2026', '19 Nov 2026 (UTC)')).toBe('20/11/2026');
    expect(normalizeFactInput('purchase_date', '2026-13-01', '19 Nov 2026 (UTC)')).toBe('2026-13-01');
  });

  it('errors name the field and give the expected format with an example; case kinds read as plain words', () => {
    expect(reasonText('bad_format:purchase_date')).toBe('Purchase date: not in the expected format. Use a day like 20 Nov 2026 (UTC), or 2026-11-20.');
    expect(reasonText('bad_format:charge_amount')).toBe('Charge amount: not in the expected format. Use an amount like $119.88 or EUR 34.99.');
    expect(reasonText('kind_contradicts_facts')).toMatch(/amounts don’t fit/);
    expect(reasonText('something_new')).toBe('The case is not valid.');
    expect(formatHint('renewal_terms')).toBe('one of the listed choices');
    expect(Object.values(KIND_TEXT).join(' ')).not.toMatch(/consistent|discrepancy|unresolved/);
  });
});
