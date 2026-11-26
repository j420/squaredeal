/**
 * F32 content-side decision logic (pure; the DOM half is covered by tests/e2e/disarm-store.spec.ts
 * on the real built store). Synthetic ids only.
 */
import { describe, expect, it } from 'vitest';
import type { DisarmRequest } from '@sd/domain';
import { TOKEN_SKEW_MS, TokenLedger, evaluateDisarm, type DisarmFacts, type TargetFacts } from '../src/content/action-guard.js';

const REV = `sha256:${'a'.repeat(64)}`, REV2 = `sha256:${'b'.repeat(64)}`;
const ORIGIN = 'http://shop.sd-fixture.test';
const T0 = 1_800_000_000_000;
const req = (over: Partial<DisarmRequest> = {}): DisarmRequest => ({
  type: 'sd.disarm', requestId: 'req_0123456789abcdef', token: '0123456789abcdef0123456789abcdef', op: 'untick',
  controlId: 'ctl_addon', revision: REV, expected: 'checked', expiresAt: T0 + 30_000, ...over,
});
const target = (over: Partial<TargetFacts> = {}): TargetFacts => ({
  kind: 'checkbox', pathDigest: 'p1', labelDigest: 'l1', sameLabelCount: 1, samePathCount: 1, checked: true, disabled: false,
  required: false, unsupportedContext: false, optionalEvidence: true, mandatoryWording: false, ...over,
});
const facts = (over: Partial<DisarmFacts> = {}, t: Partial<TargetFacts> = {}): DisarmFacts => ({
  pageOrigin: ORIGIN, demoOrigins: [ORIGIN], currentRevision: REV, remembered: { pathDigest: 'p1', labelDigest: 'l1' },
  target: target(t), untickedByUs: false, ...over,
});

describe('TokenLedger (single use, 30 s expiry)', () => {
  it('accepts a fresh token once, then refuses the replay', () => {
    const l = new TokenLedger();
    expect(l.consume('t1', T0 + 30_000, T0)).toBeNull();
    expect(l.consume('t1', T0 + 30_000, T0 + 1)).toBe('token_replayed');
    expect(l.consume('t2', T0 + 30_000, T0 + 1)).toBeNull();
  });
  it('refuses an expired token, and consumes it (no retry after a refusal)', () => {
    const l = new TokenLedger();
    expect(l.consume('t1', T0, T0 + 1)).toBe('token_expired');
    expect(l.consume('t1', T0 + 60_000, T0 + 2)).toBe('token_replayed');
  });
  it('refuses a token whose lifetime exceeds the 30 s policy (+ skew)', () => {
    const l = new TokenLedger();
    expect(l.consume('t1', T0 + 30_000 + TOKEN_SKEW_MS + 1, T0)).toBe('token_expired');
    expect(l.consume('t2', T0 + 30_000 + TOKEN_SKEW_MS, T0)).toBeNull();
  });
  it('a full ledger fails closed instead of forgetting a live token', () => {
    const l = new TokenLedger();
    for (let i = 0; i < 256; i++) expect(l.consume(`t${i}`, T0 + 30_000, T0)).toBeNull();
    expect(l.consume('fresh', T0 + 30_000, T0)).toBe('token_replayed');
    // Once they have expired they are pruned and new tokens are accepted again.
    const later = T0 + 30_000 + TOKEN_SKEW_MS + 1;
    expect(l.consume('fresh2', later + 30_000, later)).toBeNull();
  });
});

describe('evaluateDisarm', () => {
  it('allows the supported case: demo origin, current revision, same identity, optional, checked, enabled', () => {
    expect(evaluateDisarm(req(), facts())).toBeNull();
  });
  it.each<[string, DisarmFacts, string]>([
    ['wrong origin', facts({ pageOrigin: 'https://merchant.example' }), 'not_demo_origin'],
    ['opaque origin', facts({ pageOrigin: 'null', demoOrigins: ['null'] }), 'not_demo_origin'],
    ['empty demo list (release without a store)', facts({ demoOrigins: [] }), 'not_demo_origin'],
    ['revision mismatch', facts({ currentRevision: REV2 }), 'stale_revision'],
    ['control gone', facts({ target: null }), 'unknown_control'],
    ['never captured at that revision', facts({ remembered: null }), 'not_captured'],
    ['structural path changed', facts({}, { pathDigest: 'p2' }), 'identity_mismatch'],
    ['label changed', facts({}, { labelDigest: 'l2' }), 'identity_mismatch'],
    ['radio', facts({}, { kind: 'radio' }), 'not_checkbox'],
    ['duplicate label', facts({}, { sameLabelCount: 2 }), 'ambiguous_control'],
    ['duplicate path', facts({}, { samePathCount: 2 }), 'ambiguous_control'],
    ['disabled', facts({}, { disabled: true }), 'disabled'],
    ['required attribute', facts({}, { required: true }), 'mandatory_control'],
    ['mandatory wording', facts({}, { mandatoryWording: true }), 'mandatory_control'],
    ['no optional evidence', facts({}, { optionalEvidence: false }), 'not_optional'],
    ['form-owned / inside a button or link', facts({}, { unsupportedContext: true }), 'unsupported_context'],
    ['currently unchecked', facts({}, { checked: false }), 'unexpected_state'],
  ])('refuses: %s', (_name, f, reason) => {
    expect(evaluateDisarm(req(), f)).toBe(reason);
  });
  it('retick (Undo) requires the box to be unchecked AND unticked by this document\'s Square Deal', () => {
    const r = req({ op: 'retick', expected: 'unchecked' });
    expect(evaluateDisarm(r, facts({ untickedByUs: false }, { checked: false }))).toBe('not_undoable');
    expect(evaluateDisarm(r, facts({ untickedByUs: true }, { checked: false }))).toBeNull();
    expect(evaluateDisarm(r, facts({ untickedByUs: true }, { checked: true }))).toBe('unexpected_state');
  });
  it('an op/expected mismatch can never pass (defence in depth behind the schema)', () => {
    expect(evaluateDisarm(req({ expected: 'unchecked' }), facts({}, { checked: false }))).toBe('unexpected_state');
  });
});
