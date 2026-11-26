/**
 * F08 Evidence Hunter — pure logic + the additive domain contract. Synthetic fictional data only.
 * REAL: @sd/domain schemas/scopeApplies, @sd/extract (rules + compile), @sd/engine. No fakes needed.
 */
import { describe, expect, it } from 'vitest';
import {
  CaptureResultSchema, EvidenceSchema, MAX_SNIPPETS, SelectionRequestSchema, SelectionResultSchema, type CaptureResult,
} from '@sd/domain';
import { compileOffer, rulesClaims } from '@sd/extract';
import { selection } from './hunt-fixtures.js';
import { combineCapture, findingText, huntTarget, isHuntField, judgeSelection, observedPlaces, relabelEvidence, type AppliedSelection } from '../src/panel/evidence-hunter.js';

const NOW = '2026-11-26T00:00:00Z';
const REV = `sha256:${'a'.repeat(64)}`;
type S = { id: string; role: 'heading' | 'price' | 'total' | 'terms' | 'notice' | 'policy_link' | 'button_label' | 'other' | 'control_label'; text: string; controlId?: string; visibility?: 'visible' | 'suspicious' };

/** Two plans (Annual checked), cancellation effective time ambiguous — like store scenario C. */
const SNIPS: S[] = [
  { id: 'head', role: 'heading', text: 'Fictional Gym membership' },
  { id: 'annual', role: 'control_label', text: 'Annual', controlId: 'ctl_annual' },
  { id: 'annual_price', role: 'price', text: '7-day free trial, then $119.88/year', controlId: 'ctl_annual' },
  { id: 'monthly', role: 'control_label', text: 'Monthly', controlId: 'ctl_monthly' },
  { id: 'monthly_price', role: 'price', text: '7-day free trial, then $12.99/month', controlId: 'ctl_monthly' },
  { id: 'proc', role: 'terms', text: 'Cancellation requests are processed within 72 hours.' },
  { id: 'eff', role: 'terms', text: 'Cancellation is effective in line with our processing times.' },
  { id: 'tz', role: 'notice', text: 'All times and dates are in UTC.' },
  { id: 'link', role: 'policy_link', text: 'Cancellation policy (link: /help/cancel)' },
  { id: 'btn', role: 'button_label', text: 'Read the subscription terms' },
  { id: 'buy', role: 'button_label', text: 'Start free trial' },
  { id: 'hid', role: 'policy_link', text: 'Hidden terms', visibility: 'suspicious' },
];

function capture(snips: S[] = SNIPS, url = 'https://shop.fictional.test/checkout'): CaptureResult {
  return CaptureResultSchema.parse({
    type: 'sd.captureResult', requestId: 'req_test0001', sanitizedUrl: url, revision: REV, capturedAt: NOW, language: 'en', title: 'Fictional checkout',
    snippets: snips.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role, text: s.text, visibility: s.visibility ?? 'visible', order: i, ...(s.controlId ? { controlId: s.controlId } : {}) })),
    controls: [
      { controlId: 'ctl_annual', kind: 'radio', labelEvidenceId: 'ev_annual', state: 'checked', disabled: false, group: 'plan' },
      { controlId: 'ctl_monthly', kind: 'radio', labelEvidenceId: 'ev_monthly', state: 'unchecked', disabled: false, group: 'plan' },
    ],
    coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
  });
}

async function offerFor(c: CaptureResult = capture()) {
  const claims = rulesClaims(c);
  if (!claims) throw new Error('no claims');
  return (await compileOffer(claims, c, { now: NOW, merchantKey: 'shop.fictional.test', zone: 'UTC' })).offer;
}

describe('domain contract: SelectionRequest / SelectionResult (additive)', () => {
  it('request is strict: only type, requestId and the want enum', () => {
    expect(SelectionRequestSchema.safeParse({ type: 'sd.captureSelection', requestId: 'req_abcdefgh', want: 'selection' }).success).toBe(true);
    expect(SelectionRequestSchema.safeParse({ type: 'sd.captureSelection', requestId: 'req_abcdefgh', want: 'selection', url: 'https://x.test' }).success).toBe(false);
    expect(SelectionRequestSchema.safeParse({ type: 'sd.captureSelection', requestId: 'req_abcdefgh', want: 'everything' }).success).toBe(false);
    expect(SelectionRequestSchema.safeParse({ type: 'sd.capture', requestId: 'req_abcdefgh', want: 'selection' }).success).toBe(false);
  });
  it('result carries text iff status is ok; text bounded to 600; only visible; strict', () => {
    const ok = selection('Cancellation takes effect at the time we receive your request.');
    expect(ok.selection?.visibility).toBe('visible');
    const base = { ...ok };
    expect(SelectionResultSchema.safeParse({ ...base, status: 'no_selection' }).success).toBe(false); // text without ok
    expect(SelectionResultSchema.safeParse({ ...base, selection: null }).success).toBe(false); // ok without text
    expect(SelectionResultSchema.safeParse({ ...base, status: 'not_visible', selection: null }).success).toBe(true);
    expect(SelectionResultSchema.safeParse({ ...base, selection: { ...ok.selection, text: 'x'.repeat(601) } }).success).toBe(false);
    expect(SelectionResultSchema.safeParse({ ...base, selection: { ...ok.selection, visibility: 'suspicious' } }).success).toBe(false);
    expect(SelectionResultSchema.safeParse({ ...base, selection: { ...ok.selection, html: '<b>x</b>' } }).success).toBe(false);
    expect(SelectionResultSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
  });
});

describe('huntTarget / observedPlaces', () => {
  it('only cancellation/access/renewal fields are hunted', () => {
    expect(isHuntField('cancellation.effectiveOn')).toBe(true);
    expect(isHuntField('cancellation.accessEnd')).toBe(true);
    expect(isHuntField('option:abc.recurring')).toBe(true);
    expect(isHuntField('option:abc.dueNow')).toBe(false);
    expect(isHuntField('addon:x.amount')).toBe(false);
  });
  it('prefers the top question; otherwise the first hunt field in verify, then exit-plan clarifications', () => {
    const q = (field: string) => ({ field, question: 'q', keys: { gating: true, decisiveAnswers: 0, spreadMinor: null, worldsResolved: 1 } });
    const d = (next: string | null, rest: string[]) => ({ nextQuestion: next ? q(next) : null, clarifications: rest.map(q) }) as never;
    expect(huntTarget(d('cancellation.effectiveOn', []), null)).toEqual({ field: 'cancellation.effectiveOn', top: true });
    expect(huntTarget(d('option:a.dueNow', ['option:a.dueNow', 'cancellation.processing']), null)).toEqual({ field: 'cancellation.processing', top: false });
    expect(huntTarget(d(null, []), d('option:a.dueNow', ['option:a.dueNow', 'cancellation.effectiveOn']))).toEqual({ field: 'cancellation.effectiveOn', top: false });
    expect(huntTarget(d('option:a.dueNow', ['option:a.dueNow']), null)).toBeNull();
  });
  it('lists policy links (text + path, as captured) and terms/help headings or buttons; never suspicious text', () => {
    expect(observedPlaces(capture())).toEqual(['Cancellation policy (link: /help/cancel)', 'Read the subscription terms']);
  });
});

describe('judgeSelection: scope rules (REVIEW §7 F08)', () => {
  it('unscoped clause on the same merchant applies', async () => {
    const j = judgeSelection(selection('Cancellation takes effect at the time we receive your request.'), await offerFor());
    expect(j.applicability).toBe('applies');
    expect(j.findings).toEqual([]);
    expect(j.scope).toMatchObject({ merchantKey: 'shop.fictional.test', language: 'en' });
    expect(j.scope.planId).toBeUndefined();
  });
  it('a clause naming the checked plan applies (planId = selected option)', async () => {
    const offer = await offerFor();
    const j = judgeSelection(selection('On the Annual plan, cancellation takes effect at the time we receive your request.'), offer);
    expect([j.applicability, j.scope.planId, j.namesCheckoutPlan]).toEqual(['applies', offer.selectedOptionId, true]);
  });
  it('another plan of the same checkout → does_not_apply, with a reason naming both plans', async () => {
    const j = judgeSelection(selection('On the Monthly plan, cancellation takes effect immediately.'), await offerFor());
    expect(j.applicability).toBe('does_not_apply');
    expect(j.findings.map(findingText)).toEqual(['It is about the Monthly plan, but the checkout you checked is for Annual.']);
  });
  it('the heading alone can scope the text to another plan/region (FAQ section)', async () => {
    const j = judgeSelection(selection('Cancellation takes effect immediately.', { heading: 'Frequently asked questions — Monthly plan for customers in the United Kingdom' }), await offerFor());
    expect(j.applicability).toBe('does_not_apply');
    expect(j.findings.map((f) => f.kind)).toEqual(['other_plan', 'region']);
  });
  it('a named region the checkout does not state → unknown applicability, not used', async () => {
    for (const t of ['For UK customers, cancellation takes effect immediately.', 'Customers in the European Union: cancellation takes effect immediately.', 'In Canada, cancellation takes effect immediately.']) {
      const j = judgeSelection(selection(t), await offerFor());
      expect(j.applicability, t).toBe('unknown');
      expect(j.findings[0]?.kind, t).toBe('region');
    }
    // "us" as a pronoun is not a region.
    expect(judgeSelection(selection('Contact us and cancellation takes effect at the time we receive your request.'), await offerFor()).applicability).toBe('applies');
  });
  it('an unlisted named plan, several plans, a foreign currency, an archived version or another language are not used', async () => {
    const offer = await offerFor();
    const kinds = (t: string, o: Parameters<typeof selection>[1] = {}) => { const j = judgeSelection(selection(t, o), offer); return [j.applicability, j.findings.map((f) => f.kind)]; };
    expect(kinds('On the Family plan, cancellation takes effect immediately.')).toEqual(['does_not_apply', ['other_plan']]);
    expect(kinds('On the Annual and Monthly plans, cancellation takes effect immediately.')).toEqual(['unknown', ['several_plans']]);
    expect(kinds('Cancellation costs £5.')).toEqual(['unknown', ['foreign_currency']]);
    expect(kinds('Cancellation takes effect immediately.', { heading: 'Archived terms (previous version)' })).toEqual(['unknown', ['outdated']]);
    expect(kinds('These terms no longer apply. Cancellation takes effect immediately.')).toEqual(['unknown', ['outdated']]);
    expect(kinds('La cancelación es inmediata.', { language: 'es' })).toEqual(['unknown', ['language']]);
  });
  it('another website → does_not_apply', async () => {
    const j = judgeSelection(selection('Cancellation takes effect immediately.', { url: 'https://other.fictional.test/help' }), await offerFor());
    expect(j.applicability).toBe('does_not_apply');
    expect(findingText(j.findings[0] as never)).toBe('It is from a different website (other.fictional.test) than the checkout (shop.fictional.test).');
  });
});

describe('combineCapture / relabelEvidence', () => {
  const applied = (text: string, id = 'ev_sel_0001'): AppliedSelection => ({ selection: selection(text, { id }) as AppliedSelection['selection'], sourceKind: 'policy', scope: { merchantKey: 'shop.fictional.test', observedAt: NOW, language: 'en' } });
  it('adds the selection as one page-level terms snippet after the page, with the combined revision; the same text twice is added once', () => {
    const a = applied('Cancellation takes effect at the time we receive your request.');
    const c = combineCapture(capture(), [a, a], `sha256:${'c'.repeat(64)}`);
    if (typeof c === 'string') throw new Error(c);
    expect(c.snippets.length).toBe(SNIPS.length + 1);
    expect(c.snippets.at(-1)).toEqual({ evidenceId: 'ev_sel_0001', role: 'terms', text: a.selection.selection.text, visibility: 'visible', order: SNIPS.length });
    expect(c.revision).toBe(`sha256:${'c'.repeat(64)}`);
  });
  it('refuses to exceed the capture bound instead of dropping page text', () => {
    const many = Array.from({ length: MAX_SNIPPETS }, (_, i): S => ({ id: `n${i}`, role: 'other', text: `line ${i}` }));
    expect(combineCapture(capture(many), [applied('Cancellation takes effect immediately.')], REV)).toBe('capture_full');
  });
  it('the compiled evidence of a selection keeps its real provenance (policy page, selection, its own origin/scope)', async () => {
    const a = applied('Cancellation takes effect at the time we receive your request.');
    const c = combineCapture(capture(), [a], `sha256:${'c'.repeat(64)}`);
    if (typeof c === 'string') throw new Error(c);
    const { evidence } = await compileOffer(rulesClaims(c)!, c, { now: NOW, merchantKey: 'shop.fictional.test', zone: 'UTC' });
    const out = relabelEvidence(evidence, [a]);
    const ev = out.find((e) => e.id === 'ev_sel_0001');
    expect(ev).toMatchObject({ sourceKind: 'policy', captureMethod: 'selection', sanitizedOrigin: 'https://shop.fictional.test', redaction: 'none' });
    expect(EvidenceSchema.safeParse(ev).success).toBe(true);
    expect(out.filter((e) => e.sourceKind === 'checkout').length).toBe(evidence.length - 1);
  });
});
