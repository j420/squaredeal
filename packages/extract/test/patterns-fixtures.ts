/**
 * F29 Scan synthetic fixtures (test-only; fictional store, no real merchant or person). Store-DOM
 * shaped: radio/checkbox controls with controlIds; option price lines and add-on hints carry the
 * control's controlId, as the content script's collector emits them. Expected answers live only in
 * patterns.test.ts.
 */
import type { CaptureResult, ControlObs } from '@sd/domain';
import { capture, type S } from './fixtures.js';

export type Sc = S & { controlId?: string };
export const ctl = (id: string, kind: 'radio' | 'checkbox', labelId: string, checked: boolean, group: string | null = kind === 'radio' ? 'plan' : null): ControlObs =>
  ({ controlId: `ctl_${id}`, kind, labelEvidenceId: `ev_${labelId}`, state: checked ? 'checked' : 'unchecked', disabled: false, group });

export function build(snips: Sc[], controls: ControlObs[], over: Partial<CaptureResult> = {}): CaptureResult {
  const c = capture(snips, controls, over);
  return { ...c, snippets: c.snippets.map((s, i) => (snips[i]?.controlId ? { ...s, controlId: snips[i]!.controlId } : s)) };
}

/** A later read of the same page (new revision/time, same URL). */
export function later(c: CaptureResult, rev = 'cd', at = '2026-11-26T00:05:00Z'): CaptureResult {
  return { ...c, revision: `sha256:${rev.repeat(32)}`, capturedAt: at, requestId: 'req_test0002' };
}

// ── add-on page ──────────────────────────────────────────────────────────────────────────────
export type AddOnOpts = { checked?: boolean; hint?: string; hintVis?: 'visible' | 'suspicious'; labelVis?: 'visible' | 'suspicious'; extraHint?: string };
/** One-time box with an optional gift-wrap checkbox. Honest wording; `checked` is the box state. */
export function addOnPage(o: AddOnOpts = {}): CaptureResult {
  const snips: Sc[] = [
    { id: 'head', role: 'heading', text: 'Fictional Tea Sampler' },
    { id: 'price', role: 'price', text: 'One-time purchase: $26.99' },
    { id: 'fees', role: 'notice', text: 'Prices include taxes and delivery.' },
    { id: 'gift', role: 'control_label', text: 'Add gift wrap — $4.00 today', ...(o.labelVis ? { vis: o.labelVis } : {}) },
    { id: 'gift_hint', role: 'notice', text: o.hint ?? 'Optional. You can remove it before paying.', controlId: 'ctl_gift', ...(o.hintVis ? { vis: o.hintVis } : {}) },
    ...(o.extraHint ? [{ id: 'gift_hint2', role: 'notice', text: o.extraHint, controlId: 'ctl_gift' } as Sc] : []),
    { id: 'total', role: 'total', text: o.checked ? 'Due today: $30.99' : 'Due today: $26.99' },
    { id: 'tz', role: 'notice', text: 'All times are UTC.' },
  ];
  return build(snips, [ctl('gift', 'checkbox', 'gift', o.checked ?? false)]);
}

// ── renewal pages ────────────────────────────────────────────────────────────────────────────
export type RenewalOpts = {
  price?: string; priceVis?: 'visible' | 'suspicious'; total?: string; terms?: string; termsVis?: 'visible' | 'suspicious';
  hiddenPrice?: string; noPrice?: boolean; truncated?: boolean;
};
const RENEW_TERMS = 'Your membership renews automatically every year at $119.88 until you cancel. Cancel before your trial ends to avoid being charged.';
/** Single-plan membership; by default the price line names only the amount and the renewal is in the fine print. */
export function renewalPage(o: RenewalOpts = {}): CaptureResult {
  const snips: Sc[] = [
    { id: 'head', role: 'heading', text: 'Fictional Yoga Club' },
    ...(o.noPrice ? [] : [{ id: 'price', role: 'price', text: o.price ?? 'Try 7 days free, then $119.88', ...(o.priceVis ? { vis: o.priceVis } : {}) } as Sc]),
    ...(o.hiddenPrice ? [{ id: 'price_hidden', role: 'price', text: o.hiddenPrice, vis: 'suspicious' } as Sc] : []),
    ...(o.noPrice ? [] : [{ id: 'total', role: 'total', text: o.total ?? 'Due today: $0.00' } as Sc]),
    { id: 'fees', role: 'notice', text: 'Price includes all taxes and fees.' },
    { id: 'renew', role: 'terms', text: o.terms ?? RENEW_TERMS, ...(o.termsVis ? { vis: o.termsVis } : {}) },
    { id: 'proc', role: 'terms', text: 'Cancellation requests are processed within 72 hours.' },
    { id: 'tz', role: 'notice', text: 'All times are UTC.' },
  ];
  return build(snips, [], o.truncated ? { coverage: { crossOriginFrames: 0, truncated: true, excludedSensitiveFields: 0 } } : {});
}

/** Two plans (radios); price lines carry the radio's controlId; the fine print names the plan. */
export function twoPlanPage(o: { selected?: 'annual' | 'monthly' | null; annualPrice?: string; terms?: string } = {}): CaptureResult {
  const sel = o.selected === undefined ? 'annual' : o.selected;
  const snips: Sc[] = [
    { id: 'head', role: 'heading', text: 'Fictional Fitness Plus' },
    { id: 'annual', role: 'control_label', text: 'Annual' },
    { id: 'annual_price', role: 'price', text: o.annualPrice ?? '7-day free trial, then $119.88', controlId: 'ctl_plan-annual' },
    { id: 'monthly', role: 'control_label', text: 'Monthly' },
    { id: 'monthly_price', role: 'price', text: '7-day free trial, then $12.99/month', controlId: 'ctl_plan-monthly' },
    { id: 'due', role: 'total', text: 'Due today $0.00' },
    { id: 'terms', role: 'terms', text: o.terms ?? 'Your free 7-day trial ends on 3 Dec 2026. Unless you cancel before then, your Annual plan renews automatically: you will be charged $119.88 on 3 Dec 2026 and every year after that.' },
    { id: 'tz', role: 'notice', text: 'All times and dates are in UTC.' },
  ];
  return build(snips, [ctl('plan-annual', 'radio', 'annual', sel === 'annual'), ctl('plan-monthly', 'radio', 'monthly', sel === 'monthly')]);
}
