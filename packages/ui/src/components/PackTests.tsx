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
import { PACK_TRUST_LABEL, packOriginText, type PackProvider } from '../provenance.js';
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
  baseline?: {
    witnessCount: number; pairs: readonly string[];
    /** The standard check's own engine state (packToEngineHints `state`); wording comes from this, never from the main card. */
    state?: DecisionState;
    /** State of the standard check's exit-plan search (packToEngineHints `exitState`). */
    exitState?: DecisionState;
  };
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
 * The standard-check line. Its wording comes from the standard check's OWN engine state
 * (`baselineState`, packToEngineHints' `state`), never from the main card. It says "the same as the
 * result above" only when the two states are equal; otherwise it says they differ and why they can.
 * Without a baseline state (older hosts) it falls back to the pairs alone.
 */
export function baselineParts(pairs: readonly string[], baselineState: DecisionState | undefined, mainState?: DecisionState | undefined, reviewed = false): { core: string; relation: string | null } {
  const named = [...new Set(pairs.map(pairText))].join(', ');
  const word = (st: DecisionState): string => STATE_COPY[st].word;
  let core: string;
  if (baselineState === undefined) core = pairs.length > 0 ? `conflicts with ${named}` : 'no conflict found by the timing and access checks';
  else if (baselineState === 'UNRESOLVED') {
    core = pairs.length > 0
      ? `undetermined (${word(baselineState)}); it may conflict with ${named} in some of the modeled cases`
      : `undetermined (${word(baselineState)}): it depends on something the page doesn’t say, so no conflict or match is claimed`;
  } else if (baselineState === 'VIOLATION_FOUND' || baselineState === 'NO_SUPPORTED_PLAN') {
    core = pairs.length > 0 ? `conflicts with ${named}` : `${word(baselineState)} (the timing and access checks found no conflict of their own)`;
  } else if (baselineState === 'SUPPORTED_IN_MODEL') {
    core = pairs.length > 0
      ? `${word(baselineState)} for the plan it checks, but conflicts with ${named} at some of the other cancellation times it tried`
      : 'no conflict found by the timing and access checks';
  } else core = word(baselineState);
  if (baselineState === undefined || mainState === undefined) return { core, relation: null };
  if (baselineState === mainState) return { core, relation: `It is the same as the result above (${word(mainState)})` };
  return { core, relation: `This differs from the result above (${word(mainState)}), which checks only the cancellation time you chose (or no cancellation)${reviewed ? ' and uses this page’s facts only' : ''}; the standard check uses its own set of cancellation times${reviewed ? ' and the reviewed pack’s facts' : ''}` };
}
/** The line without the count: core, then the relation to the main card as its own sentence. */
export function baselineText(pairs: readonly string[], baselineState: DecisionState | undefined, mainState?: DecisionState | undefined, reviewed = false): string {
  const b = baselineParts(pairs, baselineState, mainState, reviewed);
  return b.relation ? `${b.core}. ${b.relation}` : b.core;
}

/** What the witness count counts (distinct failures; not the number of modeled cases in the card's footer). */
export function witnessCountText(n: number): string {
  return `${n} failed ${n === 1 ? 'requirement' : 'requirements'} found; each is counted once per modeled case (one cancellation time under one reading of the terms), across all the cancellation times the standard check tried`;
}

export function PackTests({ input, mainState }: { input: PackTestsInput; mainState?: DecisionState | undefined }): ReactNode {
  const id = useId();
  if (!input) return null;
  // One trust vocabulary (provenance.ts PACK_TRUST_LABEL); the raw pack id stays behind "Details".
  const heading = `Extra tests from a pack: ${PACK_TRUST_LABEL[input.trust]}`;
  const tested = input.candidates.filter((c) => c.status === 'tested').length;
  const bp = input.baseline ? baselineParts(input.baseline.pairs, input.baseline.state, mainState, input.trust === 'bundled-reviewed') : null;
  return (
    <section className="sd-pack-tests" aria-labelledby={`${id}-t`}>
      <h4 className="sd-subhead" id={`${id}-t`}>{heading}</h4>
      <p className="sd-muted">
        {packOriginText(input.provider, input.trust, input.tooling)}. These tests only add cases to try;
        they do not change the result above.{input.trust === 'bundled-reviewed' ? null : ' No result from this pack is definite.'}
      </p>
      <details className="sd-pack-tests__details"><summary>Details</summary><p className="sd-muted">Pack <code>{input.packId} v{input.version}</code></p></details>
      <p className="sd-pack-tests__count">
        {tested} of {input.candidates.length} tests ran. New conflicts the standard check did not already find: <strong>{input.material.count}</strong>.
      </p>
      {input.baseline && bp ? (
        <p className="sd-pack-baseline" data-testid="pack-baseline">
          <strong>Standard check (from this page):</strong>{' '}
          {bp.core}
          {' '}({witnessCountText(input.baseline.witnessCount)}).{bp.relation ? ` ${bp.relation}.` : null} The pack&rsquo;s tests below are ranked against it.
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
