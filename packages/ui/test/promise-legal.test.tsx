// @vitest-environment jsdom
/**
 * F03 (critic-added clause): a promise result tests the expectation under the page's supported
 * conditions — it is never presented as legal truth or as a merchant guarantee. Real engine
 * testPromise outputs on synthetic fixtures; hold, fail and unknown are each rendered.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, within } from '@testing-library/react';
import { testPromise } from '@sd/engine';
import type { Evidence, Offer } from '@sd/domain';
import { PROMISE_COPY, PromiseTests } from '../src/index.js';
import { B_NOW, caseBIntent, caseBOffer, obs, registryFor, unk } from './cases.js';

afterEach(cleanup);

const TEXT = 'Plans renew yearly. You can cancel anytime.';
const promise = { kind: 'cancel_anytime' as const, ref: { evidenceId: 'ev_terms', quote: 'You can cancel anytime.', start: 20, end: 43 } };
function registry(offer: Offer): Map<string, Evidence> {
  const m = registryFor(offer);
  const base = [...m.values()][0] as Evidence;
  m.set('ev_terms', { ...base, id: 'ev_terms', normalizedText: TEXT });
  return m;
}
const VARIANTS: [string, Offer][] = [
  ['hold', caseBOffer({ effectiveOn: obs('request') })],
  ['fail', caseBOffer({ effectiveOn: obs('completion') })],
  ['unknown', caseBOffer({ effectiveOn: obs('completion'), processing: unk() })],
];
/** Legal-verdict vocabulary: outside the fixed disclaimer, no result may speak in these terms. */
const LEGAL_VERDICT = /\b(legal(ly)?|lawful|unlawful|illegal|entitled|entitlement|enforceable|binding|breach(es|ed)?|liable|liability|obliged|obligated|must honou?r|your right to|guarantee[ds]?|warrant(y|ies)|promises you|assures?)\b/i;

describe('F03 promise results are never legal truth or a merchant guarantee', () => {
  it.each(VARIANTS)('%s: the scope note sits beside the results and the footer disclaims legal advice', (status, offer) => {
    const t = testPromise({ offer, intent: caseBIntent(), now: B_NOW, promise });
    expect(t.cases.map((c) => c.status)).toContain(status);
    const { container } = render(<PromiseTests tests={[t]} offer={offer} registry={registry(offer)} />);
    const block = container.querySelector('.sd-promise') as HTMLElement;
    // The note is inside the same result block, right after the tested cases (read together with them).
    const list = within(block).getByRole('list', { name: PROMISE_COPY.casesLabel });
    expect(list.nextElementSibling?.textContent).toBe('Each result describes the page’s terms as modeled for that cancellation time. It is not a ruling on your rights and not a commitment by the merchant.');
    expect(list.nextElementSibling?.getAttribute('role')).toBe('note');
    expect(container.textContent).toContain('It is not legal advice and not a statement by the merchant.');
    // Everything else — titles, sentences, details, status words — uses no legal-verdict vocabulary.
    const clone = container.cloneNode(true) as HTMLElement;
    for (const el of clone.querySelectorAll('.sd-promise__scope, .sd-quote')) el.remove();
    const rest = (clone.textContent ?? '').replace(PROMISE_COPY.footer, '');
    expect(rest).not.toMatch(LEGAL_VERDICT);
  });

  it('control: the legal-verdict pattern catches the words it guards against', () => {
    for (const s of ['the merchant is legally bound', 'you are entitled to a refund', 'this is a breach', 'cancellation guaranteed', 'they must honour it']) expect(s).toMatch(LEGAL_VERDICT);
  });
});
