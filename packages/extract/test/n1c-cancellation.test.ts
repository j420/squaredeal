/**
 * N1C (on-device, cancellation-only) answer → full proposal → the SAME validator and merge as N1.
 * Real extension capture of the fictional store (wp3-round5-real.ts). Fake answers only; no inference.
 */
import { describe, expect, it } from 'vitest';
import { N1C_CANCEL_PROMPT, N1C_CancellationSchema, cancellationOnlyToProposal, mergeRulesAndModel, rulesExtract, validateProposal } from '../src/index.js';
import { realStoreCapture } from './wp3-round5-real.js';

const cap = () => realStoreCapture('trial-annual-a');
const EV = 'ev_f9c7e7de4cd83687cce3';
const ns = { status: 'not_stated' } as const;
const answer = (processing: { status: 'stated'; value: number; cite: { evidenceId: string; quote: string } } | typeof ns) => ({
  cancellation: { effectiveOn: ns, processingMaxHours: processing, accessEnd: ns, deadline: ns },
});

describe('N1C cancellation-only on-device answer', () => {
  it('is a small schema with only the four cancellation fields', () => {
    expect(Object.keys(N1C_CancellationSchema.shape)).toEqual(['cancellation']);
    expect(JSON.stringify(N1C_CANCEL_PROMPT.jsonSchema).length).toBeLessThan(3000);
  });

  it('an exact-quote cancellation fact is validated and merged; option fields come only from the rules', () => {
    const c = cap();
    const rules = rulesExtract(c)!;
    const a = answer({ status: 'stated', value: 72, cite: { evidenceId: EV, quote: 'Cancellation requests are processed within 72 hours.' } });
    const proposal = cancellationOnlyToProposal(rules, a)!;
    expect(proposal.options.map((o) => o.optionKey)).toEqual(rules.options.map((o) => o.optionKey));
    for (const o of proposal.options) for (const f of ['dueNow', 'trialDays', 'recurringAmount', 'recurringPeriod', 'fixedChargeCount', 'fixedChargeAmount', 'quantity', 'extraFeesIncluded'] as const) expect(o[f]).toEqual(ns);
    const v = validateProposal(proposal, c);
    expect(v.ok).toBe(true);
    const merged = mergeRulesAndModel(validateProposal(rules, c).proposal, v.proposal);
    const plain = mergeRulesAndModel(validateProposal(rules, c).proposal, null);
    // Options: exactly the rules' claims (the skeleton adds none).
    expect(JSON.stringify(merged.options)).toBe(JSON.stringify(plain.options));
    // Cancellation: the model's validated claim is present.
    expect(merged.cancellation.processingMaxHours.some((x) => x.source === 'model')).toBe(true);
  });

  it('a made-up quote is rejected by the validator (no model claim survives)', () => {
    const c = cap();
    const a = answer({ status: 'stated', value: 24, cite: { evidenceId: EV, quote: 'Cancellation requests are processed within 24 hours.' } });
    const v = validateProposal(cancellationOnlyToProposal(rulesExtract(c), a), c);
    expect(v.rejected.length).toBeGreaterThan(0);
    const merged = mergeRulesAndModel(validateProposal(rulesExtract(c), c).proposal, v.proposal);
    expect(merged.cancellation.processingMaxHours.some((x) => x.source === 'model')).toBe(false);
  });

  it('no rules options → no proposal (the answer is not used; fails closed)', () => {
    expect(cancellationOnlyToProposal(null, answer(ns))).toBeNull();
  });
});
