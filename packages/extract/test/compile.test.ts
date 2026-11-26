/** compileOffer + mergeRulesAndModel: Fact kinds, refs, evidence registry, conflicts. */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { checkRef, factSchema, EvidenceSchema, normalizeText, z, type Evidence, type Fact, type Offer, type OfferProposal } from './domain.js';
import { compileOffer, mergeRulesAndModel, rulesClaims, rulesExtract, validateProposal } from '../src/index.js';
import { CTX, capture, checkbox, giftWrap, honestTrial, injected, mealKit, radio } from './fixtures.js';

function allFacts(o: Offer): [string, Fact<unknown>][] {
  const out: [string, Fact<unknown>][] = [];
  for (const op of o.options) for (const k of ['quantity', 'dueNow', 'fixedCharges', 'recurring', 'extraFees', 'minimumTermPeriods', 'exitFee'] as const) out.push([`${op.id}.${k}`, op[k] as Fact<unknown>]);
  for (const [k, v] of Object.entries(o.cancellation)) out.push([`cancellation.${k}`, v as Fact<unknown>]);
  for (const a of o.addOns) out.push([`${a.id}.amount`, a.amount as Fact<unknown>], [`${a.id}.optional`, a.optional as Fact<unknown>]);
  return out;
}
export function expectRefsValid(o: Offer, ev: Evidence[]): void {
  const reg = new Map(ev.map((e) => [e.id, e]));
  for (const [path, f] of allFacts(o)) {
    expect(factSchema(z.unknown()).safeParse(f).success, path).toBe(true);
    const refs = f.kind === 'unknown' ? [] : f.kind === 'alternatives' ? f.candidates.flatMap((c) => c.refs) : f.refs;
    if (f.kind === 'observed' || f.kind === 'derived') expect(refs.length, path).toBeGreaterThan(0);
    for (const r of refs) {
      expect(checkRef(r, reg).ok, `${path} ${r.quote}`).toBe(true);
      expect(reg.get(r.evidenceId)?.visibility, path).toBe('visible');
    }
  }
}

describe('compileOffer', () => {
  it('honest trial: fact kinds, timing, refs with exact offsets', async () => {
    const c = honestTrial();
    const { offer, evidence, unsupported } = await compileOffer(rulesClaims(c)!, c, CTX);
    expectRefsValid(offer, evidence);
    const o = offer.options[0]!;
    expect(o.recurring).toMatchObject({ kind: 'observed', value: { amount: { currency: 'USD', minor: '11988' }, period: { unit: 'calendar_year', n: 1 }, first: { kind: 'after_purchase', offset: { unit: 'calendar_day', n: 7 } } } });
    expect(o.dueNow).toMatchObject({ kind: 'observed', value: { currency: 'USD', minor: '0' } });
    expect(o.extraFees).toEqual({ kind: 'not_applicable', refs: [{ evidenceId: 'ev_fees', quote: 'Price includes all taxes and fees', start: 0, end: 33 }] });
    expect(o.quantity).toEqual({ kind: 'unknown', missing: 'quantity', reason: 'not stated on the captured page' });
    expect(o.fixedCharges.kind).toBe('unknown');
    expect(o.minimumTermPeriods.kind).toBe('unknown');
    expect(o.exitFee.kind).toBe('unknown');
    expect(offer.cancellation.processing).toMatchObject({ kind: 'observed', value: { maxSec: '259200', maxClosed: true } });
    expect(offer.cancellation.cutoff).toMatchObject({ kind: 'observed', value: { kind: 'after_purchase', offset: { unit: 'calendar_day', n: 7 } } });
    expect(offer.cancellation.inclusivity).toMatchObject({ kind: 'observed', value: 'before' });
    expect(offer.optionsComplete).toBe(false);
    expect(offer.selectedOptionId).toBe('main');
    expect(unsupported).toEqual([]);
  });

  it('evidence registry: schema-valid, sha256 of the normalized text, scope from capture + ctx', async () => {
    const c = injected();
    const { evidence, offer } = await compileOffer(rulesClaims(c)!, c, CTX);
    expect(evidence.map((e) => e.id)).toEqual(c.snippets.map((s) => s.evidenceId));
    for (const e of evidence) {
      expect(EvidenceSchema.safeParse(e).success).toBe(true);
      expect(e.contentDigest).toBe(`sha256:${createHash('sha256').update(e.normalizedText, 'utf8').digest('hex')}`);
      expect(e.normalizedText).toBe(normalizeText(c.snippets.find((s) => s.evidenceId === e.id)!.text));
      expect(e.scope).toEqual({ merchantKey: 'fictional-store', observedAt: c.capturedAt, language: 'en' });
      expect(e.sanitizedOrigin).toBe('https://store.example.test');
    }
    expect(evidence.find((e) => e.id === 'ev_inj')?.visibility).toBe('suspicious');
    expect(offer.unsupported).toContain('suspicious_material_text_ignored');
    expect(JSON.stringify(offer.options)).not.toContain('ev_inj');
  });

  it('meal kit: series cadence from the cited wording; one-time wording → evidenced not_applicable', async () => {
    const c = mealKit();
    const { offer, evidence } = await compileOffer(rulesClaims(c)!, c, CTX);
    expectRefsValid(offer, evidence);
    const [intro, one] = offer.options as [Offer['options'][number], Offer['options'][number]];
    expect(offer.selectedOptionId).toBe(intro.id);
    expect(intro.fixedCharges).toMatchObject({ kind: 'observed', value: { amount: { minor: '2999' }, count: 2, period: { unit: 'calendar_day', n: 7 }, first: { kind: 'after_purchase', offset: { unit: 'calendar_day', n: 7 } } } });
    expect(intro.recurring.kind).toBe('not_applicable');
    expect(intro.exitFee.kind).toBe('unknown'); // "plan ends after" is not evidence of no exit fee
    for (const k of ['fixedCharges', 'recurring', 'minimumTermPeriods', 'exitFee', 'extraFees'] as const) expect(one[k].kind, k).toBe('not_applicable');
  });

  it('series without cadence wording → fixedCharges unknown (never assumed weekly)', async () => {
    const c = capture([{ id: 'h', role: 'heading', text: 'Intro box' }, { id: 'p', role: 'price', text: 'First box $9.99, then 2 more boxes at $29.99 each.' }]);
    const { offer } = await compileOffer(rulesClaims(c)!, c, CTX);
    expect(offer.options[0]!.fixedCharges).toEqual({ kind: 'unknown', missing: 'fixedCharges.period', reason: 'series cadence not stated in the cited wording' });
  });

  it('two disagreeing cites → conflict with refs on both sides', async () => {
    const c = honestTrial([{ id: 'alt', role: 'terms', text: 'Membership renews at $129.88 per year.' }]);
    const { offer, evidence } = await compileOffer(rulesClaims(c)!, c, CTX);
    expectRefsValid(offer, evidence);
    const f = offer.options[0]!.recurring;
    expect(f.kind).toBe('conflict');
    expect(f.kind === 'conflict' && f.refs.map((r) => r.quote).slice(0, 2)).toEqual(['then $119.88 per year', 'Membership renews at $129.88 per year']);
  });

  it('selection: unchecked radios → first option + selected_option_not_observed', async () => {
    const c = capture(mealKit().snippets.map((s) => ({ id: s.evidenceId.slice(3), role: s.role, text: s.text })), [radio('a', 'opt_intro', false), radio('b', 'opt_onetime', false)]);
    const { offer } = await compileOffer(rulesClaims(c)!, c, CTX);
    expect(offer.selectedOptionId).toBe('a');
    expect(offer.unsupported).toContain('selected_option_not_observed');
  });

  it('add-on: control state drives initiallySelected; unclear timing is reported unsupported', async () => {
    const g = giftWrap();
    expect((await compileOffer(rulesClaims(g)!, g, CTX)).offer.addOns[0]).toMatchObject({ id: 'addon_gift_wrap', initiallySelected: true, appliesTo: 'due_now' });
    const c = capture([{ id: 'h', role: 'heading', text: 'Box' }, { id: 'w', role: 'control_label', text: 'Gift note $1.00 (optional)' }], [checkbox('note', 'w', false)]);
    const r = await compileOffer(rulesClaims(c)!, c, CTX);
    expect(r.offer.addOns[0]?.initiallySelected).toBe(false);
    expect(r.unsupported).toContain('addon_charge_timing_not_stated:addon_note');
  });

  it('coverage gaps become unsupported entries; a capture from the future is rejected (never clamped)', async () => {
    const snips = honestTrial().snippets.map((s) => ({ id: s.evidenceId.slice(3), role: s.role, text: s.text }));
    const c = capture(snips, [], { coverage: { crossOriginFrames: 1, truncated: true, excludedSensitiveFields: 0 } });
    const r = await compileOffer(rulesClaims(c)!, c, CTX);
    expect(r.unsupported).toEqual(expect.arrayContaining(['capture_truncated', 'cross_origin_frames_not_captured']));
    const future = capture(snips, [], { capturedAt: '2026-11-27T00:00:00Z' });
    await expect(compileOffer(rulesClaims(future)!, future, CTX)).rejects.toThrow('capture_after_now');
  });

  it('defence in depth: an unvalidated proposal with a forged cite is re-checked and dropped', async () => {
    const c = honestTrial();
    const p = structuredClone(rulesExtract(c)!) as OfferProposal;
    p.options[0]!.dueNow = { status: 'stated', value: '0.00', cite: { evidenceId: 'ev_price', quote: 'then $119.88 per year' } };
    const r = await compileOffer(p, c, CTX);
    expect(r.offer.options[0]!.dueNow.kind).toBe('unknown');
    expect(r.dropped).toEqual([{ path: 'option:main.dueNow', reason: 'value_not_derivable_from_quote:no_due_now_wording' }]);
  });

  it('rejects non-UTC zones', async () => {
    const c = honestTrial();
    await expect(compileOffer(rulesClaims(c)!, c, { ...CTX, zone: 'Asia/Kolkata' as 'UTC' })).rejects.toThrow(/UTC/);
  });
});

describe('mergeRulesAndModel', () => {
  it('agreeing rules + model → observed with refs from both', async () => {
    const c = honestTrial();
    const model = structuredClone(rulesExtract(c)!);
    model.options[0]!.recurringAmount = { status: 'stated', value: '119.88', cite: { evidenceId: 'ev_price', quote: 'Try 7 days free, then $119.88 per year' } };
    const v = validateProposal(model, c);
    expect(v.rejected).toEqual([]);
    const merged = mergeRulesAndModel(rulesClaims(c), v.proposal);
    expect(merged.options[0]!.recurringAmount.map((x) => x.source)).toEqual(['rules', 'model']);
    const { offer } = await compileOffer(merged, c, CTX);
    const f = offer.options[0]!.recurring;
    expect(f.kind === 'observed' && f.refs.map((r) => r.quote)).toContain('Try 7 days free, then $119.88 per year');
  });

  it('rules vs model disagreeing on validated values → conflict', async () => {
    const c = honestTrial([{ id: 'alt', role: 'terms', text: 'Membership renews at $129.88 per year.' }]);
    const model = structuredClone(rulesExtract(honestTrial())!);
    model.options[0]!.recurringAmount = { status: 'stated', value: '129.88', cite: { evidenceId: 'ev_alt', quote: 'Membership renews at $129.88 per year' } };
    const v = validateProposal(model, c);
    expect(v.rejected).toEqual([]);
    const rulesOnlyFirst = rulesClaims(honestTrial())!; // rules saw only the first price in this scenario
    const { offer } = await compileOffer(mergeRulesAndModel(rulesOnlyFirst, v.proposal), c, CTX);
    expect(offer.options[0]!.recurring.kind).toBe('conflict');
  });

  it('only one side states a field → that side; neither → unknown', async () => {
    const c = honestTrial();
    const model = structuredClone(rulesExtract(c)!);
    model.cancellation.accessEnd = { status: 'not_stated' };
    const rules = structuredClone(rulesExtract(c)!);
    rules.cancellation.processingMaxHours = { status: 'not_stated' };
    rules.cancellation.accessEnd = { status: 'not_stated' };
    const { offer } = await compileOffer(mergeRulesAndModel(rules, model), c, CTX);
    expect(offer.cancellation.processing.kind).toBe('observed');
    expect(offer.cancellation.accessEnd.kind).toBe('unknown');
  });

  it('model-only option is kept with a unique key', () => {
    const c = mealKit();
    const rules = rulesClaims(c)!;
    const model = structuredClone(rulesExtract(c)!);
    model.options = [{ ...model.options[0]!, optionKey: 'plan_intro', labelCite: { evidenceId: 'ev_head', quote: 'Choose your box plan' }, label: 'Choose your box plan' }];
    const m = mergeRulesAndModel(rules, model);
    expect(m.options.map((o) => o.optionKey)).toEqual(['plan_intro', 'plan_onetime', 'plan_intro_m2']);
  });
});

describe('merchant time zone (offer.scope.zone)', () => {
  it('"All times are UTC." → observed zone with an exact cite', async () => {
    const c = honestTrial();
    const { offer, evidence } = await compileOffer(rulesClaims(c)!, c, CTX);
    expect(offer.scope.zone).toEqual({ kind: 'observed', value: 'UTC', refs: [{ evidenceId: 'ev_tz', quote: 'All times are UTC', start: 0, end: 17 }] });
    const reg = new Map(evidence.map((e) => [e.id, e]));
    expect(checkRef(offer.scope.zone!.kind === 'observed' ? offer.scope.zone!.refs[0]! : { evidenceId: 'x', quote: 'x' }, reg).ok).toBe(true);
  });
  it('no zone wording, other zone names or negation → zone absent (never assumed)', async () => {
    for (const t of ['Thank you.', 'All times are Eastern Time.', 'Times are not UTC.', 'All times are IST.']) {
      const c = capture([{ id: 'h', role: 'heading', text: 'Plan' }, { id: 'z', role: 'notice', text: t }]);
      const { offer } = await compileOffer(rulesClaims(c)!, c, CTX);
      expect(offer.scope.zone, t).toBeUndefined();
    }
  });
  it('a suspicious "All times are UTC" never evidences the zone', async () => {
    const c = capture([{ id: 'h', role: 'heading', text: 'Plan' }, { id: 'z', role: 'notice', text: 'All times are UTC.', vis: 'suspicious' }]);
    expect((await compileOffer(rulesClaims(c)!, c, CTX)).offer.scope.zone).toBeUndefined();
  });
});
