/**
 * F08 Evidence Hunter (H, user-guided scope) — pure panel logic. No DOM, no network, no AI.
 *
 *  - huntTarget: the engine's top open question when it concerns cancellation, access or renewal.
 *  - observedPlaces: policy-like links/sections ALREADY captured on the checkout (text + pathname
 *    only). They are shown as plain text; nothing is opened or fetched, by Square Deal or a model.
 *  - judgeSelection: deterministic scope of the user's selected text (merchant, named plan, named
 *    region, foreign currency, "archived/old version" wording, language) compared with the checkout
 *    via domain `scopeApplies`. Only 'applies' may be combined with the checkout; a clause about
 *    another plan/region, or of unknown applicability, never overrides it (REVIEW §7 F08).
 *  - combineCapture: checkout capture + applied selections → one capture for the SAME rules
 *    extractor and compiler; disagreement with the checkout therefore compiles to a conflict
 *    (UNRESOLVED), never a silent preference.
 */
import {
  CaptureResultSchema, MAX_SNIPPETS, normalizeText, scopeApplies,
  type CaptureResult, type Evidence, type Offer, type SelectionResult, type SourceKind, type SourceScope,
} from '@sd/domain';
import type { EngineDecision } from '@sd/engine';

/** Fields the hunter helps with: cancellation/access terms and renewal. */
export function isHuntField(field: string): boolean {
  return field.startsWith('cancellation.') || /^option:[^.]+\.recurring$/.test(field);
}

export type HuntTarget = { field: string; top: boolean };

/** The top clarification (verify, then exit plan) when it is a hunt field; else the first hunt field. */
export function huntTarget(verify: EngineDecision | null, plan: EngineDecision | null): HuntTarget | null {
  const top = verify?.nextQuestion?.field ?? plan?.nextQuestion?.field ?? null;
  if (top !== null && isHuntField(top)) return { field: top, top: true };
  for (const c of [...(verify?.clarifications ?? []), ...(plan?.clarifications ?? [])]) if (isHuntField(c.field)) return { field: c.field, top: false };
  return null;
}

const PLACE_RE = /\b(terms|conditions|polic(?:y|ies)|cancel\w*|refunds?|help|faq|frequently asked|subscription|billing|renew\w*)\b/i;

/**
 * Policy-like places the checkout capture already shows: policy links (their visible text and
 * pathname, as captured) and headings/buttons that name terms or help. Plain text, ≤6, deduped.
 */
export function observedPlaces(capture: CaptureResult): string[] {
  const out: string[] = [];
  for (const s of capture.snippets) {
    if (s.visibility !== 'visible') continue;
    const ok = s.role === 'policy_link' || ((s.role === 'heading' || s.role === 'button_label') && PLACE_RE.test(s.text) && s.text.length <= 120);
    if (!ok) continue;
    const t = normalizeText(s.text).slice(0, 160);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= 6) break;
  }
  return out;
}

// ── scope of a selection ──────────────────────────────────────────────────────────────────────

const REGIONS: readonly { code: string; name: string; re: RegExp }[] = [
  { code: 'GB', name: 'the United Kingdom', re: /\b(?:united kingdom|great britain|britain|england|scotland|wales|northern ireland)\b|\bUK\b|\bU\.K\.?/i },
  // Case-sensitive on purpose: "US"/"EU" as capitalised abbreviations only ("contact us" is not a region).
  { code: 'US', name: 'the United States', re: /\b[Uu]nited [Ss]tates\b|\bUSA\b|\bU\.S\.(?:A\.?)?|\bUS (?:customers|residents|only)\b/ },
  { code: 'EU', name: 'the European Union', re: /\b(?:[Ee]uropean [Uu]nion|[Ee]urope|EEA|EU)\b/ },
  { code: 'CA', name: 'Canada', re: /\bcanad(?:a|ian)\b/i },
  { code: 'AU', name: 'Australia', re: /\baustralia(?:n)?\b/i },
  { code: 'IN', name: 'India', re: /\bindia(?:n)?\b/i },
  { code: 'IE', name: 'Ireland', re: /\b(?:republic of )?ireland\b/i },
  { code: 'NZ', name: 'New Zealand', re: /\bnew zealand\b/i },
  { code: 'DE', name: 'Germany', re: /\bgerman(?:y)?\b/i },
  { code: 'FR', name: 'France', re: /\bfrance\b/i },
];
const FOREIGN_CURRENCY = /[£€₹¥]|\b(?:GBP|EUR|INR|JPY|CAD|AUD|NZD)\b/;
const OUTDATED = /\b(?:previous|prior|old|older|archived|former|superseded|outdated|expired|legacy)\s+(?:version|terms|polic(?:y|ies)|conditions|faqs?)\b|\bno longer (?:applies|apply|valid|in effect)\b|\barchived\b/i;
const PLAN_NAME = /\b([A-Z][A-Za-z0-9-]*(?: [A-Z][A-Za-z0-9-]*)?) (?:plan|tier)s?\b/g;
const NOT_A_NAME = new Set(['the', 'this', 'that', 'your', 'our', 'any', 'each', 'every', 'a', 'an', 'my', 'all', 'which', 'what', 'one', 'new', 'current', 'same']);
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export type ScopeFinding =
  | { kind: 'different_merchant'; selected: string; checkout: string }
  | { kind: 'other_plan'; name: string; checkoutPlan: string }
  | { kind: 'several_plans'; names: string[] }
  | { kind: 'region'; name: string }
  | { kind: 'several_regions'; names: string[] }
  | { kind: 'foreign_currency' }
  | { kind: 'outdated' }
  | { kind: 'language' };

export type SelectionJudgement = {
  scope: SourceScope;
  applicability: 'applies' | 'does_not_apply' | 'unknown';
  /** Every reason the text is not combined (empty iff applies). */
  findings: ScopeFinding[];
  /** The selected option's label when the text names exactly that plan. */
  namesCheckoutPlan: boolean;
};

export const hostOf = (sanitizedUrl: string): string => {
  try { return new URL(sanitizedUrl).host.slice(0, 120) || 'unknown-merchant'; } catch { return 'unknown-merchant'; }
};
export const originOfUrl = (sanitizedUrl: string): string => {
  try { const o = new URL(sanitizedUrl).origin; return o === 'null' ? '' : o; } catch { return ''; }
};

/**
 * Deterministic scope of the selected text + its heading, judged against the checkout offer.
 * Plan names: the offer's option labels (longest first, so "Standard with intro price" is not also
 * "Standard") plus capitalised "<Name> plan" phrases that are not an option label.
 */
export function judgeSelection(sel: SelectionResult, offer: Offer): SelectionJudgement {
  if (!sel.selection) throw new RangeError('no selected text');
  const context = `${sel.selection.heading ?? ''}\n${sel.selection.text}`;
  const findings: ScopeFinding[] = [];
  const selected = offer.options.find((o) => o.id === offer.selectedOptionId);
  const checkoutPlan = normalizeText(selected?.label ?? 'the selected plan');

  // Named plans.
  let work = context;
  const named = new Map<string, string>(); // option id or `unlisted:<name>` → display name
  const labels = offer.options.map((o) => ({ id: o.id, label: normalizeText(o.label) }))
    .filter((o) => o.label.length >= 3 && o.label.length <= 40).sort((a, b) => b.label.length - a.label.length);
  for (const o of labels) {
    const re = new RegExp(`(?<![A-Za-z0-9])${esc(o.label)}(?![A-Za-z0-9])`, 'gi');
    if (re.test(work)) { named.set(o.id, o.label); work = work.replace(re, ' '); }
  }
  for (const m of work.matchAll(PLAN_NAME)) {
    const name = (m[1] ?? '').trim();
    const first = name.split(' ')[0]?.toLowerCase() ?? '';
    if (!name || NOT_A_NAME.has(first)) continue;
    named.set(`unlisted:${name.toLowerCase()}`, name);
  }
  let planId: string | undefined;
  const namesCheckoutPlan = named.size === 1 && named.has(offer.selectedOptionId);
  if (named.size === 1) {
    const [[id, name]] = [...named.entries()] as [[string, string]];
    planId = id.slice(0, 120);
    if (id !== offer.selectedOptionId) findings.push({ kind: 'other_plan', name, checkoutPlan });
  } else if (named.size > 1) {
    findings.push({ kind: 'several_plans', names: [...named.values()] });
  }

  // Named regions (the checkout never states a region in H, so any region is unknown applicability).
  const regions = REGIONS.filter((r) => r.re.test(context));
  let region: string | undefined;
  if (regions.length === 1 && regions[0]) { region = regions[0].code; findings.push({ kind: 'region', name: regions[0].name }); }
  else if (regions.length > 1) findings.push({ kind: 'several_regions', names: regions.map((r) => r.name) });
  if (FOREIGN_CURRENCY.test(context)) findings.push({ kind: 'foreign_currency' });
  if (OUTDATED.test(context)) findings.push({ kind: 'outdated' });

  const scope: SourceScope = {
    merchantKey: hostOf(sel.sanitizedUrl), observedAt: sel.capturedAt, language: sel.language,
    ...(planId !== undefined ? { planId } : {}),
    ...(region !== undefined ? { region } : {}),
  };
  const target: SourceScope = { merchantKey: offer.scope.merchantKey, planId: offer.selectedOptionId, observedAt: offer.scope.observedAt, language: offer.scope.language };
  let applicability = scopeApplies(scope, target);
  if (scope.merchantKey !== target.merchantKey) findings.unshift({ kind: 'different_merchant', selected: scope.merchantKey, checkout: target.merchantKey });
  if (scope.language !== target.language) findings.push({ kind: 'language' });
  // Findings that scopeApplies cannot express (several plans/regions, currency, outdated) also block.
  if (applicability === 'applies' && findings.length > 0) applicability = 'unknown';
  return { scope, applicability, findings, namesCheckoutPlan };
}

/** Plain, neutral reasons for not using the text. */
export function findingText(f: ScopeFinding): string {
  switch (f.kind) {
    case 'different_merchant': return `It is from a different website (${f.selected}) than the checkout (${f.checkout}).`;
    case 'other_plan': return `It is about the ${f.name} plan, but the checkout you checked is for ${f.checkoutPlan}.`;
    case 'several_plans': return `It mentions more than one plan (${f.names.join(', ')}), so it is not clear which one it applies to.`;
    case 'region': return `It is for customers in ${f.name}; the checkout doesn’t say it is for that region.`;
    case 'several_regions': return `It mentions several regions (${f.names.join(', ')}), so it is not clear it applies to this checkout.`;
    case 'foreign_currency': return 'It states prices in a different currency from the checkout.';
    case 'outdated': return 'It says it is an older, archived or no-longer-valid version of the terms.';
    case 'language': return 'It is in a different language from the checkout.';
  }
}

// ── combining evidence ────────────────────────────────────────────────────────────────────────

export type AppliedSelection = {
  selection: SelectionResult & { status: 'ok'; selection: NonNullable<SelectionResult['selection']> };
  sourceKind: Extract<SourceKind, 'checkout' | 'policy'>;
  scope: SourceScope;
};

export type CombineError = 'capture_full' | 'invalid_combined_capture';

/** Checkout capture + applied selections (page-level 'terms' snippets after the page's own). */
export function combineCapture(base: CaptureResult, applied: readonly AppliedSelection[], revision: string): CaptureResult | CombineError {
  const ids = new Set(base.snippets.map((s) => s.evidenceId));
  let order = base.snippets.reduce((m, s) => Math.max(m, s.order), -1);
  const extra = [];
  for (const a of applied) {
    const t = a.selection.selection;
    if (ids.has(t.evidenceId)) continue; // the same text selected again
    ids.add(t.evidenceId);
    order = Math.min(order + 1, 100000);
    extra.push({ evidenceId: t.evidenceId, role: 'terms' as const, text: t.text, visibility: 'visible' as const, order });
  }
  if (base.snippets.length + extra.length > MAX_SNIPPETS) return 'capture_full';
  const parsed = CaptureResultSchema.safeParse({ ...base, revision, snippets: [...base.snippets, ...extra] });
  return parsed.success ? parsed.data : 'invalid_combined_capture';
}

/** Re-label the compiled evidence of each applied selection with its real provenance. */
export function relabelEvidence(evidence: readonly Evidence[], applied: readonly AppliedSelection[]): Evidence[] {
  const byId = new Map(applied.map((a) => [a.selection.selection.evidenceId, a]));
  return evidence.map((e) => {
    const a = byId.get(e.id);
    if (!a) return e;
    return {
      ...e, sourceKind: a.sourceKind, captureMethod: 'selection', scope: { ...a.scope },
      sanitizedOrigin: originOfUrl(a.selection.sanitizedUrl), capturedAt: a.selection.capturedAt,
      redaction: a.selection.selection.redactions > 0 ? 'redacted' : 'none',
    };
  });
}
