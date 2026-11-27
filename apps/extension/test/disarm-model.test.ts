/** F32 panel model: candidate selection from capture evidence and exact-cents verification. Synthetic, fictional data. */
import { describe, expect, it } from 'vitest';
import { CaptureResultSchema, type CaptureResult, type ControlObs, type DisarmResult } from '@sd/domain';
import { dueTodayTotal, mismatchCopy, modeled, planDisarm, singleAmount, unexpectedTextChanges, verifyObserved, type DisarmCandidate } from '../src/panel/disarm.js';

const DEMO = 'http://shop.sd-fixture.test';
/** The raw tab URL equals the capture's URL in these synthetic cases. */
const planOf = (c: CaptureResult, o: readonly string[]) => planDisarm(c, o, c.sanitizedUrl);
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
  { id: 'linename', text: 'Priority Support' },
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
    const p = planOf(store(), [DEMO]);
    expect(p).toEqual({ kind: 'candidate', candidate: {
      controlId: 'ctl_addon', revision: REV1, label: 'Add Priority Support — $4.99/month',
      amount: { currency: 'USD', minor: '499' }, totalBefore: { currency: 'USD', minor: '499' }, totalAfter: { currency: 'USD', minor: '0' },
    } });
  });
  it('a non-demo origin gets guidance only, never a candidate', () => {
    expect(planOf(store({}, STORE, 'https://merchant.example/checkout'), [DEMO])).toEqual({ kind: 'guidance', labels: ['Add Priority Support — $4.99/month'] });
    expect(planOf(store(), [])).toMatchObject({ kind: 'guidance' }); // a build with no demo store
    // The demo origin also hosts the studio and the preview: only /store/ may be acted on.
    expect(planOf(store({}, STORE, `${DEMO}/preview/`), [DEMO])).toMatchObject({ kind: 'guidance' });
    expect(planOf(store({}, STORE, `${DEMO}/studio/`), [DEMO])).toMatchObject({ kind: 'guidance' });
  });
  it.each<[string, CaptureResult]>([
    ['unchecked', store({ state: 'unchecked' })],
    ['disabled', store({ disabled: true })],
    ['radio', store({ kind: 'radio', group: 'plan' })],
    ['no optional evidence', store({}, STORE.filter((s) => s.id !== 'hint'))],
    ['"not optional"', store({}, STORE.map((s) => s.id === 'hint' ? { ...s, text: 'Not optional for annual plans.' } : s))],
    ['"not really optional"', store({}, STORE.map((s) => s.id === 'hint' ? { ...s, text: 'This plan is not really optional for this gadget.' } : s))],
    ['"isn’t optional"', store({}, STORE.map((s) => s.id === 'hint' ? { ...s, text: 'Optional? No — it isn’t optional for financed orders.' } : s))],
    ['split: label optional, other attributed text negates', store({}, [...STORE.map((s) => s.id === 'label' ? { ...s, text: 'Add Priority Support (optional) — $4.99/month' } : s), { id: 'neg', text: 'Not optional for financed orders.', ctl: 'ctl_addon' }])],
    ['asterisk in label', store({}, STORE.map((s) => s.id === 'label' ? { ...s, text: 'Add Priority Support — $4.99/month *' } : s))],
    ['optional only in hidden text', store({}, STORE.map((s) => s.id === 'hint' ? { ...s, vis: 'suspicious' as const } : s))],
    ['optional text not attributed to the control', store({}, STORE.map((s) => s.id === 'hint' ? { id: s.id, text: s.text } : s))],
    ['mandatory wording', store({}, [...STORE, { id: 'req', text: 'Required for this plan.', ctl: 'ctl_addon' }])],
    ['consent wording in the label', store({}, STORE.map((s) => s.id === 'label' ? { ...s, text: 'I agree to the Terms and Conditions (optional extras $4.99)' } : s))],
    ['hidden label', store({}, STORE.map((s) => s.id === 'label' ? { ...s, vis: 'suspicious' as const } : s))],
  ])('no candidate when: %s', (_n, c) => {
    expect(planOf(c, [DEMO]).kind).toBe('none');
  });
  it('unsupported (no change offered) when the total or price is not clear, or several add-ons are ticked', () => {
    expect(planOf(store({}, STORE.filter((s) => s.id !== 'amt')), [DEMO])).toEqual({ kind: 'unsupported', reason: 'no_total' });
    expect(planOf(store({}, STORE.map((s) => s.id === 'label' ? { ...s, text: 'Add Priority Support' } : s)), [DEMO])).toEqual({ kind: 'unsupported', reason: 'no_amount' });
    const two = cap({ snippets: [...STORE, { id: 'label2', text: 'Add gift wrap — $1.00', ctl: 'ctl_two' }, { id: 'hint2', text: 'Optional.', ctl: 'ctl_two' }],
      controls: [{}, { controlId: 'ctl_two', labelEvidenceId: 'ev_label2' }] });
    expect(planOf(two, [DEMO])).toEqual({ kind: 'unsupported', reason: 'several_addons' });
    // Add-on price above the page total: the arithmetic cannot be right → no offer.
    expect(planOf(store({}, STORE.map((s) => s.id === 'amt' ? { ...s, text: '$1.00' } : s)), [DEMO])).toEqual({ kind: 'unsupported', reason: 'no_total' });
  });
});

describe('verifyObserved (exact cents)', () => {
  const cand = (planOf(store(), [DEMO]) as { candidate: DisarmCandidate }).candidate;
  const afterPage = (total: string, state = 'unchecked') => cap({ rev: REV2, requestId: 'req_aaaaaaaaaaaa',
    snippets: [STORE[0]!, STORE[1]!, { id: 'due', text: 'Due today' }, { id: 'amt', text: total, role: 'price' }], controls: [{ state }] });
  const res = (after: CaptureResult, over: Partial<Extract<DisarmResult, { status: 'performed' }>> = {}): Extract<DisarmResult, { status: 'performed' }> => ({
    type: 'sd.actionObserved', requestId: 'req_aaaaaaaaaaaa', token: 'a'.repeat(32), op: 'untick', controlId: 'ctl_addon', status: 'performed',
    observedState: 'unchecked', afterControlId: 'ctl_addon', otherControlsChanged: false, outsideAttributesChanged: false, rowPresentationChanged: false, hiddenAreasChanged: false, undoEligible: true, after, ...over,
  });
  it('verified when the page shows exactly the modeled total and the box changed', () => {
    expect(verifyObserved(cand, 'untick', res(afterPage('$0.00')), store())).toMatchObject({ kind: 'verified', observedTotal: { minor: '0' }, afterControlId: 'ctl_addon' });
    expect(modeled(cand, 'retick')).toEqual({ from: { currency: 'USD', minor: '0' }, to: { currency: 'USD', minor: '499' } });
  });
  it.each<[string, Extract<DisarmResult, { status: 'performed' }>, string]>([
    ['total off by one cent', res(afterPage('$0.01')), 'total_differs'],
    ['total unchanged', res(afterPage('$4.99')), 'total_differs'],
    ['box re-ticked by the page', res(afterPage('$0.00', 'checked'), { observedState: 'checked' }), 'value_unchanged'],
    ['other controls changed too', res(afterPage('$0.00'), { otherControlsChanged: true }), 'other_controls_changed'],
    ['control vanished', res(afterPage('$0.00'), { afterControlId: null }), 'control_lost'],
    ['total vanished (a page change, never Verified)', res(cap({ rev: REV2, snippets: [STORE[0]!, STORE[1]!], controls: [{ state: 'unchecked' }] })), 'page_changed_more'],
    ['page also says "Order placed"', res(cap({ rev: REV2, snippets: [...afterPage('$0.00').snippets.map((x) => ({ id: x.evidenceId.slice(3), text: x.text, ...(x.controlId ? { ctl: x.controlId } : {}) })), { id: 'ord', text: 'Order placed: #F-0001 (fictional)' }], controls: [{ state: 'unchecked' }] })), 'page_changed_more'],
    ['hint turned into "required" after the untick', res(cap({ rev: REV2, snippets: [STORE[0]!, { id: 'hint', text: 'Priority Support is required for financed orders.', ctl: 'ctl_addon' }, { id: 'due', text: 'Due today' }, { id: 'amt', text: '$0.00' }], controls: [{ state: 'unchecked' }] })), 'page_changed_more'],
  ])('mismatch: %s', (_n, r, why) => {
    expect(verifyObserved(cand, 'untick', r, store())).toMatchObject({ kind: 'mismatch', why });
  });
  it('Undo (retick) is Verified only when the page is back to the ORIGINAL revision read before the preview', () => {
    const undoCand: DisarmCandidate = { ...cand, revision: REV2 };
    const back = store(); // the page exactly as first read
    const r = res(back, { op: 'retick', observedState: 'checked' });
    expect(verifyObserved(undoCand, 'retick', r, afterPage('$0.00'), back.revision)).toMatchObject({ kind: 'verified' });
    const other = `sha256:${'9'.repeat(64)}`;
    expect(verifyObserved(undoCand, 'retick', r, afterPage('$0.00'), other)).toMatchObject({ kind: 'mismatch', why: 'not_restored' });
    expect(verifyObserved(undoCand, 'retick', r, afterPage('$0.00'))).toMatchObject({ kind: 'mismatch', why: 'not_restored' }); // origin unknown: fail closed
    expect(mismatchCopy('not_restored')).toContain('isn’t back to exactly how Square Deal first read it');
  });
  it('a mismatch records whether Square Deal\'s change took effect (Undo is offered then)', () => {
    expect(verifyObserved(cand, 'untick', res(afterPage('$0.00'), { otherControlsChanged: true }), store())).toMatchObject({ changed: true });
    expect(verifyObserved(cand, 'untick', res(afterPage('$0.00', 'checked'), { observedState: 'checked' }), store())).toMatchObject({ changed: false });
  });
  it('the add-on\'s own summary lines may disappear on untick (and only on untick)', () => {
    expect(unexpectedTextChanges(cand, 'untick', store(), afterPage('$0.00'))).toEqual([]);
    // The same line APPEARING on an untick is wrong-way.
    expect(unexpectedTextChanges(cand, 'untick', afterPage('$0.00'), store())).toEqual(['Priority Support', '$4.99 today']);
    expect(unexpectedTextChanges(cand, 'retick', afterPage('$0.00'), store())).toEqual([]);
    // Grouped summary line ("name: amount today") is the add-on's own line; another name or amount is not.
    // The grouped line REPLACES the separate name + amount lines, in place (as the real store renders it).
    const withLine = (t: string) => cap({ snippets: STORE.filter((s) => s.id !== 'linename').map((s) => (s.id === 'line' ? { id: 'line', text: t } : s)), controls: [{}] });
    expect(unexpectedTextChanges(cand, 'untick', withLine('Priority Support: $4.99 today'), afterPage('$0.00'))).toEqual([]);
    expect(unexpectedTextChanges(cand, 'untick', withLine('Gift wrap: $4.99 today'), afterPage('$0.00'))).toEqual(['Gift wrap: $4.99 today']);
    expect(unexpectedTextChanges(cand, 'untick', withLine('Priority Support: $5.99 today'), afterPage('$0.00'))).toEqual(['Priority Support: $5.99 today']);
  });
  it('failure copy follows the reason: "nothing else touched" only when the box itself did not change', () => {
    expect(mismatchCopy('value_unchanged')).toBe('Page didn’t change as expected; nothing else touched.');
    for (const w of ['other_controls_changed', 'page_changed_more', 'total_differs', 'total_unreadable', 'control_lost'] as const) {
      expect(mismatchCopy(w)).not.toContain('nothing else touched');
    }
    expect(mismatchCopy('other_controls_changed')).toContain('The page changed more than expected');
    expect(mismatchCopy('page_changed_more')).toContain('The page changed more than expected');
  });
});

describe('re-review R2 (panel side)', () => {
  const cand = (planOf(store(), [DEMO]) as { candidate: DisarmCandidate }).candidate;
  const page = (snips: Sn[], over: { state?: string; coverage?: Partial<CaptureResult['coverage']> } = {}): CaptureResult => {
    const c = cap({ rev: REV2, requestId: 'req_aaaaaaaaaaaa', snippets: snips, controls: [{ state: over.state ?? 'unchecked' }] });
    return { ...c, coverage: { ...c.coverage, ...over.coverage } };
  };
  const base: Sn[] = [STORE[0]!, STORE[1]!, { id: 'due', text: 'Due today' }, { id: 'amt', text: '$0.00', role: 'price' }];
  const res = (after: CaptureResult, over: Partial<Extract<DisarmResult, { status: 'performed' }>> = {}): Extract<DisarmResult, { status: 'performed' }> => ({
    type: 'sd.actionObserved', requestId: 'req_aaaaaaaaaaaa', token: 'a'.repeat(32), op: 'untick', controlId: 'ctl_addon', status: 'performed',
    observedState: 'unchecked', afterControlId: 'ctl_addon', otherControlsChanged: false, outsideAttributesChanged: false, rowPresentationChanged: false, hiddenAreasChanged: false, undoEligible: true, after, ...over,
  });
  it('R8 occurrence matching: the add-on block PLUS a second "$4.99" (sharedname) or another product\'s filler line (fillerrm) is unexpected', () => {
    const tail: Sn[] = [{ id: 'due', text: 'Due today' }, { id: 'amt', text: '$4.99' }];
    const sharedBefore = store({}, [STORE[0]!, STORE[1]!, { id: 'n', text: 'Priority Support' }, { id: 'a', text: '$4.99' }, { id: 'x', text: 'Something else' }, { id: 'a2', text: '$4.99' }, ...tail]);
    const sharedAfter = page([STORE[0]!, STORE[1]!, { id: 'x', text: 'Something else' }, { id: 'due', text: 'Due today' }, { id: 'amt', text: '$0.00' }]);
    expect(unexpectedTextChanges(cand, 'untick', sharedBefore, sharedAfter)).toEqual(['$4.99']);
    expect(verifyObserved(cand, 'untick', res(sharedAfter), sharedBefore)).toMatchObject({ kind: 'mismatch', why: 'page_changed_more' });
    const fillerBefore = store({}, [STORE[0]!, STORE[1]!, { id: 'm', text: 'Membership $9.99' }, { id: 'f', text: 'monthly' }, ...tail]);
    const fillerAfter = page([STORE[0]!, STORE[1]!, { id: 'm', text: 'Membership $9.99' }, { id: 'due', text: 'Due today' }, { id: 'amt', text: '$0.00' }]);
    expect(unexpectedTextChanges(cand, 'untick', fillerBefore, fillerAfter)).toEqual(['monthly']);
    // The honest block (name, amount, filler — contiguous) is consumed exactly once.
    const honestBefore = store({}, [STORE[0]!, STORE[1]!, { id: 'n', text: 'Priority Support' }, { id: 'a', text: '$4.99' }, { id: 'f', text: 'today' }, ...tail]);
    expect(unexpectedTextChanges(cand, 'untick', honestBefore, page(base))).toEqual([]);
  });
  it('R2-2 totalsneak: a total line whose words changed (amount masked) is a page change, never Verified', () => {
    const before = store({}, [STORE[0]!, STORE[1]!, { id: 'due', text: 'Due today $4.99' }]);
    const sneaky = page([STORE[0]!, STORE[1]!, { id: 'due', text: 'Due today $0.00 — order #F-0001 placed, card charged' }]);
    expect(verifyObserved(cand, 'untick', res(sneaky), before)).toMatchObject({ kind: 'mismatch', why: 'page_changed_more' });
    // A whole-snippet total must be exactly "<label> <amount>".
    expect(dueTodayTotal(sneaky)).toBeNull();
    const honest = page([STORE[0]!, STORE[1]!, { id: 'due', text: 'Due today $0.00' }]);
    expect(verifyObserved(cand, 'untick', res(honest), before)).toMatchObject({ kind: 'verified' });
  });
  it('R2-3: a truncated / shadow-skipped / cross-origin-framed capture is never Verified (page_unverifiable)', () => {
    for (const coverage of [{ truncated: true }, { shadowRootsSkipped: 1 }, { crossOriginFrames: 1 }]) {
      expect(verifyObserved(cand, 'untick', res(page(base, { coverage })), store())).toMatchObject({ kind: 'mismatch', why: 'page_unverifiable' });
    }
    const truncatedBefore: CaptureResult = { ...store(), coverage: { ...store().coverage, truncated: true } };
    expect(verifyObserved(cand, 'untick', res(page(base)), truncatedBefore)).toMatchObject({ why: 'page_unverifiable' });
    expect(planOf(truncatedBefore, [DEMO])).toEqual({ kind: 'unsupported', reason: 'page_incomplete' });
    expect(mismatchCopy('page_unverifiable')).not.toContain('nothing else touched');
  });
  it('R2-1 labelswap: label changed after the change → mismatch with labelChanged (no Undo)', () => {
    const swapped = page([{ ...STORE[0]!, text: 'I agree to share my data with partners — $4.99' }, STORE[1]!, { id: 'due', text: 'Due today' }, { id: 'amt', text: '$0.00' }]);
    expect(verifyObserved(cand, 'untick', res(swapped), store())).toMatchObject({ kind: 'mismatch', why: 'page_changed_more', labelChanged: true, changed: true });
  });
  it('R3-1 descswap: the description attributed to the box changed → mismatch, labelChanged (no Undo), never Verified', () => {
    const before = store({}, [STORE[0]!, STORE[1]!, { id: 'due', text: 'Due today' }, { id: 'amt', text: '$4.99' }]);
    const after = page([STORE[0]!, { ...STORE[1]!, text: 'Ticking this box means you agree to share your data with partners.' }, { id: 'due', text: 'Due today' }, { id: 'amt', text: '$0.00' }]);
    expect(verifyObserved(cand, 'untick', res(after), before)).toMatchObject({ kind: 'mismatch', labelChanged: true, changed: true });
  });
  it('R3-2 ariaswap: the box is now labelled by OTHER pre-existing page text (no text was added/removed) → never Verified', () => {
    const consent: Sn = { id: 'consent', text: 'I agree to share my data with partners' };
    const before = store({}, [STORE[0]!, STORE[1]!, consent, { id: 'due', text: 'Due today' }, { id: 'amt', text: '$4.99' }]);
    const afterC = cap({ rev: REV2, requestId: 'req_aaaaaaaaaaaa',
      snippets: [STORE[0]!, STORE[1]!, consent, { id: 'due', text: 'Due today' }, { id: 'amt', text: '$0.00' }],
      controls: [{ state: 'unchecked', labelEvidenceId: 'ev_consent' }] });
    const v = verifyObserved(cand, 'untick', res(afterC), before);
    expect(v).toMatchObject({ kind: 'mismatch', why: 'page_changed_more', labelChanged: true });
    expect(v.kind === 'mismatch' ? v.unexpected.join(' ') : '').toContain('I agree to share my data with partners');
  });
  it('R4-1 rowcssconsent: generated text on the box\'s own row changed → mismatch with labelChanged (no Undo); outside-only changes keep Undo', () => {
    const own = verifyObserved(cand, 'untick', res(page(base), { outsideAttributesChanged: true, rowPresentationChanged: true }), store());
    expect(own).toMatchObject({ kind: 'mismatch', why: 'page_changed_more', labelChanged: true, changed: true });
    const outside = verifyObserved(cand, 'untick', res(page(base), { outsideAttributesChanged: true, rowPresentationChanged: false }), store());
    expect(outside).toMatchObject({ kind: 'mismatch', why: 'page_changed_more', labelChanged: false, changed: true });
  });
  it('R7-b sharedamt: an amount-only "$4.99" removed from ANOTHER line ("Data sharing fee") is unexpected; with its own name line it is fine', () => {
    const beforeShared = store({}, [...STORE, { id: 'feename', text: 'Data sharing fee' }, { id: 'feeamt', text: '$4.99' }]);
    const afterShared = page([STORE[0]!, STORE[1]!, { id: 'feename', text: 'Data sharing fee' }, { id: 'due', text: 'Due today' }, { id: 'amt', text: '$0.00' }]);
    expect(unexpectedTextChanges(cand, 'untick', beforeShared, afterShared)).toEqual(['$4.99']);
    expect(verifyObserved(cand, 'untick', res(afterShared), beforeShared)).toMatchObject({ kind: 'mismatch', why: 'page_changed_more' });
    const beforeOwn = store({}, [STORE[0]!, STORE[1]!, { id: 'n', text: 'Priority Support' }, { id: 'a', text: '$4.99' }, { id: 'due', text: 'Due today' }, { id: 'amt', text: '$4.99' }]);
    expect(unexpectedTextChanges(cand, 'untick', beforeOwn, page(base))).toEqual([]);
  });
  it('R6 harness: text changed in parts the capture skips → never Verified', () => {
    expect(verifyObserved(cand, 'untick', res(page(base), { hiddenAreasChanged: true }), store())).toMatchObject({ kind: 'mismatch', why: 'page_changed_more' });
  });
  it('R2-4: visual attribute changes outside the control row → page_changed_more; R2-8: side effects reported before "value unchanged"', () => {
    expect(verifyObserved(cand, 'untick', res(page(base), { outsideAttributesChanged: true }), store())).toMatchObject({ why: 'page_changed_more' });
    expect(verifyObserved(cand, 'untick', res(page(base, { state: 'checked' }), { observedState: 'checked', otherControlsChanged: true }), store())).toMatchObject({ why: 'other_controls_changed' });
  });
  it('R2-7: the offer is decided on the RAW tab URL as well (no %2F decoding), like content.js', () => {
    const decoded = store({}, STORE, `${DEMO}/store/x`); // what a sanitized, percent-decoded path may look like
    expect(planDisarm(decoded, [DEMO], `${DEMO}/x%2Fstore%2Fx`).kind).toBe('guidance');
    expect(planDisarm(decoded, [DEMO], null).kind).toBe('guidance');
    expect(planDisarm(decoded, [DEMO], `${DEMO}/store/x`).kind).toBe('candidate');
  });
});
