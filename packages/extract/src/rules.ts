/**
 * Deterministic rules extractor (F21 rules-only fallback when Nano is unavailable).
 * CaptureResult → claims / OfferProposal. English USD checkout text only.
 *
 * Every stated field cites an exact verbatim quote of a VISIBLE snippet and is produced by the
 * same derivation tables the validator uses (derive.ts), so rules output always re-validates.
 * Absence of wording never produces a value: no claim → not_stated.
 *
 * Scoping (documented choice):
 *  - Options come from radio controls with visible labels (one option per radio, in document
 *    order). With no radios the page is one option ('main') labelled by its first visible heading.
 *  - With radios, option fields are read from that option's own label snippet; page-level
 *    snippets (not any control's label) also feed option fields when there is exactly one option.
 *    Page-level fee-inclusion wording ("Taxes and delivery are included") applies to every option.
 *  - Cancellation fields are read from every visible snippet except add-on (checkbox) labels.
 *  - Add-ons come from checkbox controls with visible labels; fields from their own label only.
 *  - Suspicious (failed-visibility) snippets are never read.
 */
import type { CaptureResult, OfferProposal, Snippet } from '@sd/domain';
import { type AddOnClaims, type ClaimSet, type Claims, type OptionClaims, CANCEL_FIELDS, OPTION_FIELDS, toProposal } from './claims.js';
import { DERIVERS, deriveSeriesCadence, type FieldId, type FieldValue } from './derive.js';
import { checkCite, indexCapture, type CaptureIndex, type Cite } from './evidence-index.js';
import { candidateQuotes, normalizeText } from './text.js';

/** Prefer quotes that carry extra evidence a downstream step needs (series cadence). */
function preferred(field: FieldId, q: string): boolean {
  if (field === 'fixedChargeCount' || field === 'fixedChargeAmount') return deriveSeriesCadence(q).ok;
  return true;
}

/** All claims for `field` from `snippets`: per snippet and value, the best (preferred, shortest, earliest) quote. */
function claimsFor<T extends FieldValue>(field: FieldId, snippets: readonly Snippet[], idx: CaptureIndex): Claims<T> {
  const out: Claims<T> = [];
  for (const s of snippets) {
    const best = new Map<string, { q: string; pref: boolean; pos: number; value: FieldValue }>();
    const norm = idx.byId.get(s.evidenceId)?.norm ?? '';
    for (const q of candidateQuotes(s.text)) {
      const d = DERIVERS[field](q);
      if (!d.ok) continue;
      const c = checkCite({ evidenceId: s.evidenceId, quote: q }, idx);
      if (!c.ok) continue;
      const key = `${typeof d.value}:${String(d.value)}`;
      const cand = { q: c.cite.quote, pref: preferred(field, q), pos: norm.indexOf(c.cite.quote), value: d.value };
      const cur = best.get(key);
      if (!cur || (cand.pref && !cur.pref) || (cand.pref === cur.pref && (cand.q.length < cur.q.length || (cand.q.length === cur.q.length && cand.pos < cur.pos)))) best.set(key, cand);
    }
    for (const b of [...best.values()].sort((x, y) => x.pos - y.pos)) {
      out.push({ value: b.value as T, cite: { evidenceId: s.evidenceId, quote: b.q }, source: 'rules' });
    }
  }
  return out;
}

/** A label cite for a snippet: its normalized text (≤120 chars) if that occurs exactly once. */
function labelCite(s: Snippet, idx: CaptureIndex): Cite | null {
  const norm = normalizeText(s.text);
  const label = norm.slice(0, 120).trimEnd();
  if (label.length === 0) return null;
  const c = checkCite({ evidenceId: s.evidenceId, quote: label }, idx);
  return c.ok ? c.cite : null;
}

const optionKeyOf = (controlId: string, used: Set<string>): string => {
  const base = controlId.replace(/^ctl_/, '').toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 28) || 'opt';
  let k = base;
  for (let i = 2; used.has(k); i++) k = `${base}_${i}`;
  used.add(k);
  return k;
};

/** Rules claims (keeps disagreements, for `compileOffer` to report as conflicts). null → nothing to anchor an option on. */
export function rulesClaims(capture: CaptureResult): ClaimSet | null {
  const idx = indexCapture(capture);
  const visibleIds = new Set(idx.visible.map((s) => s.evidenceId));
  const controlLabels = new Set(capture.controls.map((c) => c.labelEvidenceId));
  const radios = capture.controls.filter((c) => c.kind === 'radio' && visibleIds.has(c.labelEvidenceId));
  const checkboxes = capture.controls.filter((c) => c.kind === 'checkbox' && visibleIds.has(c.labelEvidenceId));
  const checkboxLabels = new Set(checkboxes.map((c) => c.labelEvidenceId));
  const snip = (id: string): Snippet | undefined => idx.byId.get(id)?.snippet;
  const pageLevel = idx.visible.filter((s) => !controlLabels.has(s.evidenceId));

  type Anchor = { key: string; label: Snippet; scope: Snippet[] };
  const anchors: Anchor[] = [];
  const used = new Set<string>();
  const seenLabels = new Set<string>();
  const radioSnips = radios.map((r) => ({ r, s: snip(r.labelEvidenceId) })).filter((x): x is { r: typeof radios[number]; s: Snippet } => x.s !== undefined)
    .filter((x) => { if (seenLabels.has(x.s.evidenceId)) return false; seenLabels.add(x.s.evidenceId); return true; })
    .sort((a, b) => a.s.order - b.s.order);
  if (radioSnips.length > 0) {
    for (const { r, s } of radioSnips.slice(0, 6)) anchors.push({ key: optionKeyOf(r.controlId, used), label: s, scope: radioSnips.length === 1 ? [s, ...pageLevel] : [s] });
  } else {
    const head = pageLevel.find((s) => s.role === 'heading') ?? pageLevel[0];
    if (head) anchors.push({ key: 'main', label: head, scope: pageLevel });
  }

  const options: OptionClaims[] = [];
  for (const a of anchors) {
    const cite = labelCite(a.label, idx);
    if (!cite) continue;
    const scope = [...a.scope].sort((x, y) => x.order - y.order);
    const feeScope = [...new Map([...scope, ...pageLevel].map((s) => [s.evidenceId, s])).values()].sort((x, y) => x.order - y.order);
    const o = { optionKey: a.key, label: cite.quote, labelCite: cite } as OptionClaims;
    for (const f of OPTION_FIELDS) (o[f] as Claims<FieldValue>) = claimsFor(f, f === 'extraFeesIncluded' ? feeScope : scope, idx);
    options.push(o);
  }
  if (options.length === 0) return null;

  const cancelScope = idx.visible.filter((s) => !checkboxLabels.has(s.evidenceId));
  const cancellation = {} as ClaimSet['cancellation'];
  for (const f of CANCEL_FIELDS) (cancellation[f] as Claims<FieldValue>) = claimsFor(f, cancelScope, idx);

  const addOns: AddOnClaims[] = [];
  const seenAdd = new Set<string>();
  for (const c of checkboxes) {
    const s = snip(c.labelEvidenceId);
    if (!s || seenAdd.has(s.evidenceId) || addOns.length >= 4) continue;
    seenAdd.add(s.evidenceId);
    const cite = labelCite(s, idx);
    if (!cite) continue;
    addOns.push({ label: cite.quote, labelCite: cite, amount: claimsFor('addOnAmount', [s], idx), optional: claimsFor('addOnOptional', [s], idx) });
  }
  return { kind: 'claims', options, cancellation, addOns };
}

/**
 * Rules extractor projected onto the frozen OfferProposal contract. A field whose rule matches
 * disagree is not_stated here (use `rulesClaims` to keep the conflict). null → the capture has no
 * visible snippet that can anchor an option label (the schema requires ≥1 option).
 */
export function rulesExtract(capture: CaptureResult): OfferProposal | null {
  const cs = rulesClaims(capture);
  return cs ? toProposal(cs) : null;
}
