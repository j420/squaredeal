import { describe, it, expect } from 'vitest';
import { checkRef, normalizeText, scopeApplies, type Evidence, type SourceScope } from '../src/index.js';

const scope: SourceScope = { merchantKey: 'fictional-trials', planId: 'annual', observedAt: '2026-11-26T00:00:00Z', language: 'en' };
const ev: Evidence = {
  id: 'ev_terms', sourceKind: 'checkout', scope, revision: 'r1',
  normalizedText: normalizeText('Your trial ends 3 Dec.  Cancellation requests may take up to 72 hours. We do not refund partial periods.'),
  sanitizedOrigin: 'https://store.example', captureMethod: 'fixture', contentDigest: 'sha256:' + '0'.repeat(64),
  capturedAt: '2026-11-26T00:00:00Z', visibility: 'visible', redaction: 'none',
};
const reg = new Map([[ev.id, ev]]);

describe('evidence refs', () => {
  it('accepts exact quotes and returns offsets', () => {
    const r = checkRef({ evidenceId: 'ev_terms', quote: 'may take up to 72 hours' }, reg);
    expect(r.ok).toBe(true);
  });
  it('rejects unknown ids, paraphrases, dropped negations and bad offsets', () => {
    expect(checkRef({ evidenceId: 'ev_nope', quote: 'trial' }, reg)).toEqual({ ok: false, reason: 'unknown_evidence_id' });
    expect(checkRef({ evidenceId: 'ev_terms', quote: 'may take up to 48 hours' }, reg).ok).toBe(false);
    expect(checkRef({ evidenceId: 'ev_terms', quote: 'We refund partial periods' }, reg).ok).toBe(false);
    expect(checkRef({ evidenceId: 'ev_terms', quote: 'trial', start: 0, end: 5 }, reg)).toEqual({ ok: false, reason: 'offset_mismatch' });
  });
  it('rejects ambiguous quotes without offsets', () => {
    const e2 = { ...ev, id: 'ev_dup', normalizedText: 'cancel anytime. cancel anytime.' };
    expect(checkRef({ evidenceId: 'ev_dup', quote: 'cancel anytime' }, new Map([[e2.id, e2]]))).toEqual({ ok: false, reason: 'quote_ambiguous' });
  });
  it('scope: wrong plan/region/merchant or stale does not apply; unknown target plan is unknown', () => {
    expect(scopeApplies(scope, scope)).toBe('applies');
    expect(scopeApplies({ ...scope, planId: 'monthly' }, scope)).toBe('does_not_apply');
    expect(scopeApplies({ ...scope, merchantKey: 'other' }, scope)).toBe('does_not_apply');
    expect(scopeApplies({ ...scope, validTo: '2026-01-01T00:00:00Z' }, scope)).toBe('does_not_apply');
    const noPlan: SourceScope = { merchantKey: scope.merchantKey, observedAt: scope.observedAt, language: scope.language };
    expect(scopeApplies(scope, noPlan)).toBe('unknown');
  });
});
