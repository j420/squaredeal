/** F37/F20 thin: local template draft from facts only; never accusatory, never ungrounded. */
import { describe, expect, it } from 'vitest';
import {
  BANNED_DRAFT_WORDS, LOCAL_DRAFT_LINES, approveDraft, labelUsable, buildRequestDraft, checkDraftGrounded, checkDraftLexical, isApprovalCurrent, reconcile,
  type ObservedCharge,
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
    expect(d.text).toContain('I am writing about the plan I bought from this merchant on 26 Nov 2026 (UTC).');
    // a one-character label can no longer ground every digit
    const g = checkDraftGrounded('Hello 1 2 3', { strings: [], labels: ['1'] });
    expect(g.ok).toBe(false);
    expect(checkDraftGrounded('Pay 12 now', { strings: ['12'], labels: ['Shop'] })).toEqual({ ok: false, reason: 'ungrounded number or date' });
    // The lexical layer alone accepts a bare label; the line allowlist does not (not a template line).
    expect(checkDraftLexical('Shop Plus', { strings: [], labels: ['Shop Plus'] })).toEqual({ ok: true });
    expect(checkDraftGrounded('Shop Plus', { strings: [], labels: ['Shop Plus'] }).ok).toBe(false);
  });

  it('approval is bound to the exact text: any edit requires re-approval', async () => {
    const { d } = draftFor('intro', charge(1499, '2027-02-26T15:00:00Z', 'plus_monthly'));
    const a = await approveDraft(d.text);
    expect(await isApprovalCurrent(a, d.text)).toBe(true);
    expect(await isApprovalCurrent(a, d.text.replace('Hello,', 'Hi,'))).toBe(false);
  });
});

describe('F20 sentence/line grounding (ADR-0009)', () => {
  const consistent = () => draftFor('intro', charge(1499, '2027-02-26T15:00:00Z', 'plus_monthly')).d;
  const reasonOf = (text: string, facts: Parameters<typeof checkDraftGrounded>[1]) => {
    const g = checkDraftGrounded(text, facts);
    return g.ok ? 'ok' : g.reason;
  };

  it('every draft buildRequestDraft makes (all kinds, all charge phrasings) passes', () => {
    const cases: ObservedCharge[] = [
      charge(1499, '2027-02-26T15:00:00Z', 'plus_monthly'), charge(1498, '2027-02-26T15:00:00Z', 'plus_monthly'),
      charge(1499, null, 'plus_monthly'), { ...charge(1499, '2027-02-26T15:00:00Z', null), amount: null }, { ...charge(1, null, null), amount: null },
    ];
    for (const c of cases) for (const k of ['intro', 'onetime'] as const) {
      const { d } = draftFor(k, c);
      expect(checkDraftGrounded(d.text, d.facts)).toEqual({ ok: true });
    }
  });

  it('negatives: an accusation without any digit or banned word passes the lexical layer but is rejected', () => {
    const d = consistent();
    const accusations = [
      'You never disclosed the renewal.',
      'You did not tell me about this renewal.',
      'The renewal was hidden from me.',
      'I was charged without my consent.',
      'This charge was not authorised by me.',
      'You took money you were not entitled to.',
      'I want my money back right away.',
    ];
    for (const a of accusations) {
      expect(checkDraftLexical(`${d.text}\n${a}`, d.facts), a).toEqual({ ok: true });
      expect(reasonOf(`${d.text}\n${a}`, d.facts), a).toMatch(/^line \d+ is not a template line/);
    }
  });

  it('negatives: an extra sentence appended inside a template line, a paraphrase and a reordering are rejected', () => {
    const d = consistent();
    const line = 'It appears to match the terms I saved at purchase.';
    expect(reasonOf(d.text.replace(line, `${line} You never disclosed the renewal.`), d.facts)).toMatch(/not a template line/);
    expect(reasonOf(d.text.replace(line, 'It seems to match the terms I saved at purchase.'), d.facts)).toMatch(/not a template line/);
    // Review WP5 finding 2: lines are bound to the computed outcome — a consistent draft cannot become a "doesn't match" one.
    expect(reasonOf(d.text.replace(line, "It doesn't match what I saved when I made this purchase."), d.facts)).toMatch(/not a template line/);
    expect(reasonOf(d.text.replace('Hello,', 'Hello, you never disclosed the renewal,'), d.facts)).toMatch(/not a template line/);
  });

  it('negatives: an edited amount or date in a template slot is rejected (slots take whole facts only)', () => {
    const d = consistent();
    expect(reasonOf(d.text.replace('$14.99 on', '$14.98 on'), d.facts)).not.toBe('ok');
    expect(reasonOf(d.text.replace('$14.99 on', '$14.99 extra on'), d.facts)).toMatch(/not a template line/);
    // a label cannot fill a fact slot and a fact cannot fill a label slot
    const swapped = d.text.replace('$14.99 on', 'Plus monthly on');
    expect(reasonOf(swapped, d.facts)).toMatch(/not a template line/);
  });

  it('quoted lines must be exactly a saved fact; an unquoted or altered quote is rejected', () => {
    const d = consistent();
    expect(d.text).toContain(`"${QUOTE_INTRO}"`);
    expect(reasonOf(d.text.replace(`"${QUOTE_INTRO}"`, QUOTE_INTRO), d.facts)).toMatch(/not a template line/);
    expect(reasonOf(d.text.replace(`"${QUOTE_INTRO}"`, `"${QUOTE_INTRO} (hidden in small print)"`), d.facts)).toMatch(/not a template line/);
    // removing whole lines keeps only template text: accepted
    expect(reasonOf(d.text.split('\n').filter((l) => !l.startsWith('"')).join('\n'), d.facts)).toBe('ok');
  });

  it('currency and abbreviation punctuation cannot be used to split a sentence into a fact-only one', () => {
    const d = consistent();
    expect(reasonOf(`${d.text}\n"$14.99" e.g. undisclosed.`, d.facts)).toMatch(/not a template line/);
    // A quoted line takes only a saved quote, never another fact role (an amount presented as "the terms").
    expect(reasonOf(`${d.text}\n"$14.99"`, d.facts)).toMatch(/not a template line/);
    expect(reasonOf(`${d.text}\n"${QUOTE_INTRO}"`, d.facts)).toBe('ok');
  });

  it('fails closed on structure: CR, multi-line facts, empty facts, oversize drafts', () => {
    const d = consistent();
    expect(reasonOf(d.text.replace(/\n/g, '\r\n'), d.facts)).toBe('carriage return in draft');
    expect(reasonOf(d.text, { ...d.facts, strings: [...d.facts.strings, 'a\nb'] })).toBe('fact is empty or spans lines');
    expect(reasonOf(d.text, { ...d.facts, strings: [...d.facts.strings, ''] })).toBe('fact is empty or spans lines');
    expect(reasonOf('Thank you.\n'.repeat(70), d.facts)).toBe('too many lines');
  });

  it('display names: a host-like merchant label becomes "this merchant"; a display name and the plan label are kept', () => {
    const r = receiptFor('intro');
    const c = charge(1499, '2027-02-26T15:00:00Z', 'plus_monthly');
    const host = buildRequestDraft({ ...r, merchantLabel: 'shop.sd-fixture.test' }, { observed: c, result: reconcile(c, r) });
    expect(host.text).toContain('I am writing about the plan "Plus monthly" that I bought from this merchant on 26 Nov 2026 (UTC).');
    expect(host.text).not.toContain('sd-fixture');
    const named = buildRequestDraft(r, { observed: c, result: reconcile(c, r) });
    expect(named.text).toContain('that I bought from Fictional Streams on');
    expect(named.text).toContain('relates to the plan "Plus monthly", and tell me');
    expect(checkDraftGrounded(host.text, host.facts)).toEqual({ ok: true });
  });

  it('review WP5 blocking: a label carrying sentences never fills a label slot; the draft falls back to neutral wording', () => {
    const r = receiptFor('intro');
    const c = charge(1499, '2027-02-26T15:00:00Z', 'plus_monthly');
    const evil = [
      'Plus. You never disclosed the renewal',
      'You never disclosed the renewal',
      'Plus monthly" that I never agreed to. "x',
      'I was charged without consent',
      'Plus monthly plan with hidden renewal terms',
      'Plus; you owe me',
      'renewal was hidden',
    ];
    for (const label of evil) {
      expect(labelUsable(label), label).toBe(false);
      const asPlan = buildRequestDraft({ ...r, planLabel: label }, { observed: c, result: reconcile(c, r) });
      expect(asPlan.text, label).toContain('I am writing about the plan I bought from Fictional Streams on 26 Nov 2026 (UTC).');
      expect(asPlan.text, label).toContain('relates to this plan, and tell me');
      expect(asPlan.text).not.toMatch(/never|disclosed|consent|owe|hidden|agreed/i);
      const asMerchant = buildRequestDraft({ ...r, merchantLabel: label }, { observed: c, result: reconcile(c, r) });
      expect(asMerchant.text, label).toContain('that I bought from this merchant on');
      expect(asMerchant.text).not.toMatch(/never|disclosed|consent|owe|hidden|agreed/i);
      // and the checker itself refuses such a label even if a caller supplies it
      expect(checkDraftGrounded(asPlan.text, { ...asPlan.facts, labels: [asPlan.facts.labels[0] ?? '', label] }).ok, label).toBe(false);
    }
    // raw labels with invisible characters or edge spaces are not usable as given (the draft uses the sanitized label)
    for (const raw of ['Plus\u200b monthly', ' Plus monthly', 'Plus monthly ', 'Plus\nmonthly']) expect(labelUsable(raw), JSON.stringify(raw)).toBe(false);
    // short display names still work
    for (const ok of ['Fictional Fitness Plus', 'Plus monthly', 'Annual membership', "Joe's Gym", 'Stream & Co', 'Au-Pair Club']) expect(labelUsable(ok), ok).toBe(true);
  });

  it('review WP5 non-blocking: outcome swap and fact-role swap are rejected for every outcome', () => {
    const consistent = draftFor('intro', charge(1499, '2027-02-26T15:00:00Z', 'plus_monthly')).d;
    const discrepancy = draftFor('intro', charge(1498, '2027-02-26T15:00:00Z', 'plus_monthly')).d;
    const unresolved = draftFor('intro', charge(1499, null, null)).d;
    expect([consistent.kind, discrepancy.kind, unresolved.kind]).toEqual(['consistent', 'discrepancy', 'unresolved']);
    const OUT = {
      consistent: 'It appears to match the terms I saved at purchase.',
      discrepancy: "It doesn't match what I saved when I made this purchase.",
    };
    // outcome swaps
    expect(reasonOf(consistent.text.replace(OUT.consistent, OUT.discrepancy), consistent.facts)).toMatch(/not a template line/);
    expect(reasonOf(discrepancy.text.replace(OUT.discrepancy, OUT.consistent), discrepancy.facts)).toMatch(/not a template line/);
    expect(reasonOf(discrepancy.text.replace('Could you please explain what this charge is for and which plan it relates to?',
      'Could you please confirm that this charge relates to this plan, and tell me when the next charge is scheduled?'), discrepancy.facts)).toMatch(/not a template line/);
    expect(reasonOf(unresolved.text.replace(', and I could not match it to the purchase I saved.', '. It appears to match the terms I saved at purchase.'), unresolved.facts)).toMatch(/not a template line/);
    // date swap: the purchase date in the charge-date slot, and the charge date as the purchase date
    expect(reasonOf(consistent.text.replace('$14.99 on 26 Feb 2027 (UTC)', '$14.99 on 26 Nov 2026 (UTC)'), consistent.facts)).toMatch(/not a template line/);
    expect(reasonOf(consistent.text.replace('that I bought from Fictional Streams on 26 Nov 2026 (UTC)', 'that I bought from Fictional Streams on 26 Feb 2027 (UTC)'), consistent.facts)).toMatch(/not a template line/);
    // amount ↔ quote and merchant ↔ plan swaps
    expect(reasonOf(consistent.text.replace('the plan "Plus monthly" that I bought from Fictional Streams', 'the plan "Fictional Streams" that I bought from Plus monthly'), consistent.facts)).toMatch(/not a template line/);
    // a typed fact that is not among the grounding strings is refused outright
    expect(reasonOf(consistent.text, { ...consistent.facts, typed: [...(consistent.facts.typed ?? []), { role: 'charge_date', text: '1 Jan 2027 (UTC)' }] })).toBe('typed fact not among the grounding facts');
  });

  it('the template allowlist contains no banned wording and no digits', () => {
    for (const t of LOCAL_DRAFT_LINES) for (const p of t) if (typeof p === 'string') { expect(p).not.toMatch(BANNED_DRAFT_WORDS); expect(p).not.toMatch(/\d/); }
  });
});
