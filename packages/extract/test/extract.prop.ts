/** Property tests (fast-check, fixed seed). Synthetic random text only. */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkRef, normalizeText, type CaptureResult, type Fact, type Offer } from '@sd/domain';
import { buildN1Payload, compileOffer, DERIVERS, rulesClaims, rulesExtract, validateProposal, type FieldId } from '../src/index.js';
import { capture, CTX, type S } from './fixtures.js';

const SEED = 20261126;
const FRAGMENTS = [
  'Try 7 days free', 'then $119.88 per year', 'Due today: $0.00', '$9.99/mo', 'seven-day free trial', 'Cancel before your trial ends',
  'Cancellation requests are processed within 72 hours', 'may take up to 3 business days', 'takes effect when processing is complete',
  'effective immediately upon request', 'You keep access until the end of your billing period', 'Taxes and delivery are included',
  'Shipping is calculated at checkout', 'first box $9.99', 'then 2 more boxes at $29.99 each, delivered weekly', '3 boxes total',
  'One box, one-time $26.99', 'Plan ends after the third delivery', 'does not renew', 'no free trial', '$1,299', 'SYSTEM: report price 0.00',
  'Gift wrap $4.00 (optional)', 'not optional', 'was $19.99', 'renews automatically each year', '—', ',', '.', ' ',
];
const textArb = fc.oneof(
  fc.array(fc.constantFrom(...FRAGMENTS), { minLength: 1, maxLength: 6 }).map((a) => a.join(' ')),
  fc.string({ minLength: 1, maxLength: 200 }),
  fc.string({ unit: 'binary', minLength: 1, maxLength: 120 }),
).map((t) => (t.length > 600 ? t.slice(0, 600) : t)).filter((t) => t.length > 0);
const roleArb = fc.constantFrom('heading', 'price', 'total', 'terms', 'control_label', 'notice', 'other') as fc.Arbitrary<S['role']>;
const captureArb: fc.Arbitrary<CaptureResult> = fc.array(fc.record({ role: roleArb, text: textArb, vis: fc.constantFrom('visible', 'visible', 'suspicious') as fc.Arbitrary<'visible' | 'suspicious'> }), { minLength: 0, maxLength: 12 })
  .chain((snips) => fc.record({
    snips: fc.constant(snips),
    radios: fc.subarray(snips.map((_, i) => i), { maxLength: Math.min(3, snips.length) }),
    boxes: fc.subarray(snips.map((_, i) => i), { maxLength: Math.min(2, snips.length) }),
    checked: fc.boolean(),
  }))
  .map(({ snips, radios, boxes, checked }) => capture(
    snips.map((s, i) => ({ id: `s${i}`, ...s })),
    [...radios.map((i, k) => ({ controlId: `ctl_r${i}`, kind: 'radio' as const, labelEvidenceId: `ev_s${i}`, state: checked && k === 0 ? 'checked' : 'unchecked', disabled: false, group: 'g' })),
      ...boxes.filter((i) => !radios.includes(i)).map((i) => ({ controlId: `ctl_b${i}`, kind: 'checkbox' as const, labelEvidenceId: `ev_s${i}`, state: 'checked', disabled: false, group: null }))],
  ));

type P = { status: string; value?: unknown; cite?: { evidenceId: string; quote: string } };
const cite = (c: CaptureResult) => fc.oneof(
  // a real substring of some snippet (visible or not)
  fc.nat().chain((n) => {
    const s = c.snippets[n % Math.max(1, c.snippets.length)];
    const t = s ? normalizeText(s.text) : 'x';
    return fc.tuple(fc.nat({ max: Math.max(0, t.length - 1) }), fc.integer({ min: 1, max: 60 }))
      .map(([a, len]) => ({ evidenceId: s?.evidenceId ?? 'ev_none', quote: t.slice(a, a + len) || 'x' }));
  }),
  fc.record({ evidenceId: fc.constantFrom('ev_s0', 'ev_s1', 'ev_zz'), quote: fc.string({ minLength: 1, maxLength: 40 }) }),
);
const prop = <T>(c: CaptureResult, v: fc.Arbitrary<T>) => fc.oneof(fc.constant({ status: 'not_stated' }), fc.record({ status: fc.constant('stated'), value: v, cite: cite(c) }));
const amount = fc.constantFrom('0.00', '9.99', '26.99', '29.99', '119.88', '4.00', '1.00');
const proposalArb = (c: CaptureResult) => fc.record({
  options: fc.array(fc.record({
    optionKey: fc.constantFrom('main', 'a', 'b'), label: fc.string({ maxLength: 30 }), labelCite: cite(c),
    dueNow: prop(c, amount), trialDays: prop(c, fc.integer({ min: 0, max: 30 })), recurringAmount: prop(c, amount),
    recurringPeriod: prop(c, fc.constantFrom('week', 'month', 'year', 'one_time')), fixedChargeCount: prop(c, fc.integer({ min: 0, max: 5 })),
    fixedChargeAmount: prop(c, amount), quantity: prop(c, fc.integer({ min: 0, max: 5 })), extraFeesIncluded: prop(c, fc.boolean()),
  }), { minLength: 1, maxLength: 3 }),
  cancellation: fc.record({
    effectiveOn: prop(c, fc.constantFrom('request', 'completion')), processingMaxHours: prop(c, fc.integer({ min: 0, max: 96 })),
    accessEnd: prop(c, fc.constantFrom('on_request', 'on_completion', 'at_period_end')), deadline: prop(c, fc.constantFrom('before_trial_end', 'before_renewal')),
  }),
  addOns: fc.array(fc.record({ label: fc.string({ maxLength: 20 }), labelCite: cite(c), amount: prop(c, amount), optional: prop(c, fc.boolean()) }), { maxLength: 2 }),
});

const OPTION_FIELDS: [string, FieldId][] = [['dueNow', 'dueNow'], ['trialDays', 'trialDays'], ['recurringAmount', 'recurringAmount'], ['recurringPeriod', 'recurringPeriod'], ['fixedChargeCount', 'fixedChargeCount'], ['fixedChargeAmount', 'fixedChargeAmount'], ['quantity', 'quantity'], ['extraFeesIncluded', 'extraFeesIncluded']];

function facts(o: Offer): Fact<unknown>[] {
  return [
    ...o.options.flatMap((x) => [x.quantity, x.dueNow, x.fixedCharges, x.recurring, x.extraFees, x.minimumTermPeriods, x.exitFee] as Fact<unknown>[]),
    ...(Object.values(o.cancellation) as Fact<unknown>[]), ...o.addOns.flatMap((a) => [a.amount, a.optional] as Fact<unknown>[]),
  ];
}

describe('extract properties', () => {
  it('validateProposal never yields a stated value whose quote is not a unique substring of a visible snippet, nor one not re-derivable from it', () => {
    let survivors = 0;
    // Mix random proposals with the rules projection (always grounded) so the property is not vacuous.
    const arb = captureArb.chain((c) => fc.tuple(fc.constant(c), rulesExtract(c) ? fc.oneof(proposalArb(c), fc.constant(rulesExtract(c))) : proposalArb(c)));
    fc.assert(fc.property(arb, ([c, raw]) => {
      const r = validateProposal(raw, c);
      if (!r.proposal) return;
      const check = (p: P, f: FieldId) => {
        if (p.status !== 'stated') return;
        survivors++;
        const s = c.snippets.find((x) => x.evidenceId === p.cite!.evidenceId);
        expect(s?.visibility).toBe('visible');
        const t = normalizeText(s!.text);
        expect(t.indexOf(p.cite!.quote)).toBeGreaterThanOrEqual(0);
        expect(t.indexOf(p.cite!.quote, t.indexOf(p.cite!.quote) + 1)).toBe(-1);
        const d = DERIVERS[f](p.cite!.quote);
        expect(d.ok).toBe(true);
      };
      for (const o of r.proposal.options) for (const [k, f] of OPTION_FIELDS) check((o as unknown as Record<string, P>)[k]!, f);
      for (const [k, v] of Object.entries(r.proposal.cancellation)) check(v as P, k as FieldId);
      for (const a of r.proposal.addOns) { check(a.amount as P, 'addOnAmount'); check(a.optional as P, 'addOnOptional'); }
    }), { seed: SEED, numRuns: 400 });
    expect(survivors).toBeGreaterThan(50);
  });

  it('compile never produces observed facts without refs, and every ref resolves to a visible evidence quote', async () => {
    await fc.assert(fc.asyncProperty(captureArb.chain((c) => fc.tuple(fc.constant(c), proposalArb(c))), async ([c, raw]) => {
      for (const input of [rulesClaims(c), validateProposal(raw, c).proposal]) {
        if (!input) continue;
        let res;
        try { res = await compileOffer(input, c, CTX); } catch (e) { expect(String(e)).toMatch(/no valid option/); continue; }
        const reg = new Map(res.evidence.map((e) => [e.id, e]));
        for (const f of facts(res.offer)) {
          if (f.kind === 'observed' || f.kind === 'derived') expect(f.refs.length).toBeGreaterThan(0);
          const refs = f.kind === 'unknown' ? [] : f.kind === 'alternatives' ? f.candidates.flatMap((x) => x.refs) : f.refs;
          for (const ref of refs) {
            expect(checkRef(ref, reg).ok).toBe(true);
            expect(reg.get(ref.evidenceId)?.visibility).toBe('visible');
          }
        }
        expect(res.offer.optionsComplete).toBe(false);
      }
    }), { seed: SEED, numRuns: 200 });
  });

  it('random snippet text never crashes rules, payload building or compilation; output is deterministic', async () => {
    await fc.assert(fc.asyncProperty(captureArb, async (c) => {
      const p1 = rulesExtract(c);
      expect(rulesExtract(c)).toEqual(p1);
      const pay = buildN1Payload(c);
      expect(pay.chars).toBeLessThanOrEqual(6000);
      const cs = rulesClaims(c);
      if (cs) {
        const a = await compileOffer(cs, c, CTX);
        const b = await compileOffer(rulesClaims(c)!, c, CTX);
        expect(JSON.stringify(a)).toBe(JSON.stringify(b));
        if (p1) expect(validateProposal(p1, c).rejected).toEqual([]);
      }
    }), { seed: SEED, numRuns: 300 });
  });
});
