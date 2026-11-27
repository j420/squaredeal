/**
 * F20 property (ADR-0009): a draft containing any line that is neither a template line nor a quoted
 * verbatim fact is rejected by checkDraftGrounded — whether the line is inserted, appended to or
 * spliced into an existing template line. The oracle is independent of the matcher: every injected
 * line carries a marker token ("zq…") that occurs in no template text, fact or label (asserted).
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { LOCAL_DRAFT_LINES, buildRequestDraft, checkDraftGrounded, reconcile, type ObservedCharge } from '../src/index.js';
import { receiptFor, usd } from './fixtures.js';

const WORDS = ['You', 'never', 'disclosed', 'the', 'renewal', 'hidden', 'without', 'consent', 'I', 'did', 'not', 'agree', 'e.g.', '$9.99', 'Inc.', 'Mr.', '"', ',', '.', '?', 'charge', 'terms', 'plan'];
const marker = fc.stringMatching(/^zq[a-z]{3,8}$/);
const sentence = fc.tuple(fc.array(fc.constantFrom(...WORDS), { maxLength: 8 }), marker, fc.array(fc.constantFrom(...WORDS), { maxLength: 8 }))
  .map(([a, m, b]) => [...a, m, ...b].join(' '));

const chargeArb: fc.Arbitrary<ObservedCharge> = fc.record({
  minor: fc.constantFrom(999, 1499, 1498, 2000),
  day: fc.option(fc.integer({ min: 0, max: 120 }), { nil: null }),
  plan: fc.constantFrom('plus_monthly', 'film_once', null),
  amountKnown: fc.boolean(),
}).map(({ minor, day, plan, amountKnown }) => ({
  amount: amountKnown ? usd(minor) : null,
  at: day === null ? null : { precision: 'instant', at: new Date(Date.UTC(2026, 10, 26, 15) + day * 86_400_000).toISOString().replace(/\.\d{3}Z$/, 'Z'), zone: 'UTC' },
  merchantKey: 'fictional-streams', planId: plan,
}));

describe('F20 property: lines outside the template allowlist are always rejected', () => {
  const receipts = { intro: receiptFor('intro'), onetime: receiptFor('onetime') };
  const templateText = LOCAL_DRAFT_LINES.flatMap((t) => t.filter((p): p is string => typeof p === 'string')).join('\n');

  it('drafts as built are grounded; any injected marker line or spliced sentence is rejected', () => {
    fc.assert(fc.property(fc.constantFrom('intro', 'onetime' as const), chargeArb, sentence, fc.nat(), fc.nat(), fc.constantFrom('insert', 'append', 'splice'),
      (k, c, s, pos, at, how) => {
        const r = receipts[k];
        const d = buildRequestDraft(r, { observed: c, result: reconcile(c, r) });
        expect(checkDraftGrounded(d.text, d.facts)).toEqual({ ok: true });
        // Oracle precondition: the marker occurs nowhere a line may legitimately draw text from.
        expect(/zq/.test(templateText + d.facts.strings.join('\n') + d.facts.labels.join('\n'))).toBe(false);
        const lines = d.text.split('\n');
        const i = pos % lines.length;
        const target = lines[i] as string;
        if (how === 'insert') lines.splice(i, 0, s);
        else if (how === 'append') lines[i] = `${target}${target === '' ? '' : ' '}${s}`;
        else { const j = target.length === 0 ? 0 : at % (target.length + 1); lines[i] = target.slice(0, j) + s + target.slice(j); }
        expect(checkDraftGrounded(lines.join('\n'), d.facts).ok).toBe(false);
      }), { numRuns: 400 });
  });
});
