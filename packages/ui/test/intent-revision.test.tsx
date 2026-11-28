// @vitest-environment jsdom
/**
 * F11: each confirmed change of requirements is a NEW intent revision (r1 → r2 → …) even though
 * "Change requirements" remounts the form, so every engine decision names the requirements it used;
 * a pre-fill (per-purchase override of saved requirements) never confirms by itself.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { money, type Instant, type Intent } from '@sd/domain';
import { evaluate } from '@sd/engine';
import { DecisionFlow, INTENT_REGIONS, draftFromIntent, intentChanges, revisionNumber, type IntentDraft } from '../src/index.js';
import { B_NOW, caseBOffer, caseBPlan, obs } from '../../engine/test/fixtures.js';

afterEach(cleanup);
const clock = (): Instant => '2026-11-26T00:00:00Z';
const setField = (label: string, value: string): void => { fireEvent.change(screen.getByLabelText(label), { target: { value } }); };
const confirm = (): void => {
  fireEvent.click(screen.getByRole('button', { name: 'Review requirements' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm requirements' }));
};

function Host({ onIntent, prefill }: { onIntent: (i: Intent) => void; prefill?: { key: string; draft: Partial<IntentDraft>; intentId: string; note: string; base?: { revision: number; intent: Intent } } | null }): ReactNode {
  const [intent, setIntent] = useState<Intent | null>(null);
  return (
    <DecisionFlow capture={{ kind: 'none' }} intent={intent} local={{ kind: 'rules' }} pack={null} privacyEvents={[]} clock={clock}
      intentPrefill={prefill ?? null} onIntentConfirmed={(i) => { setIntent(i); onIntent(i); }} />
  );
}

describe('F11 intent revisions', () => {
  it('A → Change requirements → B gives r1 → r2 (→ r3), and the engine decision names each revision', () => {
    const seen: Intent[] = [];
    render(<Host onIntent={(i) => seen.push(i)} />);
    setField('Most you want to pay in total (US dollars, optional)', '0.00');
    setField('Check charges up to (UTC)', '2027-12-01T00:00');
    confirm();
    fireEvent.click(screen.getByRole('button', { name: 'Change requirements' }));
    setField('Check charges up to (UTC)', '2027-12-01T00:00');
    fireEvent.click(screen.getByLabelText('Renewing is fine'));
    confirm();
    fireEvent.click(screen.getByRole('button', { name: 'Change requirements' }));
    setField('Check charges up to (UTC)', '2027-12-01T00:00');
    confirm();
    expect(seen.map((i) => i.revision)).toEqual(['r1', 'r2', 'r3']);
    const offer = caseBOffer({ effectiveOn: obs('completion') });
    const decisions = seen.slice(0, 2).map((intent) => evaluate({ offer, intent, now: B_NOW, plans: [caseBPlan()] }));
    expect(decisions.map((d) => d.intentRevision)).toEqual(['r1', 'r2']);
    expect(decisions[0]!.state).not.toBe(decisions[1]!.state); // the two profiles really differ
  });

  it('revisionNumber parses only rN', () => {
    expect([revisionNumber('r1'), revisionNumber('r42'), revisionNumber(undefined), revisionNumber('r0'), revisionNumber('x3'), revisionNumber('r1a')]).toEqual([1, 42, 0, 0, 0, 0]);
  });
});

describe('F11 per-purchase override (pre-fill)', () => {
  const base: Intent = {
    id: 'intent_manual', revision: 'r1', currency: 'USD', horizonEnd: '2027-12-01T00:00:00Z', recurrencePolicy: 'recurring_ok',
    maxTotal: money('USD', 432109n), accessUntil: '2027-01-02T03:04:05Z', quantity: { op: 'le', n: 3 }, explicitlyConfirmed: true, confirmedAt: '2026-11-20T00:00:00Z',
  };
  it('draftFromIntent maps every field exactly (BigInt cents, UTC, seconds kept)', () => {
    expect(draftFromIntent(base)).toEqual({ budget: '4321.09', horizonEnd: '2027-12-01T00:00', accessUntil: '2027-01-02T03:04:05', recurrencePolicy: 'recurring_ok', quantityOp: 'le', quantityN: '3', region: '' });
    expect(draftFromIntent({ ...base, region: 'GB' }).region).toBe('GB');
    expect(draftFromIntent({ ...base, maxTotal: money('USD', 5n) }).budget).toBe('0.05');
    const plain: Intent = { ...base }; delete plain.maxTotal; delete plain.accessUntil; delete plain.quantity;
    expect(draftFromIntent(plain)).toMatchObject({ budget: '', accessUntil: '', quantityOp: 'none' });
  });

  it('integrator (merge with F21): a change of region alone is listed', () => {
    expect(intentChanges({ ...base, region: 'US' }, { ...base })).toEqual([`Your region: ${INTENT_REGIONS.US} → not stated`]);
    expect(intentChanges({ ...base, region: 'US' }, { ...base, region: 'US' })).toEqual([]);
  });

  it('a pre-fill only fills the form: nothing is confirmed until the user reviews and confirms; the result is a new intent for this check', () => {
    const onIntent = vi.fn<(i: Intent) => void>();
    render(<Host onIntent={onIntent} prefill={{ key: 'p1', draft: draftFromIntent(base), intentId: 'intent_saved_p1', note: 'Filled in from your saved requirements (revision 1).' }} />);
    expect(screen.getByText('Filled in from your saved requirements (revision 1).')).toBeTruthy();
    expect((screen.getByLabelText('Most you want to pay in total (US dollars, optional)') as HTMLInputElement).value).toBe('4321.09');
    expect(onIntent).not.toHaveBeenCalled();
    // Override for this purchase only: change the budget, then confirm.
    setField('Most you want to pay in total (US dollars, optional)', '10.00');
    confirm();
    expect(onIntent).toHaveBeenCalledTimes(1);
    expect(onIntent.mock.calls[0]![0]).toMatchObject({ id: 'intent_saved_p1', revision: 'r1', maxTotal: { currency: 'USD', minor: '1000' }, quantity: { op: 'le', n: 3 }, recurrencePolicy: 'recurring_ok' });
    expect(base.maxTotal).toEqual(money('USD', 432109n)); // the base is not mutated
  });

  it('intentChanges lists exactly the fields that differ (exact money and instants); [] when nothing differs', () => {
    expect(intentChanges(base, base)).toEqual([]);
    expect(intentChanges(base, { ...base, maxTotal: money('USD', 432109n) })).toEqual([]); // equal value, other object
    const { maxTotal: _m, ...noBudget } = base;
    void _m;
    expect(intentChanges(base, { ...noBudget, recurrencePolicy: 'no_renewal_charge', quantity: { op: 'eq', n: 3 }, accessUntil: undefined as never })).toEqual([
      'Budget: $4,321.09 → no limit',
      'Access until: 2 Jan 2027, 03:04:05 UTC → not set',
      'Renewals: Renewing is fine → No renewal charge',
      'Quantity: at most 3 → exactly 3',
    ]);
    expect(intentChanges(base, { ...base, maxTotal: money('USD', 432110n), horizonEnd: '2027-12-01T00:00:01Z' })).toEqual([
      'Budget: $4,321.09 → $4,321.10',
      'Check charges up to: 1 Dec 2027, 00:00 UTC → 1 Dec 2027, 00:00:01 UTC',
    ]);
  });

  it('at review the form lists what changed versus the saved revision, or says nothing changed', () => {
    const onIntent = vi.fn<(i: Intent) => void>();
    const { unmount } = render(<Host onIntent={onIntent} prefill={{ key: 'p1', draft: draftFromIntent(base), intentId: 'intent_saved_p1', note: 'n', base: { revision: 1, intent: base } }} />);
    setField('Check charges up to (UTC)', '2027-12-01T00:00');
    fireEvent.click(screen.getByRole('button', { name: 'Review requirements' }));
    expect(screen.getByTestId('intent-changes').textContent).toBe('No changes from your saved requirements (revision 1).');
    fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
    setField('Most you want to pay in total (US dollars, optional)', '');
    fireEvent.click(screen.getByRole('button', { name: 'Review requirements' }));
    expect([...screen.getByTestId('intent-changes').querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Budget: $4,321.09 → no limit']);
    unmount();
  });
});
