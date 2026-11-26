/**
 * Test-only "controller-level facts": the panel does not expose its PanelController to tests, so
 * this replays the controller's exact rules-only steps (controller.ts check() with local=null-like
 * outcome, then #compute) in Node on a capture of the SAME store tab taken through the same
 * capture orchestrator (the TEST build's capture harness). It is diagnostic only: assertions about
 * what the user sees are made on the rendered panel.
 */
import type { CaptureResult, Instant, Intent, Offer } from '@sd/domain';
import { compileOffer, mergeRulesAndModel, rulesClaims, rulesExtract, validateProposal } from '@sd/extract';
import { evaluate, planExits, trueTotal } from '@sd/engine';

const json = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? `${x}n` : x)));

export type Replay = {
  snippets: { id: string; role: string; vis: string; controlId?: string; text: string }[];
  controls: { id: string; kind: string; state: string; label: string }[];
  ruleClaims: unknown;
  offerFacts: unknown;
  verifyState: string | null;
  planState: string | null;
  planLatest: unknown;
  total: unknown;
  error: string | null;
  /**
   * Counterfactual (diagnostic only, never shown to users): the same offer with the selected
   * option's dueNow set to the page's own "Due today $0.00" snippet, to test whether the unknown
   * today's charge is what blocks a robust exit plan.
   */
  ifDueNowZero: { verifyState: string; planState: string; planLatest: unknown; dueNow: unknown; minimum: unknown } | null;
};

export async function replay(capture: CaptureResult, intent: Intent, now: Instant): Promise<Replay> {
  const snippets = capture.snippets.map((s) => ({ id: s.evidenceId, role: s.role, vis: s.visibility, ...(s.controlId ? { controlId: s.controlId } : {}), text: s.text }));
  const controls = capture.controls.map((c) => ({ id: c.controlId, kind: c.kind, state: c.state, label: capture.snippets.find((s) => s.evidenceId === c.labelEvidenceId)?.text ?? '' }));
  const base = { snippets, controls, ruleClaims: json(rulesClaims(capture)) };
  try {
    const rules = validateProposal(rulesExtract(capture), capture).proposal;
    const compiled = await compileOffer(mergeRulesAndModel(rules, null), capture, { now, merchantKey: 'shop.sd-fixture.test', zone: 'UTC' });
    const offer: Offer = compiled.offer;
    const input = { offer, intent, now };
    const plan = { optionId: offer.selectedOptionId, addOnIds: offer.addOns.filter((a) => a.initiallySelected).map((a) => a.id), purchaseAt: now, cancelRequestAt: null };
    const verify = evaluate({ ...input, plans: [plan] });
    const exits = planExits(input);
    const total = trueTotal(input);
    let ifDueNowZero: Replay['ifDueNowZero'] = null;
    const sel = offer.options.find((x) => x.id === offer.selectedOptionId);
    const zero = capture.snippets.find((x) => x.text === '$0.00' && x.visibility === 'visible');
    if (sel && sel.dueNow.kind === 'unknown' && zero) {
      const patched = { ...offer, options: offer.options.map((x) => (x === sel ? { ...x, dueNow: { kind: 'observed', value: { currency: 'USD', minor: '0' }, refs: [{ evidenceId: zero.evidenceId, quote: '$0.00' }] } } : x)) } as Offer;
      const pin = { offer: patched, intent, now };
      const p2 = planExits(pin);
      const t2 = trueTotal(pin);
      ifDueNowZero = {
        verifyState: evaluate({ ...pin, plans: [{ ...plan }] }).state, planState: p2.state,
        planLatest: json(p2.planSearch?.latestRobustRequestAt ?? null), dueNow: json(t2.dueNow), minimum: json(t2.minimumCommitted),
      };
    }
    return {
      ifDueNowZero,
      ...base, offerFacts: json(offer), verifyState: verify.state, planState: exits.state,
      planLatest: json(exits.planSearch?.latestRobustRequestAt ?? null), total: json(total), error: null,
    };
  } catch (err) {
    return { ...base, ifDueNowZero: null, offerFacts: null, verifyState: null, planState: null, planLatest: null, total: null, error: err instanceof Error ? `${err.name}: ${err.message}` : String(err) };
  }
}
