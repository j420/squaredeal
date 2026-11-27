/**
 * F01/F23: "Extra tests from a reviewed pack". Renders the candidate tests a policy pack added on
 * top of the deterministic crash test (packToEngineHints output, passed in structurally).
 *
 * Rules the copy keeps:
 *  - pack tests never change the result above (the host passes the baseline decision separately);
 *  - a witness is "definite" only when the host says so (bundled-reviewed pack, no injected
 *    reading); everything else reads as conditional;
 *  - the count of new conflicts is always shown, including 0.
 */
import { useId, type ReactNode } from 'react';
import type { ConstraintId, Instant, PackTrust } from '@sd/domain';
import { CONSTRAINT_LABELS } from '../copy.js';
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
  }[];
  material: { count: number; pairs: readonly string[] };
} | null | undefined;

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

export function PackTests({ input }: { input: PackTestsInput }): ReactNode {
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
      <ul className="sd-list">
        {input.candidates.map((c) => (
          <li key={c.id} className="sd-pack-test">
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
          </li>
        ))}
      </ul>
    </section>
  );
}
