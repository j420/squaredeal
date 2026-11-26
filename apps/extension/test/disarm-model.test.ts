/** F32 panel model: candidate selection from capture evidence and exact-cents verification. Synthetic, fictional data. */
import { describe, expect, it } from 'vitest';
import { CaptureResultSchema, type CaptureResult, type ControlObs, type DisarmResult } from '@sd/domain';
import { dueTodayTotal, modeled, planDisarm, singleAmount, verifyObserved, type DisarmCandidate } from '../src/panel/disarm.js';

const DEMO = 'http://shop.sd-fixture.test';
const REV1 = `sha256:${'1'.repeat(64)}`, REV2 = `sha256:${'2'.repeat(64)}`;
type Sn = { id: string; text: string; ctl?: string; vis?: 'visible' | 'suspicious'; role?: 'other' | 'price' | 'control_label' | 'terms' | 'total' };

function cap(o: { url?: string; rev?: string; snippets: Sn[]; controls: Partial<ControlObs>[]; requestId?: string }): CaptureResult {
  return CaptureResultSchema.parse({
    type: 'sd.captureResult', requestId: o.requestId ?? 'req_0123456789abcdef', sanitizedUrl: o.url ?? `${DEMO}/store/`, revision: o.rev ?? REV1,
    capturedAt: '2026-11-26T00:00:00Z', language: 'en', title: 'Fictional demo store',
    snippets: o.snippets.map((s, i) => ({ evidenceId: `ev_${s.id}`, role: s.role ?? 'other', text: s.text, visibility: s.vis ?? 'visible', order: i, ...(s.ctl ? { controlId: s.ctl } : {}) })),
    controls: o.controls.map((c) => ({ controlId: 'ctl_addon', kind: 'checkbox', labelEvidenceId: 'ev_label', state: 'checked', disabled: false, group: null, ...c })),
    coverage: { crossOriginFrames: 0, truncated: false, excludedSensitiveFields: 0 },
  });
}
const STORE: Sn[] = [
  { id: 'label', text: 'Add Priority Support — $4.99/month', ctl: 'ctl_addon', role: 'control_label' },
  { id: 'hint', text: 'Optional. Billed today and every month until removed.', ctl: 'ctl_addon', role: 'terms' },
  { id: 'line', text: '$4.99 today', role: 'price' },
  { id: 'due', text: 'Due today' },
  { id: 'amt', text: '$4.99', role: 'price' },
];
const store = (over: Partial<ControlObs> = {}, snippets: Sn[] = STORE, url?: string) => cap({ snippets, controls: [over], ...(url ? { url } : {}) });

describe('amounts and totals', () => {
  it('parses exactly one USD amount, else null', () => {
    expect(singleAmount('Add X — $4.99/month')).toEqual({ currency: 'USD', minor: '499' });
    expect(singleAmount('$1,299.00')).toEqual({ currency: 'USD', minor: '129900' });
    expect(singleAmount('$4.99 then $9.99')).toBeNull();
    expect(singleAmount('free')).toBeNull();
    expect(singleAmount('$4.9')).toBeNull();
  });
  it('finds the one "Due today" total (label + adjacent amount, or one snippet)', () => {
    expect(dueTodayTotal(store())?.amount.minor).toBe('499');
    expect(dueTodayTotal(cap({ snippets: [{ id: 't', text: 'Due today: $12.50', role: 'total' }], controls: [] }))?.amount.minor).toBe('1250');
    // Two competing totals → none (fail closed).
    expect(dueTodayTotal(cap({ snippets: [{ id: 'a', text: 'Due today $0.00' }, { id: 'b', text: 'Total due today $1.00' }], controls: [] }))).toBeNull();
    // Hidden total text never counts.
    expect(dueTodayTotal(cap({ snippets: [{ id: 'a', text: 'Due today $0.00', vis: 'suspicious' }], controls: [] }))).toBeNull();
  });
});

describe('planDisarm', () => {
  it('demo store, checked optional add-on: one candidate with exact modeled totals', () => {
    const p = planDisarm(store(), [DEMO]);
    expect(p).toEqual({ kind: 'candidate', candidate: {
      controlId: 'ctl_addon', revision: REV1, label: 'Add Priority Support — $4.99/month',
      amount: { currency: 'USD', minor: '499' }, totalBefore: { currency: 'USD', minor: '499' }, totalAfter: { currency: 'USD', minor: '0' },
    } });
  });
  it('a non-demo origin gets guidance only, never a candidate', () => {
    expect(planDisarm(store({}, STORE, 'https://merchant.example/checkout'), [DEMO])).toEqual({ kind: 'guidance', labels: ['Add Priority Support — $4.99/month'] });
    expect(planDisarm(store(), [])).toMatchObject({ kind: 'guidance' }); // a build with no demo store
  });
  it.each<[string, CaptureResult]>([
    ['unchecked', store({ state: 'unchecked' })],
    ['disabled', store({ disabled: true })],
    ['radio', store({ kind: 'radio', group: 'plan' })],
    ['no optional evidence', store({}, STORE.filter((s) => s.id !== 'hint'))],
    ['"not optional"', store({}, STORE.map((s) => s.id === 'hint' ? { ...s, text: 'Not optional for annual plans.' } : s))],
    ['optional only in hidden text', store({}, STORE.map((s) => s.id === 'hint' ? { ...s, vis: 'suspicious' as const } : s))],
    ['optional text not attributed to the control', store({}, STORE.map((s) => s.id === 'hint' ? { id: s.id, text: s.text } : s))],
    ['mandatory wording', store({}, [...STORE, { id: 'req', text: 'Required for this plan.', ctl: 'ctl_addon' }])],
    ['consent wording in the label', store({}, STORE.map((s) => s.id === 'label' ? { ...s, text: 'I agree to the Terms and Conditions (optional extras $4.99)' } : s))],
    ['hidden label', store({}, STORE.map((s) => s.id === 'label' ? { ...s, vis: 'suspicious' as const } : s))],
  ])('no candidate when: %s', (_n, c) => {
    expect(planDisarm(c, [DEMO]).kind).toBe('none');
  });
  it('unsupported (no change offered) when the total or price is not clear, or several add-ons are ticked', () => {
    expect(planDisarm(store({}, STORE.filter((s) => s.id !== 'amt')), [DEMO])).toEqual({ kind: 'unsupported', reason: 'no_total' });
    expect(planDisarm(store({}, STORE.map((s) => s.id === 'label' ? { ...s, text: 'Add Priority Support' } : s)), [DEMO])).toEqual({ kind: 'unsupported', reason: 'no_amount' });
    const two = cap({ snippets: [...STORE, { id: 'label2', text: 'Add gift wrap — $1.00', ctl: 'ctl_two' }, { id: 'hint2', text: 'Optional.', ctl: 'ctl_two' }],
      controls: [{}, { controlId: 'ctl_two', labelEvidenceId: 'ev_label2' }] });
    expect(planDisarm(two, [DEMO])).toEqual({ kind: 'unsupported', reason: 'several_addons' });
    // Add-on price above the page total: the arithmetic cannot be right → no offer.
    expect(planDisarm(store({}, STORE.map((s) => s.id === 'amt' ? { ...s, text: '$1.00' } : s)), [DEMO])).toEqual({ kind: 'unsupported', reason: 'no_total' });
  });
});

describe('verifyObserved (exact cents)', () => {
  const cand = (planDisarm(store(), [DEMO]) as { candidate: DisarmCandidate }).candidate;
  const afterPage = (total: string, state = 'unchecked') => cap({ rev: REV2, requestId: 'req_aaaaaaaaaaaa',
    snippets: [STORE[0]!, STORE[1]!, { id: 'due', text: 'Due today' }, { id: 'amt', text: total, role: 'price' }], controls: [{ state }] });
  const res = (after: CaptureResult, over: Partial<Extract<DisarmResult, { status: 'performed' }>> = {}): Extract<DisarmResult, { status: 'performed' }> => ({
    type: 'sd.actionObserved', requestId: 'req_aaaaaaaaaaaa', token: 'a'.repeat(32), op: 'untick', controlId: 'ctl_addon', status: 'performed',
    observedState: 'unchecked', afterControlId: 'ctl_addon', otherControlsChanged: false, after, ...over,
  });
  it('verified when the page shows exactly the modeled total and the box changed', () => {
    expect(verifyObserved(cand, 'untick', res(afterPage('$0.00')))).toMatchObject({ kind: 'verified', observedTotal: { minor: '0' }, afterControlId: 'ctl_addon' });
    expect(modeled(cand, 'retick')).toEqual({ from: { currency: 'USD', minor: '0' }, to: { currency: 'USD', minor: '499' } });
  });
  it.each<[string, Extract<DisarmResult, { status: 'performed' }>, string]>([
    ['total off by one cent', res(afterPage('$0.01')), 'total_differs'],
    ['total unchanged', res(afterPage('$4.99')), 'total_differs'],
    ['box re-ticked by the page', res(afterPage('$0.00', 'checked'), { observedState: 'checked' }), 'value_unchanged'],
    ['other controls changed too', res(afterPage('$0.00'), { otherControlsChanged: true }), 'other_controls_changed'],
    ['control vanished', res(afterPage('$0.00'), { afterControlId: null }), 'control_lost'],
    ['total unreadable', res(cap({ rev: REV2, snippets: [STORE[0]!], controls: [{ state: 'unchecked' }] })), 'total_unreadable'],
  ])('mismatch: %s', (_n, r, why) => {
    expect(verifyObserved(cand, 'untick', r)).toMatchObject({ kind: 'mismatch', why });
  });
});
