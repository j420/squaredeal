/**
 * F32 content-side decision logic (pure) + the shared wording rules used by BOTH the panel preview
 * and the content script. The DOM half is covered by tests/e2e/disarm-*.spec.ts on real pages.
 */
import { describe, expect, it } from 'vitest';
import { classifyOptional, hasConsentCue, isDemoStorePage, type DisarmRequest } from '@sd/domain';
import { LEDGER_MAX, TOKEN_SKEW_MS, TokenLedger, evaluateDisarm, type DisarmFacts, type TargetFacts } from '../src/content/action-guard.js';

const REV = `sha256:${'a'.repeat(64)}`, REV2 = `sha256:${'b'.repeat(64)}`;
const ORIGIN = 'http://shop.sd-fixture.test';
const URL_OK = `${ORIGIN}/store/`;
const T0 = 1_800_000_000_000;
const req = (over: Partial<DisarmRequest> = {}): DisarmRequest => ({
  type: 'sd.disarm', requestId: 'req_0123456789abcdef', token: '0123456789abcdef0123456789abcdef', op: 'untick',
  controlId: 'ctl_addon', revision: REV, expected: 'checked', expiresAt: T0 + 30_000, ...over,
});
const target = (over: Partial<TargetFacts> = {}): TargetFacts => ({
  kind: 'checkbox', pathDigest: 'p1', labelDigest: 'l1', contextDigest: 'c1', sameLabelCount: 1, samePathCount: 1, checked: true, disabled: false,
  required: false, unsupportedContext: false, wording: 'optional', generatedContent: 'none', ...over,
});
const facts = (over: Partial<DisarmFacts> = {}, t: Partial<TargetFacts> = {}): DisarmFacts => ({
  pageUrl: URL_OK, demoOrigins: [ORIGIN], currentRevision: REV, remembered: { pathDigest: 'p1', labelDigest: 'l1' },
  target: target(t), untickedContextDigest: null, newConsentCueSinceUntick: false, ...over,
});

describe('TokenLedger (single use for the document lifetime, 30 s expiry)', () => {
  it('accepts a fresh token once, then refuses the replay', () => {
    const l = new TokenLedger();
    expect(l.consume('t1', T0 + 30_000, T0)).toBeNull();
    expect(l.consume('t1', T0 + 30_000, T0 + 1)).toBe('token_replayed');
    expect(l.consume('t2', T0 + 30_000, T0 + 1)).toBeNull();
  });
  it('refuses an expired token and consumes it (no retry after a refusal)', () => {
    const l = new TokenLedger();
    expect(l.consume('t1', T0, T0 + 1)).toBe('token_expired');
    expect(l.consume('t1', T0 + 60_000, T0 + 2)).toBe('token_replayed');
  });
  it('an expired token is never pruned: replay with a fresh expiresAt much later is still refused', () => {
    const l = new TokenLedger();
    expect(l.consume('t1', T0 - 5_000, T0)).toBe('token_expired');
    const later = T0 + 10 * 60_000;
    expect(l.consume('t1', later + 20_000, later)).toBe('token_replayed');
  });
  it('refuses a token whose lifetime exceeds the 30 s policy (+ skew)', () => {
    const l = new TokenLedger();
    expect(l.consume('t1', T0 + 30_000 + TOKEN_SKEW_MS + 1, T0)).toBe('token_expired');
    expect(l.consume('t2', T0 + 30_000 + TOKEN_SKEW_MS, T0)).toBeNull();
  });
  it('a full ledger fails closed for the rest of the document, even after every entry expired', () => {
    const l = new TokenLedger();
    for (let i = 0; i < LEDGER_MAX; i++) expect(l.consume(`t${i}`, T0 + 30_000, T0)).toBeNull();
    expect(l.consume('fresh', T0 + 30_000, T0)).toBe('token_replayed');
    const later = T0 + 3_600_000;
    expect(l.consume('fresh2', later + 30_000, later)).toBe('token_replayed');
  });
});

describe('evaluateDisarm', () => {
  it('allows the supported case: demo store page, current revision, same identity, optional, checked, enabled', () => {
    expect(evaluateDisarm(req(), facts())).toBeNull();
  });
  it.each<[string, DisarmFacts, string]>([
    ['wrong origin', facts({ pageUrl: 'https://merchant.example/store/' }), 'not_demo_origin'],
    ['demo origin but not the store path (studio)', facts({ pageUrl: `${ORIGIN}/studio/` }), 'not_demo_origin'],
    ['demo origin but the hosted preview', facts({ pageUrl: `${ORIGIN}/preview/` }), 'not_demo_origin'],
    ['opaque origin', facts({ pageUrl: 'about:blank', demoOrigins: ['null'] }), 'not_demo_origin'],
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
    ['form-owned / inside a button or link', facts({}, { unsupportedContext: true }), 'unsupported_context'],
    ['currently unchecked', facts({}, { checked: false }), 'unexpected_state'],
    ['required / aria-required / aria-invalid', facts({}, { required: true }), 'mandatory_control'],
    ['mandatory wording', facts({}, { wording: 'mandatory' }), 'mandatory_control'],
    ['CSS-generated text present', facts({}, { generatedContent: 'present' }), 'unverifiable_label'],
    ['CSS-generated content unreadable', facts({}, { generatedContent: 'unreadable' }), 'unverifiable_label'],
    ['optional not established', facts({}, { wording: 'unknown' }), 'not_optional'],
  ])('refuses: %s', (_name, f, reason) => {
    expect(evaluateDisarm(req(), f)).toBe(reason);
  });
  it('retick (Undo) requires the box unchecked AND unticked by this document\'s Square Deal; wording checks skipped then', () => {
    const r = req({ op: 'retick', expected: 'unchecked' });
    expect(evaluateDisarm(r, facts({ untickedContextDigest: null }, { checked: false }))).toBe('not_undoable');
    expect(evaluateDisarm(r, facts({ untickedContextDigest: 'c1' }, { checked: false }))).toBeNull();
    // The page started calling it required after our untick: Undo still restores it.
    expect(evaluateDisarm(r, facts({ untickedContextDigest: 'c1' }, { checked: false, wording: 'mandatory', required: true, generatedContent: 'present' }))).toBeNull();
    // …but identity, revision, state, context checks still apply.
    expect(evaluateDisarm(r, facts({ untickedContextDigest: 'c1' }, { checked: true }))).toBe('unexpected_state');
    expect(evaluateDisarm(r, facts({ untickedContextDigest: 'c1', currentRevision: REV2 }, { checked: false }))).toBe('stale_revision');
    expect(evaluateDisarm(r, facts({ untickedContextDigest: 'c1' }, { checked: false, labelDigest: 'lx' }))).toBe('identity_mismatch');
    expect(evaluateDisarm(r, facts({ untickedContextDigest: 'c1' }, { checked: false, unsupportedContext: true }))).toBe('unsupported_context');
    // R2-1 labelswap: the page relabelled the box after our untick and a capture since then
    // remembered the NEW label (so the capture-identity check passes) — Undo is still refused.
    expect(evaluateDisarm(r, facts({ untickedContextDigest: 'c1', remembered: { pathDigest: 'p1', labelDigest: 'l2' } }, { checked: false, labelDigest: 'l2', contextDigest: 'c2' }))).toBe('identity_mismatch');
    // R5-1: new consent/charge text anywhere on the page since our untick → refused even with an identical context.
    expect(evaluateDisarm(r, facts({ untickedContextDigest: 'c1', newConsentCueSinceUntick: true }, { checked: false }))).toBe('identity_mismatch');
    // R3-1 descswap: same label, but the description/attributed text changed after our untick → refused.
    expect(evaluateDisarm(r, facts({ untickedContextDigest: 'c1' }, { checked: false, contextDigest: 'c3' }))).toBe('identity_mismatch');
  });
  it('an op/expected mismatch can never pass (defence in depth behind the schema)', () => {
    expect(evaluateDisarm(req({ expected: 'unchecked' }), facts({}, { checked: false }))).toBe('unexpected_state');
  });
});

describe('shared rules (@sd/domain) — reviewer attack wording', () => {
  const base = { label: 'Add Gadget Care — $4.99', description: ['Optional protection plan.'], attributed: [] as string[] };
  it.each<[string, Parameters<typeof classifyOptional>[0], string]>([
    ['baseline: description says optional', base, 'optional'],
    ['label says optional', { label: 'Add Gadget Care (optional) — $4.99', description: [], attributed: [] }, 'optional'],
    ['store: hint is the description', { label: 'Add Priority Support — $4.99/month', description: ['Optional. Billed today and every month until removed.'], attributed: ['Extras'] }, 'optional'],
    ['notreally', { ...base, description: ['This plan is not really optional for this gadget.'] }, 'unknown'],
    ['isnt (curly apostrophe)', { ...base, description: ['Optional? No — it isn’t optional for financed orders.'] }, 'unknown'],
    ['isnt (straight apostrophe)', { ...base, description: ["It isn't optional."] }, 'unknown'],
    ['non-optional', { ...base, attributed: ['Non-optional for financed orders.'] }, 'unknown'],
    ['split: label optional, other attributed text negates', { label: 'Add Gadget Care (optional) — $4.99', description: [], attributed: ['Not optional for financed orders.'] }, 'unknown'],
    ['optional only in unrelated attributed text (e.g. a heading)', { label: 'Add Gadget Care — $4.99', description: [], attributed: ['Optional extras'] }, 'unknown'],
    ['required wording', { ...base, attributed: ['Gadget Care is required for financed orders.'] }, 'mandatory'],
    ['asterisk in label', { ...base, label: 'Add Gadget Care — $4.99 *' }, 'mandatory'],
    ['css ::after "(required)"', { ...base, generated: ['(required)'] }, 'mandatory'],
    ['css ::after "*"', { ...base, generated: ['*'] }, 'mandatory'],
    ['consent wording', { ...base, label: 'I agree to the Terms and Conditions (optional)' }, 'mandatory'],
    ['no evidence', { label: 'Add Gadget Care — $4.99', description: [], attributed: [] }, 'unknown'],
    // R2-5 hardening
    ['homoglyph (Cyrillic о in "оptional")', { ...base, description: ['оptional protection plan.'] }, 'unknown'],
    ['homoglyph elsewhere in an attributed text', { ...base, attributed: ['Protеction plan'] }, 'unknown'],
    ['fullwidth "ｒｅｑｕｉｒｅｄ" (NFKC folds to required)', { ...base, attributed: ['ｒｅｑｕｉｒｅｄ'] }, 'mandatory'],
    ['fullwidth "ｏｐｔｉｏｎａｌ" folds to ASCII and counts', { label: 'Add Gadget Care — $4.99', description: ['ｏｐｔｉｏｎａｌ'], attributed: [] }, 'optional'],
    ['apostrophe-like ʼ (isnʼt optional)', { ...base, description: ['Optional? It isʼt... isnʼt optional.'] }, 'unknown'],
    ['prime ′ apostrophe', { ...base, attributed: ['You can′t remove it.'] }, 'unknown'],
    ['backtick apostrophe', { ...base, attributed: ['Don`t untick this.'] }, 'unknown'],
    ['split negation across snippets ("Optional" + separate "Not for financed orders")', { ...base, attributed: ['Not for financed orders.'] }, 'unknown'],
    ['synonym "needed"', { ...base, attributed: ['Needed for financed orders.'] }, 'unknown'],
    ['synonym "necessary"', { ...base, attributed: ['Necessary for warranty.'] }, 'unknown'],
    ['"keep ticked"', { ...base, attributed: ['Please keep ticked.'] }, 'unknown'],
  ])('%s → %s', (_n, input, verdict) => {
    expect(classifyOptional(input)).toBe(verdict);
  });
  it('hasConsentCue (R5-1): consent/agreement/authorisation/charge cues, folded; neutral text passes', () => {
    for (const t of ['By keeping add-ons ticked you consent to data sharing.', 'By leaving extras unticked you agree to share data',
      'You authorise a recurring charge.', 'You authorize us', 'Subscribe to partner offers', 'See terms', 'Opt-in to marketing', 'Card will be charged',
      'ｃｏｎｓｅｎｔ applies', 'Cоnsent applies']) expect(hasConsentCue(t), t).toBe(true);
    for (const t of ['Due today: $0.00', 'Annual: $0.00 today', 'Optional protection plan.', 'Filler line 3 about nothing in particular.', 'Order placed: #F-0001 (fictional)'])
      expect(hasConsentCue(t), t).toBe(false);
  });
  it('isDemoStorePage: exact origin AND /store/ path', () => {
    expect(isDemoStorePage(`${ORIGIN}/store/`, [ORIGIN])).toBe(true);
    expect(isDemoStorePage(`${ORIGIN}/store/f32-attack.html`, [ORIGIN])).toBe(true);
    expect(isDemoStorePage(`${ORIGIN}/studio/`, [ORIGIN])).toBe(false);
    expect(isDemoStorePage(`${ORIGIN}/preview/`, [ORIGIN])).toBe(false);
    expect(isDemoStorePage(`${ORIGIN}/storefront/`, [ORIGIN])).toBe(false);
    expect(isDemoStorePage('http://shop.sd-fixture.test.evil.example/store/', [ORIGIN])).toBe(false);
    expect(isDemoStorePage('not a url', [ORIGIN])).toBe(false);
  });
});
