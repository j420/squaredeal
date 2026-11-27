/**
 * Proposal validator (F21 local half). Model output is untrusted data.
 *
 *  1. Strict schema parse (OfferProposalSchema: strict objects, closed enums, bounded sizes).
 *     A schema failure rejects the whole proposal (ok: false) — e.g. extra keys.
 *  2. Per stated field: the cite must exist in THIS capture, be 'visible', and its normalized
 *     quote must occur exactly once in the normalized snippet text.
 *  3. Scope: option fields may not cite another option's or an add-on's label; add-on fields must
 *     cite the add-on's own label. With several options a cite must be in the option's scope
 *     (scope.ts), including a quote inside that option's sentence run of a multi-option paragraph.
 *  4. The value must be RE-DERIVED from the quote alone (derive.ts) and equal the stated value.
 * A field failing 2–4 is downgraded to not_stated with a recorded reason. An option or add-on
 * whose label cite fails is dropped. If no option survives, ok is false.
 */
import { OfferProposalSchema, type CaptureResult, type OfferProposal } from '@sd/domain';
import { sameValue, type FieldId, type FieldValue } from './derive.js';
import { checkCite, groundValue, indexCapture, type CaptureIndex } from './evidence-index.js';
import { buildScopes } from './scope.js';
import { normalizeText } from './text.js';

export type Rejection = { path: string; reason: string };
export type ValidationResult = { ok: boolean; proposal: OfferProposal | null; rejected: Rejection[] };

type Proposed<T> = { status: 'stated'; value: T; cite: { evidenceId: string; quote: string } } | { status: 'not_stated' };

const OPTION_FIELD_MAP = {
  dueNow: 'dueNow', trialDays: 'trialDays', recurringAmount: 'recurringAmount', recurringPeriod: 'recurringPeriod',
  fixedChargeCount: 'fixedChargeCount', fixedChargeAmount: 'fixedChargeAmount', quantity: 'quantity', extraFeesIncluded: 'extraFeesIncluded',
} as const satisfies Record<string, FieldId>;
const CANCEL_FIELD_MAP = { effectiveOn: 'effectiveOn', processingMaxHours: 'processingMaxHours', accessEnd: 'accessEnd', deadline: 'deadline' } as const satisfies Record<string, FieldId>;

function checkField<T extends FieldValue>(
  field: FieldId, p: Proposed<T>, path: string, idx: CaptureIndex, rejected: Rejection[], scopeOk: (evidenceId: string, quote: string) => string | null,
): Proposed<T> {
  if (p.status !== 'stated') return p;
  const fail = (reason: string): Proposed<T> => { rejected.push({ path, reason }); return { status: 'not_stated' }; };
  const c = checkCite(p.cite, idx);
  if (!c.ok) return fail(c.reason);
  const scope = scopeOk(c.cite.evidenceId, c.cite.quote);
  if (scope) return fail(scope);
  const g = groundValue(field, c.cite, idx);
  if (!g.ok) return fail(g.reason);
  if (!sameValue(field, g.value, p.value)) return fail('value_differs_from_quote');
  return { status: 'stated', value: p.value, cite: c.cite };
}

export function validateProposal(proposal: unknown, capture: CaptureResult): ValidationResult {
  const parsed = OfferProposalSchema.safeParse(proposal);
  if (!parsed.success) {
    return { ok: false, proposal: null, rejected: parsed.error.issues.slice(0, 20).map((i) => ({ path: i.path.map(String).join('.') || '$', reason: `schema:${i.code}` })) };
  }
  const p = parsed.data;
  const idx = indexCapture(capture);
  const rejected: Rejection[] = [];
  const radioLabels = new Set(capture.controls.filter((c) => c.kind === 'radio' || c.kind === 'select').map((c) => c.labelEvidenceId));
  const checkboxLabels = new Set(capture.controls.filter((c) => c.kind === 'checkbox').map((c) => c.labelEvidenceId));
  const boxIds = new Set(capture.controls.filter((c) => c.kind === 'checkbox').map((c) => c.controlId));
  const addOnGroup = new Set(capture.snippets.filter((x) => x.controlId !== undefined && boxIds.has(x.controlId)).map((x) => x.evidenceId));
  const sc = buildScopes(capture, idx);
  const multi = sc.radios.length > 1;
  const pageLevelIds = new Set(sc.pageLevel.map((x) => x.evidenceId));

  const options: OfferProposal['options'] = [];
  const keys = new Set<string>();
  const labelIds = new Set<string>();
  p.options.forEach((o, i) => {
    const path = `options[${i}]`;
    const lc = checkCite(o.labelCite, idx);
    if (!lc.ok) { rejected.push({ path: `${path}.labelCite`, reason: `option_dropped:${lc.reason}` }); return; }
    if (keys.has(o.optionKey)) { rejected.push({ path: `${path}.optionKey`, reason: 'option_dropped:duplicate_option_key' }); return; }
    if (labelIds.has(lc.cite.evidenceId)) { rejected.push({ path: `${path}.labelCite`, reason: 'option_dropped:duplicate_option_label' }); return; }
    if (checkboxLabels.has(lc.cite.evidenceId)) { rejected.push({ path: `${path}.labelCite`, reason: 'option_dropped:label_is_add_on_control' }); return; }
    keys.add(o.optionKey);
    labelIds.add(lc.cite.evidenceId);
    let label = normalizeText(o.label);
    const labelNorm = idx.byId.get(lc.cite.evidenceId)?.norm ?? '';
    if (label.length === 0 || !labelNorm.includes(label)) {
      rejected.push({ path: `${path}.label`, reason: 'label_not_in_cited_text:replaced_by_quote' });
      label = lc.cite.quote.slice(0, 120);
    }
    const own = lc.cite.evidenceId;
    const allowed = sc.optionScope(own);
    const scopeFor = (f: FieldId) => (ev: string, quote: string): string | null => {
      if (checkboxLabels.has(ev) || addOnGroup.has(ev)) return 'cite_is_add_on_label';
      if (multi) {
        // Review H4/H5: with several options every option fact must come from that option's own scope.
        if (f === 'extraFeesIncluded' && pageLevelIds.has(ev)) return null;
        if (!allowed) return 'option_not_bound_to_control';
        if (allowed.has(ev) || sc.quoteInOption(own, ev, quote)) return null;
        return radioLabels.has(ev) ? 'cite_is_other_option_label' : 'cite_outside_option_scope';
      }
      if (ev !== own && radioLabels.has(ev)) return 'cite_is_other_option_label';
      return null;
    };
    const out = { optionKey: o.optionKey, label, labelCite: lc.cite } as OfferProposal['options'][number];
    for (const [k, f] of Object.entries(OPTION_FIELD_MAP) as [keyof typeof OPTION_FIELD_MAP, FieldId][]) {
      (out as Record<string, unknown>)[k] = checkField(f, o[k] as Proposed<FieldValue>, `${path}.${k}`, idx, rejected, scopeFor(f));
    }
    options.push(out);
  });

  const cancellation = {} as OfferProposal['cancellation'];
  const cancelScope = (ev: string): string | null => (checkboxLabels.has(ev) || addOnGroup.has(ev) ? 'cite_is_add_on_label' : null);
  for (const [k, f] of Object.entries(CANCEL_FIELD_MAP) as [keyof typeof CANCEL_FIELD_MAP, FieldId][]) {
    (cancellation as Record<string, unknown>)[k] = checkField(f, p.cancellation[k] as Proposed<FieldValue>, `cancellation.${k}`, idx, rejected, cancelScope);
  }

  const addOns: OfferProposal['addOns'] = [];
  const addLabels = new Set<string>();
  p.addOns.forEach((a, i) => {
    const path = `addOns[${i}]`;
    const lc = checkCite(a.labelCite, idx);
    if (!lc.ok) { rejected.push({ path: `${path}.labelCite`, reason: `add_on_dropped:${lc.reason}` }); return; }
    if (addLabels.has(lc.cite.evidenceId) || labelIds.has(lc.cite.evidenceId)) { rejected.push({ path: `${path}.labelCite`, reason: 'add_on_dropped:duplicate_label' }); return; }
    addLabels.add(lc.cite.evidenceId);
    let label = normalizeText(a.label);
    const labelNorm = idx.byId.get(lc.cite.evidenceId)?.norm ?? '';
    if (label.length === 0 || !labelNorm.includes(label)) {
      rejected.push({ path: `${path}.label`, reason: 'label_not_in_cited_text:replaced_by_quote' });
      label = lc.cite.quote.slice(0, 120);
    }
    const mineAdd = sc.addOnScope(lc.cite.evidenceId);
    const own = (ev: string): string | null => (mineAdd.has(ev) ? null : 'add_on_cite_outside_its_label');
    addOns.push({
      label, labelCite: lc.cite,
      amount: checkField('addOnAmount', a.amount, `${path}.amount`, idx, rejected, own),
      optional: checkField('addOnOptional', a.optional, `${path}.optional`, idx, rejected, own),
    });
  });

  if (options.length === 0) return { ok: false, proposal: null, rejected: [...rejected, { path: 'options', reason: 'no_valid_option' }] };
  return { ok: true, proposal: { options, cancellation, addOns }, rejected };
}
