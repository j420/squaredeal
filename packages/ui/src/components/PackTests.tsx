/**
 * F01/F23: "Extra tests from a reviewed pack". Renders the candidate tests a policy pack added on
 * top of the deterministic crash test (packToEngineHints output, passed in structurally).
 *
 * Rules the copy keeps:
 *  - pack tests never change the result above (the host passes the baseline decision separately);
 *  - a witness is "definite" only when the host says so (bundled-reviewed pack, no injected
 *    reading); everything else reads as conditional;
 *  - the count of new conflicts is always shown, including 0.
 *  - F01: each candidate row shows the condition it changes, its consequence, the pack's own quotes
 *    (public terms, never this page) and the pack's assumptions; rows are ranked right after the
 *    standard-check (baseline) row: new conflicts first, then conflicts, then no conflict, then
 *    not applicable.
 */
import { useId, type ReactNode } from 'react';
import type { ConstraintId, DecisionState, Instant, PackTrust } from '@sd/domain';
import { CONSTRAINT_LABELS, STATE_COPY } from '../copy.js';
import { packOriginText, type PackProvider } from '../provenance.js';
import { TimeText } from './primitives.js';

/** Structural subset of @sd/extract EngineHints plus the pack's identity (no import of extract). */
export type PackTestsInput = {
  packId: string;
  version: string;
  trust: PackTrust;
  /** The pack's createdWith.provider and developer tooling note (choose fixed copy only). */
  provider?: PackProvider;
  tooling?: string;
  candidates: readonly {
    id: string;
    template: 'cancel_timing' | 'access_retention';
    status: 'tested' | 'not_applicable';
    reason: string | null;
    plan: { cancelRequestAt: Instant | null } | null;
    hypothesisInjected: readonly string[];
    violated: readonly ConstraintId[];
    witnesses: readonly { constraintId: ConstraintId; definite: boolean }[];
    materialPairs: readonly string[];
    /** F01: the validated variables (the condition this test changes). Optional for older hosts. */
    variables?: CandidateVariables;
    /** F01: the pack's own quotes from its public source text (validated by the importer). */
    evidenceRefs?: readonly { quote: string }[];
    /** F01: the pack's validated rationale, shown as the pack's assumption. */
    rationale?: string;
  }[];
  material: { count: number; pairs: readonly string[] };
  /** F01: the standard check's own conflict pairs and witness count on the same offer (ranked first). */
  baseline?: { witnessCount: number; pairs: readonly string[] };
} | null | undefined;

export type CandidateVariables = {
  requestAnchor: 'purchase' | 'trial_end' | 'next_charge';
  requestOffsetSec: string;
  processingSec?: string | null;
  hypothesis?: { field: 'effectiveOn' | 'accessEnd' | 'inclusivity'; value: string } | null;
  needAccessDays?: number;
};

const TEMPLATE_LABEL: Readonly<Record<'cancel_timing' | 'access_retention', string>> = {
  cancel_timing: 'Cancellation timing',
  access_retention: 'Keeping access',
};

const HYPOTHESIS_LABEL: Readonly<Record<string, string>> = {
  'cancellation.effectiveOn': 'when a cancellation takes effect',
  'cancellation.accessEnd': 'when access ends',
  'cancellation.inclusivity': 'whether the deadline itself still counts',
  'cancellation.processing': 'how long processing takes',
};

const REASON_LABEL: Readonly<Record<string, string>> = {
  offer_has_no_evidenced_trial: 'this checkout doesn’t show a free trial (it charges today or doesn’t renew)',
  trial_end_not_evidenced: 'when the trial ends couldn’t be read from this page',
  next_charge_not_evidenced: 'the next charge date couldn’t be read from this page',
  offer_has_no_next_charge: 'this checkout states there is no next charge (it doesn’t renew and has no other charges)',
  intent_has_no_access_need: 'you did not say you need access until a date',
  request_outside_horizon: 'the test date falls outside the period you check',
  selected_option_missing: 'no plan is selected on this checkout',
  pack_scope_does_not_apply: 'the pack is for a different merchant or plan',
};

const ANCHOR_LABEL: Readonly<Record<CandidateVariables['requestAnchor'], string>> = {
  purchase: 'purchase', trial_end: 'the trial ends', next_charge: 'the next charge',
};
const READING_LABEL: Readonly<Record<string, string>> = {
  'effectiveOn=request': 'a cancellation takes effect when you ask',
  'effectiveOn=completion': 'a cancellation takes effect when processing is complete',
  'accessEnd=on_request': 'access ends when you ask to cancel',
  'accessEnd=on_completion': 'access ends when processing is complete',
  'accessEnd=at_period_end': 'access lasts to the end of the period',
  'inclusivity=before': 'the deadline itself no longer counts',
  'inclusivity=at_or_before': 'the deadline itself still counts',
};

/** Exact duration from a validated integer-seconds string (no rounding: falls back to smaller units). */
export function durationText(secText: string): string {
  let s = BigInt(secText);
  if (s < 0n) s = -s;
  const unit = (n: bigint, one: string): string => `${n.toString()} ${one}${n === 1n ? '' : 's'}`;
  if (s % 86400n === 0n) return unit(s / 86400n, 'day');
  if (s % 3600n === 0n) return unit(s / 3600n, 'hour');
  if (s % 60n === 0n) return unit(s / 60n, 'minute');
  return unit(s, 'second');
}

/** The condition a candidate changes, in words (from its validated variables only). */
export function changedConditionText(template: 'cancel_timing' | 'access_retention', v: CandidateVariables): string {
  const off = BigInt(v.requestOffsetSec);
  const anchor = ANCHOR_LABEL[v.requestAnchor];
  const when = off === 0n ? (v.requestAnchor === 'purchase' ? 'right at purchase' : `when ${anchor}`)
    : `${durationText(v.requestOffsetSec)} ${off < 0n ? 'before' : 'after'} ${anchor}`;
  const parts = [`cancel ${when}`];
  if (template === 'access_retention' && v.needAccessDays !== undefined) parts.push(`you need access for ${v.needAccessDays} day${v.needAccessDays === 1 ? '' : 's'}`);
  if (v.processingSec !== undefined && v.processingSec !== null) parts.push(`processing takes the full ${durationText(v.processingSec)}`);
  if (v.hypothesis) parts.push(`reading: ${READING_LABEL[`${v.hypothesis.field}=${v.hypothesis.value}`] ?? 'another reading of the terms'}`);
  return parts.join('; ');
}

type Candidate = NonNullable<PackTestsInput>['candidates'][number];
/** Rank: new conflicts, then conflicts already covered, then no conflict, then not applicable (stable). */
function rank(c: Candidate): number {
  if (c.status === 'not_applicable') return 3;
  if (c.violated.length === 0) return 2;
  return c.materialPairs.length > 0 ? 0 : 1;
}
const pairText = (p: string): string => {
  const k = p.split('|')[1] as ConstraintId | undefined;
  return (k && CONSTRAINT_LABELS[k]) || 'a requirement';
};

/**
 * The standard-check line, worded from the SAME outcome as the main card (`mainState`) so the two
 * never contradict: an undetermined main result is never described as "no conflict".
 */
export function baselineText(pairs: readonly string[], mainState: DecisionState | undefined): string {
  const named = [...new Set(pairs.map(pairText))].join(', ');
  const word = mainState ? STATE_COPY[mainState].word : null;
  if (mainState === 'UNRESOLVED') {
    return pairs.length === 0
      ? `undetermined, the same as the result above (${word}): it depends on something the page doesn’t say, so no conflict or match is claimed`
      : `undetermined, the same as the result above (${word}); it may conflict with ${named} in some of the modeled cases`;
  }
  if (pairs.length > 0) {
    return mainState === undefined || mainState === 'VIOLATION_FOUND' || mainState === 'NO_SUPPORTED_PLAN'
      ? `conflicts with ${named}` : `may conflict with ${named}; see the result above (${word})`;
  }
  if (mainState === undefined || mainState === 'SUPPORTED_IN_MODEL') return 'no conflict found by the timing and access checks';
  return `the timing and access checks found no conflict of their own; the result above (${word}) still applies`;
}

/** What the witness count counts (it is not the number of modeled cases in the card's footer). */
export function witnessCountText(n: number): string {
  return `${n} failed ${n === 1 ? 'requirement' : 'requirements'} found across the modeled cases and the cancellation times tried; each requirement is counted once per case, so this is not the number of cases checked`;
}

export function PackTests({ input, mainState }: { input: PackTestsInput; mainState?: DecisionState | undefined }): ReactNode {
  const id = useId();
  if (!input) return null;
  const heading = input.trust === 'bundled-reviewed' ? 'Extra tests from a reviewed pack'
    : input.trust === 'bundled-unreviewed' ? 'Extra tests from a bundled test pack (not yet reviewed by the owner)'
      : 'Extra tests from an imported pack (candidate only)';
  const tested = input.candidates.filter((c) => c.status === 'tested').length;
  return (
    <section className="sd-pack-tests" aria-labelledby={`${id}-t`}>
      <h4 className="sd-subhead" id={`${id}-t`}>{heading}</h4>
      <p className="sd-muted">
        From {input.packId} v{input.version}. {packOriginText(input.provider, input.trust, input.tooling)}. These tests only add cases to try;
        they do not change the result above.{input.trust === 'bundled-reviewed' ? null : ' No result from this pack is definite.'}
      </p>
      <p className="sd-pack-tests__count">
        {tested} of {input.candidates.length} tests ran. New conflicts the standard check did not already find: <strong>{input.material.count}</strong>.
      </p>
      {input.baseline ? (
        <p className="sd-pack-baseline" data-testid="pack-baseline">
          <strong>Standard check (from this page):</strong>{' '}
          {baselineText(input.baseline.pairs, mainState)}
          {' '}({witnessCountText(input.baseline.witnessCount)}). The pack&rsquo;s tests below are ranked against it.
        </p>
      ) : null}
      <ul className="sd-list">
        {[...input.candidates].map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map(({ c }) => (
          <li key={c.id} className="sd-pack-test" data-rank={rank(c)}>
            <strong>{TEMPLATE_LABEL[c.template]}</strong>
            {c.plan?.cancelRequestAt ? <>: cancel request at <TimeText at={c.plan.cancelRequestAt} /></> : null}
            {c.hypothesisInjected.length > 0 ? (
              <> — assumes a reading the page does not confirm ({c.hypothesisInjected.map((h) => HYPOTHESIS_LABEL[h] ?? 'another term').join(', ')})</>
            ) : null}
            {'. '}
            {c.status === 'not_applicable' ? <span>Not applicable: {REASON_LABEL[c.reason ?? ''] ?? 'it does not fit this checkout'}.</span>
              : c.violated.length === 0 ? <span>No conflict in this test.</span>
                : (
                  <span>
                    Conflicts with {c.violated.map((k) => CONSTRAINT_LABELS[k]).join(', ')}
                    {' '}({input.trust === 'bundled-reviewed' && c.witnesses.length > 0 && c.witnesses.every((w) => w.definite) ? 'in every reading of this test' : 'conditional: only under some readings'}).
                    {c.materialPairs.length > 0 ? ' The standard check did not find this one.' : ' The standard check already covers this.'}
                  </span>
                )}
            {c.variables ? <p className="sd-muted sd-pack-test__changed">Changed condition: {changedConditionText(c.template, c.variables)}.</p> : null}
            {c.rationale ? <p className="sd-muted sd-pack-test__assumption">The pack&rsquo;s assumption (not checked against this page): {c.rationale}</p> : null}
            {c.evidenceRefs && c.evidenceRefs.length > 0 ? (
              <div className="sd-pack-test__evidence">
                <p className="sd-muted">From the pack&rsquo;s own source text, not from this page (its wording may name a different merchant):</p>
                {c.evidenceRefs.map((r, j) => <blockquote key={j} className="sd-pack-test__quote">{r.quote}</blockquote>)}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
