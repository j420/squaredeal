import { describe, it, expect } from 'vitest';
import { checkRef, normalizeText, scopeApplies, scopeCheck, validToReached, type Evidence, type SourceScope } from '../src/index.js';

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
  it('F25 version scope: stated versions must agree; a versioned fact against an unversioned target is unknown, never applies', () => {
    const v = (version?: string): SourceScope => ({ ...scope, ...(version !== undefined ? { version } : {}) });
    expect(scopeCheck(v('terms-2026-11'), v('terms-2026-12'))).toEqual({ applicability: 'does_not_apply', mismatch: 'version' });
    expect(scopeCheck(v('terms-2026-11'), v())).toEqual({ applicability: 'unknown', mismatch: null });
    expect(scopeCheck(v('terms-2026-11'), v('terms-2026-11'))).toEqual({ applicability: 'applies', mismatch: null });
    expect(scopeCheck(v(), v('terms-2026-12'))).toEqual({ applicability: 'applies', mismatch: null });
    // A version mismatch is reported as such even when the fact has also expired (not mislabelled 'expired').
    expect(scopeCheck({ ...v('terms-2026-11'), validTo: '2020-01-01T00:00:00Z' }, v('terms-2026-12')).mismatch).toBe('version');
  });
  it('validTo is one shared exclusive boundary (UTC epoch seconds); scopeCheck names "expired" apart from other mismatches', () => {
    const V = '2027-11-20T00:00:00Z';
    expect(validToReached(V, '2027-11-19T23:59:59Z')).toBe(false);
    expect(validToReached(V, V)).toBe(true);
    expect(validToReached(V, '2027-11-20T00:00:01Z')).toBe(true);
    const at = (observedAt: string): SourceScope => ({ ...scope, observedAt });
    const fact: SourceScope = { ...scope, validTo: V };
    expect(scopeCheck(fact, at('2027-11-19T23:59:59Z')).mismatch).toBeNull();
    expect(scopeCheck(fact, at(V))).toEqual({ applicability: 'does_not_apply', mismatch: 'expired' });
    expect(scopeApplies(fact, at(V))).toBe('does_not_apply');
    expect(scopeCheck({ ...fact, merchantKey: 'other' }, at(V)).mismatch).toBe('merchant');
    expect(scopeCheck({ ...fact, planId: 'monthly' }, at(V)).mismatch).toBe('plan');
    expect(scopeCheck({ ...scope, validFrom: '2030-01-01T00:00:00Z' }, at(V)).mismatch).toBe('not_yet_valid');
  });
});
