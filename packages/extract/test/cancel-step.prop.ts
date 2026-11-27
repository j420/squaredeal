/**
 * F36 property tests (fixed seeds, synthetic wording). A sentence grammar mixes allowlisted
 * confirmation parts with the review's pre-cancel / future / retracted / other-plan parts, and
 * places the cue among neighbouring blocks. Independent oracle: effective_confirmation iff EVERY
 * part is from the safe set and every neighbour is clean. Soundness (never effective when the
 * oracle says no) and completeness on the safe set are both checked.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { classifyCancelStep } from '../src/index.js';
import { cap } from './cancel-step-fixtures.js';

const SEED = 20261205;
type Part = { t: string; ok: boolean };
const part = (ok: boolean, ...ts: string[]): Part[] => ts.map((t) => ({ t, ok }));
const pick = (xs: Part[]) => fc.constantFrom(...xs);

const PREFIX = [...part(true, '', 'Done. ', 'Success: '), ...part(false, 'Not yet: ', 'Once processed, ', 'If you confirm, ', 'We hope ', 'It is not true that ', 'Soon ', 'Until tomorrow ', 'Nobody said ', 'It is false that ', 'When you submit, ', 'In a future update ', 'Before you go, ')];
const SUBJECT = [...part(true, 'Your plan', 'Your subscription', 'Your membership'), ...part(false, 'The membership', 'This plan', 'Your account', 'Your other plan', 'Your Family plan')];
const VERB = [...part(true, 'has been', 'was', 'is now', 'has now been'), ...part(false, 'is', 'will be', 'is being', 'would be', 'may be', 'is not')];
const WORD = [...part(true, 'cancelled', 'canceled'), ...part(false, 'paused', 'renewed')];
const TAIL = [
  ...part(true, '.', '', ' today.', ' now.', ' immediately.', ' on 1 Dec 2026.', ' on 2026-12-04.', ' on Thu 3 Dec 2026, 09:30 UTC.'),
  ...part(false, '?', ' — not yet.', ' at the end of this period.', ' tomorrow.', ' later.', ' when processed.', ' in error and restored.', ' and reactivated.', ' effective next month.', ' for your other account.', ' for your daughter.', ' pending review.', ' on 31 Dec 2026.', ' on 5 Dec 2026, 00:01 UTC.', ' on 30 Feb 2026.'),
];
const NEIGHBOUR = [
  ...part(true, 'Thanks for being with us.', 'Fictional Stream Box', 'Account (demo)', 'Plan Stream Box Monthly', 'Cancellation complete'),
  ...part(false, 'Your plan is still active.', 'only once your request is processed.', 'It will be restored.', 'You keep access until 31 Dec.', 'Your plan renews on 1 Jan.', 'Not yet.', 'Your cancellation was rejected.', 'If you confirm below.', '“I cancelled and came back” — Sam', 'Will it be cancelled?'),
];

const sentenceArb = fc.record({ p: pick(PREFIX), s: pick(SUBJECT), v: pick(VERB), w: pick(WORD), t: pick(TAIL) })
  .map(({ p, s, v, w, t }) => ({ text: `${p.t}${p.t && !/[.:] $/.test(p.t) ? s.t.toLowerCase() : s.t} ${v.t} ${w.t}${t.t}`, ok: p.ok && s.ok && v.ok && w.ok && t.ok }));
const screenArb = fc.record({ cue: sentenceArb, before: fc.array(pick(NEIGHBOUR), { maxLength: 2 }), after: fc.array(pick(NEIGHBOUR), { maxLength: 2 }) })
  .map(({ cue, before, after }) => ({
    blocks: [...before.map((b) => b.t), cue.text, ...after.map((b) => b.t)],
    oracle: cue.ok && [...before, ...after].every((b) => b.ok),
  }));

describe('F36 classifyCancelStep properties', () => {
  it('effective_confirmation only when the independent allowlist oracle says so, and always when it does', () => {
    let positives = 0, negatives = 0;
    fc.assert(fc.property(screenArb, ({ blocks, oracle }) => {
      const r = classifyCancelStep(cap(blocks.map((text) => ({ text }))));
      if (oracle) { positives++; expect(r.kind, blocks.join(' | ')).toBe('effective_confirmation'); } else { negatives++; expect(r.kind, blocks.join(' | ')).not.toBe('effective_confirmation'); }
      if (r.kind === 'effective_confirmation') expect(r.cues.every((c) => c.kind === 'effective_confirmation')).toBe(true);
    }), { seed: SEED, numRuns: 4000 });
    expect(positives).toBeGreaterThan(0);
    expect(negatives).toBeGreaterThan(positives);
  });

  const REQ_SUBJECT = [...part(true, 'your cancellation request', 'your request to cancel', 'your request to cancel your plan'), ...part(false, 'your request', 'your support request', 'your request to update your payment method', 'your address change request', 'your request for review')];
  const REQ_FORM = [...part(true, "We've received {S}", 'We have received {S}', 'We received {S}', '{S2} has been received', '{S2} was received'), ...part(false, 'If we have received {S}', 'We have not received {S}', 'We may have received {S}', '{S2} was rejected', '{S2} will be received')];
  const REQ_NEIGHBOUR = [...part(true, 'Thanks for being with us.', 'Request received', 'Your subscription is not cancelled yet.'), ...part(false, 'It was rejected.', 'Processing failed.', 'only if you confirm below.', 'Your request was denied.')];
  const reqArb = fc.record({ f: pick(REQ_FORM), s: pick(REQ_SUBJECT), t: pick(TAIL.filter((x) => x.t !== '' || x.ok)), n: fc.array(pick(REQ_NEIGHBOUR), { maxLength: 2 }) })
    .map(({ f, s, t, n }) => {
      const S2 = s.t.charAt(0).toUpperCase() + s.t.slice(1);
      return { blocks: [f.t.replace('{S}', s.t).replace('{S2}', S2) + t.t, ...n.map((x) => x.t)], oracle: f.ok && s.ok && t.ok && n.every((x) => x.ok) };
    });

  it('request_received only for an acknowledged CANCELLATION request (oracle), never effective', () => {
    let positives = 0;
    fc.assert(fc.property(reqArb, ({ blocks, oracle }) => {
      const r = classifyCancelStep(cap(blocks.map((text) => ({ text }))));
      expect(r.kind, blocks.join(' | ')).not.toBe('effective_confirmation');
      if (oracle) { positives++; expect(r.kind, blocks.join(' | ')).toBe('request_received'); } else expect(r.kind, blocks.join(' | ')).not.toBe('request_received');
    }), { seed: SEED, numRuns: 3000 });
    expect(positives).toBeGreaterThan(0);
  });

  it('inserting a homoglyph, fullwidth or zero-width character anywhere in a safe screen → unknown', () => {
    const base = ['Cancellation complete', 'Your subscription has been cancelled.'];
    const odd = fc.constantFrom('о', 'е', 'ρ', 'ｃ', '​', '­', '‍', '́');
    fc.assert(fc.property(fc.nat({ max: 1 }), fc.nat({ max: 60 }), odd, (b, at, ch) => {
      const blocks = [...base];
      const t = blocks[b] ?? '';
      const i = Math.min(at, t.length);
      blocks[b] = t.slice(0, i) + ch + t.slice(i);
      expect(classifyCancelStep(cap(blocks.map((text) => ({ text })))).kind).toBe('unknown');
    }), { seed: SEED, numRuns: 500 });
  });
});
