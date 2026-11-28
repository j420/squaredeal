/** F03 WP3: reviewed "cancel anytime" variants, and fail-closed unknown qualifiers next to the promise. Synthetic. */
import { describe, expect, it } from 'vitest';
import { compileOffer, extractPromises, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { CTX, capture, type S } from './fixtures.js';

const BASE: S[] = [
  { id: 'head', role: 'heading', text: 'Monthly membership' },
  { id: 'price', role: 'price', text: '$9.99/month, billed monthly.' },
  { id: 'tz', role: 'notice', text: 'All times are UTC.' },
];
async function quotes(text: string) {
  const c = capture([...BASE, { id: 'terms', role: 'terms', text }]);
  const compiled = await compileOffer(mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, null), c, CTX);
  return extractPromises(c, compiled.evidence);
}

describe('F03 reviewed variants', () => {
  it.each([
    ['Cancel any time.', 'Cancel any time'],
    ['Cancel at anytime.', 'Cancel at anytime'],
    ['Cancel whenever you like.', 'Cancel whenever you like'],
    ['You can cancel whenever you want.', 'You can cancel whenever you want'],
    ['No commitment, cancel whenever.', 'cancel whenever'],
    ['No commitment. Cancel whenever you like.', 'Cancel whenever you like'],
    ['You can cancel at any time in Settings.', 'You can cancel at any time'],
    ['Cancel anytime from your account page.', 'Cancel anytime'],
    ['Cancel anytime, no contract required.', 'Cancel anytime'],
    ['Cancel anytime without a commitment.', 'Cancel anytime'],
    ['Cancel anytime in 2 clicks.', 'Cancel anytime'],
  ])('"%s" → one promise (phrase "%s"), exact quote', async (text, phrase) => {
    const r = await quotes(text);
    expect(r.promises.map((p) => p.phrase)).toEqual([phrase]);
    const p = r.promises[0];
    expect(p && text.slice(0).includes(p.ref.quote)).toBe(true);
  });
});

describe('F03 honest negatives and fail-closed qualifiers', () => {
  it.each([
    ['Platinum holders can cancel anytime.', 'unknown_qualifier'],
    ['Cancel anytime in Quebec.', 'unknown_qualifier'],
    ['Cancel whenever you like, Ontario residents excepted.', 'hedged'],
    ['Cancel whenever, Ontario.', 'unknown_qualifier'],
    ['Gold tier holders may cancel whenever they want.', 'unknown_qualifier'],
    ['You cannot cancel whenever you want.', 'negated'],
    ['No refunds if you cancel whenever.', 'negated'],
    ['Cancel whenever you like?', 'question'],
    ['"Cancel any time," says Jamie.', 'quoted'],
    // Round 5: "contract / commitment / required / needed / no" are neutral only in "no X (required|needed)" / "without (a) X".
    ['Cancel anytime, contract required.', 'unknown_qualifier'],
    ['Cancel anytime, commitment required.', 'unknown_qualifier'],
    ['Cancel anytime with a contract.', 'unknown_qualifier'],
    ['You can cancel at any time by the 15.', 'unknown_qualifier'],
  ])('"%s" → no promise (%s)', async (text, reason) => {
    const r = await quotes(text);
    expect(r.promises).toEqual([]);
    expect(r.skipped.map((x) => x.reason)).toContain(reason);
  });

  it.each([
    'Whenever you cancel, we confirm by email.',
    'Cancellation is possible whenever the store is open.',
    'Cancelled whenever orders ship late.',
  ])('cancellation words without a listed phrase are never a promise (and nothing is flagged): "%s"', async (text) => {
    const r = await quotes(text);
    expect(r.promises).toEqual([]);
    expect(r.skipped).toEqual([]);
  });
});

describe('F03 numbers next to the promise', () => {
  it('a bare number is not a qualifier ("Cancel anytime from page 2 of your account."), but a period is ("… within 30 days")', async () => {
    expect((await quotes('Cancel anytime from page 2 of your account.')).promises).toHaveLength(1);
    expect((await quotes('Cancel anytime in 30 days.')).promises).toEqual([]);
  });
});
