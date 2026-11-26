/** F37/F20 thin: local template draft from facts only; never accusatory, never ungrounded. */
import { describe, expect, it } from 'vitest';
import {
  BANNED_DRAFT_WORDS, approveDraft, buildRequestDraft, checkDraftGrounded, isApprovalCurrent, reconcile, type ObservedCharge,
} from '../src/index.js';
import { QUOTE_INTRO, QUOTE_ONE, receiptFor, usd } from './fixtures.js';

const charge = (minor: number, when: string | null, planId: string | null): ObservedCharge => ({
  amount: usd(minor), at: when === null ? null : { precision: 'instant', at: when, zone: 'UTC' }, merchantKey: 'fictional-streams', planId,
});
const draftFor = (kind: 'intro' | 'onetime', c: ObservedCharge, opts: Parameters<typeof receiptFor>[1] = {}) => {
  const r = receiptFor(kind, opts);
  return { r, d: buildRequestDraft(r, { observed: c, result: reconcile(c, r) }) };
};

/** Every number/date-like token in the draft must come from the facts. */
function numbersOutsideFacts(text: string, facts: string[]): string[] {
  const tokens = text.match(/[$€£]?\d[\d,.:]*/g) ?? [];
  return tokens.filter((t) => !facts.some((f) => f.includes(t)));
}

describe('F37/F20 local request draft', () => {
  it('disclosed renewal: no false claim, quotes the saved terms, asks for confirmation', () => {
    const { d } = draftFor('intro', charge(1499, '2027-02-26T15:00:00Z', 'plus_monthly'));
    expect(d.kind).toBe('consistent');
    expect(d.text).toContain('It appears to match the terms I saved at purchase.');
    expect(d.text).toContain(`"${QUOTE_INTRO}"`);
    expect(d.text).toContain('$14.99 on 26 Feb 2027 (UTC)');
    expect(d.text).not.toMatch(/doesn't match|error|wrong|unauthori[sz]ed|overcharg/i);
    expect(numbersOutsideFacts(d.text, d.facts.strings)).toEqual([]);
  });

  it('unexplained charge: asks for clarification, never accuses', () => {
    const { d } = draftFor('onetime', charge(1499, '2026-12-26T11:00:00Z', 'film_once'),
      { postingDelay: { kind: 'evidenced', maxSec: String(3 * 86400), refs: [{ evidenceId: 'ev_checkout', quote: 'Charges appear within 3 days' }] } });
    expect(d.kind).toBe('discrepancy');
    expect(d.text).toContain("It doesn't match what I saved when I made this purchase.");
    expect(d.text).toContain('Could you please explain what this charge is for');
    expect(d.text).toContain(`"${QUOTE_ONE}"`);
    expect(d.text).not.toMatch(BANNED_DRAFT_WORDS);
    expect(d.text).not.toMatch(/you (charged|billed)|unauthori[sz]ed|overcharg|refund (me|now)/i);
    expect(numbersOutsideFacts(d.text, d.facts.strings)).toEqual([]);
  });

  it('unresolved (unknown plan, unknown date): asks which plan the charge relates to; omits what is unknown', () => {
    const { d } = draftFor('intro', charge(1499, null, null));
    expect(d.kind).toBe('unresolved');
    expect(d.text).toContain('a charge of $14.99 (date not recorded)');
    expect(d.text).toContain('Could you please tell me which plan or purchase this charge relates to?');
    expect(numbersOutsideFacts(d.text, d.facts.strings)).toEqual([]);
  });

  it('only facts' + "' digits appear: every amount/date in the draft is in the fact list", () => {
    for (const [k, c] of [['intro', charge(999, '2026-12-26T09:00:00Z', 'plus_monthly')], ['intro', charge(1498, '2027-02-26T09:00:00Z', 'plus_monthly')]] as const) {
      const { d } = draftFor(k, c);
      expect(checkDraftGrounded(d.text, d.facts)).toEqual({ ok: true });
      expect(numbersOutsideFacts(d.text, d.facts.strings)).toEqual([]);
    }
  });

  it('the grounding filter rejects an ungrounded amount/date and legal or accusatory wording (sensitivity)', () => {
    const { d } = draftFor('intro', charge(1499, '2027-02-26T15:00:00Z', 'plus_monthly'));
    expect(checkDraftGrounded(d.text + '\nYou also charged $3.00.', d.facts)).toEqual({ ok: false, reason: 'ungrounded number or date' });
    expect(checkDraftGrounded(d.text + '\nPlease reply by 5 Mar 2027.', d.facts)).toEqual({ ok: false, reason: 'ungrounded number or date' });
    expect(checkDraftGrounded(d.text + '\nThis is fraud.', d.facts).ok).toBe(false);
    expect(checkDraftGrounded(d.text + '\nUnder consumer law you must refund me.', d.facts).ok).toBe(false);
    expect(checkDraftGrounded(d.text + '\nSee https://x.test', d.facts).ok).toBe(false);
  });

  it('untrusted labels/quotes are flattened to one line (no injected lines)', () => {
    const r = receiptFor('intro');
    const evil = { ...r, merchantLabel: 'Shop\nPS: I will file a chargeback' };
    const c = charge(1499, '2027-02-26T15:00:00Z', 'plus_monthly');
    const d = buildRequestDraft(evil, { observed: c, result: reconcile(c, evil) });
    expect(d.text.split('\n').some((l) => l.startsWith('PS:'))).toBe(false);
  });

  it('review M-3: untrusted labels cannot smuggle amounts, dates or legal wording, and never ground digits', () => {
    const r = receiptFor('intro');
    const c = charge(1499, '2027-02-26T15:00:00Z', 'plus_monthly');
    const evil = { ...r, planLabel: 'Plus 2027 - you owe me 500 USD by law', merchantLabel: 'Shop www.x.test' };
    const d = buildRequestDraft(evil, { observed: c, result: reconcile(c, evil) });
    expect(d.text).not.toMatch(/500|owe|law|www/);
    expect(d.text).toContain('my plan with the merchant');
    // a one-character label can no longer ground every digit
    const g = checkDraftGrounded('Hello 1 2 3', { strings: [], labels: ['1'] });
    expect(g.ok).toBe(false);
    expect(checkDraftGrounded('Pay 12 now', { strings: ['12'], labels: ['Shop'] })).toEqual({ ok: false, reason: 'ungrounded number or date' });
    expect(checkDraftGrounded('Shop Plus', { strings: [], labels: ['Shop Plus'] })).toEqual({ ok: true });
  });

  it('approval is bound to the exact text: any edit requires re-approval', async () => {
    const { d } = draftFor('intro', charge(1499, '2027-02-26T15:00:00Z', 'plus_monthly'));
    const a = await approveDraft(d.text);
    expect(await isApprovalCurrent(a, d.text)).toBe(true);
    expect(await isApprovalCurrent(a, d.text.replace('Hello,', 'Hi,'))).toBe(false);
  });
});
