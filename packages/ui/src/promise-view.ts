/**
 * F03 Promise Tests view model: engine `PromiseTest` → plain, neutral words. Pure. The page's
 * wording is shown as a quote and tested against the page's other terms; nothing here says the
 * merchant promised or assured anything, and every result is labelled a model-based check.
 */
import { isHiddenNextToCited, isUnreadContent, type Offer } from '@sd/domain';
import { fieldDescriptors } from '@sd/engine';
import type { PromiseCase, PromiseCaseId, PromiseReason, PromiseStatus, PromiseTest } from '@sd/engine';
import { fieldLabel, type StateShape } from './copy.js';
import { fmtInstantUTC, fmtMoney } from './format.js';
import type { QuoteItem } from './components/EvidenceQuote.js';

export const PROMISE_COPY = {
  title: 'Promise tests: “cancel anytime”',
  intro: 'Square Deal tried up to three cancellation times against the other terms on the page — processing time, deadline and fees included.',
  pageSays: 'The page contains:',
  accessNote: 'Access may end when you cancel.',
  none: 'No “cancel anytime” wording was found on this page, so there is nothing to test.',
  footer: 'This is a model-based check of the page’s own terms against each other. It is not legal advice and not a statement by the merchant. “Cancel anytime” is never read as a free exit.',
  /** F03: shown beside the results — a result is about the page's terms as modeled, never about the law or a merchant undertaking. */
  scope: 'Each result describes the page’s terms as modeled for that cancellation time. It is not a ruling on your rights and not a commitment by the merchant.',
  casesLabel: 'Cancellation times tested',
  requested: 'Cancel requested ',
  effectiveBy: 'Takes effect by ',
  effectiveUnknown: 'When the cancellation takes effect is unknown.',
  feeNone: 'No early-exit fee applies (the page states there is none).',
  feeNotCharged: 'The page states an early-exit fee, but none falls due for this cancellation in the cases modeled.',
  feeUnknown: 'Early-exit fee: unknown.',
  evidence: 'Terms this result rests on',
} as const;

export const PROMISE_STATUS_COPY: Readonly<Record<PromiseStatus, { word: string; icon: string; shape: StateShape; tone: 'match' | 'conflict' | 'depends' }>> = {
  hold: { word: 'Holds', icon: '✓', shape: 'circle', tone: 'match' },
  fail: { word: 'Fails', icon: '✕', shape: 'square', tone: 'conflict' },
  unknown: { word: 'Can’t tell', icon: '?', shape: 'diamond', tone: 'depends' },
};

export const PROMISE_CASE_TITLES: Readonly<Record<PromiseCaseId, string>> = {
  at_purchase: 'Cancel right after you buy',
  mid_period: 'Cancel half-way to the first renewal',
  before_renewal: 'Cancel one second before the first renewal',
};

const UNKNOWN_REASON: Readonly<Record<Exclude<PromiseReason, 'consistent' | 'violated' | 'depends_on_terms'>, string>> = {
  stale: 'The page changed since it was read. Check it again to run this test.',
  unavailable: 'This test can’t run right now.',
  no_renewal: 'This plan has no renewal, so there is nothing to test cancelling against.',
  renewal_unknown: 'The page doesn’t say when or how much the first renewal is, so this time can’t be tested.',
  renewal_not_after_purchase: 'The first renewal could not be placed after the purchase, so this time can’t be tested.',
  renewal_outside_horizon: 'The first renewal falls after the period you asked us to check, so this time can’t be tested.',
  exit_fee_unknown: 'The page doesn’t say what leaving early costs, so this is not treated as a free exit.',
  mandatory_charges: 'The plan has required follow-on charges that cancelling may not stop.',
  outside_promise: 'Other terms (such as the currency) could not be checked, so this case is left open.',
};

export type PromiseCaseView = {
  key: string;
  caseId: PromiseCaseId;
  status: PromiseStatus;
  title: string;
  requestAt: string | null;
  effectiveBy: string | null;
  sentence: string;
  details: string[];
  quotes: QuoteItem[];
};

export type PromiseTestView = { key: string; promiseQuote: QuoteItem; cases: PromiseCaseView[]; notes: string[] };

function sentenceOf(c: PromiseCase, offer?: Offer): string {
  if (c.status === 'hold') return 'In every case modeled, no renewal charge follows this cancellation.';
  if (c.status === 'fail') {
    const parts: string[] = [];
    if (c.violated.includes('recurrence')) {
      const ch = c.chargeAfter;
      parts.push(ch === null
        ? 'A renewal charge can still be taken after this request, given the terms quoted below.'
        : ch.merged
          // F3: one payment that includes the renewal and a required charge on the same date.
          ? `A payment of at least ${fmtMoney(ch.amount)} on ${fmtInstantUTC(ch.at)} (it includes a renewal) can still be taken after this request, given the terms quoted below.`
          : `A renewal charge of ${fmtMoney(ch.amount)} on ${fmtInstantUTC(ch.at)} can still be taken after this request, given the terms quoted below.`);
    }
    if (c.violated.includes('max_exit_fee')) parts.push('The early-exit fee for this cancellation is above your exit-fee limit.');
    return parts.join(' ');
  }
  if (c.reason === 'depends_on_terms' || c.reason === 'consistent' || c.reason === 'violated') {
    const labels = [...new Set(c.dependsOn.map((f) => fieldLabel(f, offer)))];
    return labels.length > 0 ? `Depends on ${labels.join(', ')}, which the page doesn’t settle.` : 'Depends on terms the page doesn’t settle.';
  }
  // ADR-0010: the page DID state it, but it also holds possibly-hidden text — not "doesn't say".
  const hiddenFact = offer === undefined ? undefined : c.dependsOn.map((f) => fieldDescriptors(offer).find((d) => d.id === f)?.fact).find((f) => isHiddenNextToCited(f));
  const why = isUnreadContent(hiddenFact) ? 'some text on this page couldn’t be read' : 'text that may be hidden is on this page';
  if (hiddenFact && c.reason === 'renewal_unknown') return `Can’t rely on the first renewal: ${why}, so this time can’t be tested.`;
  if (hiddenFact && c.reason === 'exit_fee_unknown') return `Can’t rely on what leaving early costs: ${why}, so this is not treated as a free exit.`;
  return UNKNOWN_REASON[c.reason];
}

function feeLine(c: PromiseCase): string | null {
  if (c.plan === null) return null;
  const f = c.exitFee;
  // "No early-exit fee" only when the page itself says so (fee evidenced not applicable).
  if (f.kind === 'none') return PROMISE_COPY.feeNone;
  if (f.kind === 'not_charged') return PROMISE_COPY.feeNotCharged;
  if (f.kind === 'unknown') return PROMISE_COPY.feeUnknown;
  return f.min.minor === f.max.minor
    ? `An early-exit fee of ${fmtMoney(f.max)} still applies.`
    : `An early-exit fee of between ${fmtMoney(f.min)} and ${fmtMoney(f.max)} still applies.`;
}

export function promiseCaseView(c: PromiseCase, offer?: Offer): PromiseCaseView {
  const details: string[] = [];
  if (c.plan !== null && c.effectiveBy === 'unknown') details.push(PROMISE_COPY.effectiveUnknown);
  const fee = feeLine(c);
  if (fee) details.push(fee);
  const quotes: QuoteItem[] = [];
  const seen = new Set<string>();
  for (const r of [...c.refs, ...(c.chargeAfter?.refs ?? [])]) {
    const k = `${r.evidenceId}|${r.quote}`;
    if (!seen.has(k)) { seen.add(k); quotes.push({ ...r }); }
  }
  return {
    key: c.caseId, caseId: c.caseId, status: c.status, title: PROMISE_CASE_TITLES[c.caseId],
    requestAt: c.requestAt, effectiveBy: c.effectiveBy === 'unknown' ? null : c.effectiveBy,
    sentence: sentenceOf(c, offer), details, quotes,
  };
}

export function promiseTestView(t: PromiseTest, offer?: Offer): PromiseTestView {
  return {
    key: `${t.promiseRef.evidenceId}|${t.promiseRef.start ?? ''}|${t.promiseRef.quote}`,
    promiseQuote: { ...t.promiseRef, fieldLabel: 'cancelling at any time' },
    cases: t.cases.map((c) => promiseCaseView(c, offer)),
    notes: t.accessMayEndOnCancel ? [PROMISE_COPY.accessNote] : [],
  };
}
