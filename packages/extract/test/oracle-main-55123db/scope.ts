/**
 * Which snippets may ground which option / add-on (review H4/H5). Shared by the rules extractor, the
 * validator and the compiler so a model cannot move a price from one option to another undetected.
 *
 * A snippet belongs to an option when it is
 *  - the option's own radio label, or
 *  - marked with that radio's `controlId` by the capture (the label/option group in the DOM), or
 *  - page-level text (not any control's label/group) that names this option's label text and no
 *    other option's label text ("The intro plan includes three deliveries …").
 * With exactly one option, all page-level text belongs to it. Fee-inclusion wording on page-level
 * text applies to every option. Add-on fields come from the add-on's label or its controlId group.
 *
 * Sentence runs (SP-2, documented rule): a page-level snippet that names SEVERAL options (a fine-print
 * paragraph covering every plan) is not wholly any option's. Inside it, a sentence that names exactly
 * one option X starts an X-run; the following sentences that name no option continue that run; a
 * sentence naming another option (or several) ends it. Text before the first naming sentence belongs
 * to no option. A quote grounds a field of X only if it lies wholly inside one X-run of that snippet
 * ("The intro plan includes … two further boxes at $29.99 each. Boxes ship every 2 weeks …" → intro).
 * Runs never cross snippets, and the whole-snippet rules above are unchanged.
 *
 * The page's "Due today"/total line (role 'total', page-level, naming no other option) is the
 * selected option's due-now amount only when exactly one radio is checked (the control state is the
 * evidence) and no add-on checkbox is checked (it would then include the add-on).
 */
import type { CaptureResult, ControlObs, Snippet } from '@sd/domain';
import type { CaptureIndex } from './evidence-index.js';
import { normalizeText, sentenceSpans } from './text.js';

export type Span = { start: number; end: number };

export type Scopes = {
  radios: ControlObs[];
  /** Page-level snippets: visible, not a control label, not marked with any controlId. */
  pageLevel: Snippet[];
  /** Evidence ids an option (keyed by its label evidence id) may cite in full; null = not a radio option. */
  optionScope(labelEvidenceId: string): ReadonlySet<string> | null;
  /** Sentence runs of multi-option page-level snippets that belong to the option: evidence id → spans of its normalized text. */
  optionRuns(labelEvidenceId: string): ReadonlyMap<string, readonly Span[]>;
  /** True when `quote` (cited in `evidenceId`) may ground a field of the option: whole snippet in scope, or the quote's only occurrence lies inside one of its runs. */
  quoteInOption(labelEvidenceId: string, evidenceId: string, quote: string): boolean;
  addOnScope(labelEvidenceId: string): ReadonlySet<string>;
};

const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function buildScopes(capture: CaptureResult, idx: CaptureIndex): Scopes {
  const visible = idx.visible;
  const controlLabels = new Set(capture.controls.map((c) => c.labelEvidenceId));
  const seen = new Set<string>();
  const radios = capture.controls
    .filter((c) => c.kind === 'radio' && idx.byId.get(c.labelEvidenceId)?.snippet.visibility === 'visible')
    .filter((c) => (seen.has(c.labelEvidenceId) ? false : (seen.add(c.labelEvidenceId), true)));
  const pageLevel = visible.filter((s) => !controlLabels.has(s.evidenceId) && s.controlId === undefined);
  // Option names for page-text matching: the radio label text, if short enough to be a name.
  const names = new Map<string, RegExp | null>();
  for (const r of radios) {
    const t = (idx.byId.get(r.labelEvidenceId)?.norm ?? '').toLowerCase();
    names.set(r.labelEvidenceId, t.length >= 3 && t.length <= 40 ? new RegExp(`(?<![a-z0-9])${esc(t)}(?![a-z0-9])`) : null);
  }
  const named = (t: string): string[] => radios.filter((r) => names.get(r.labelEvidenceId)?.test(t) ?? false).map((r) => r.labelEvidenceId);
  const anyBoxChecked = capture.controls.some((c) => c.kind === 'checkbox' && c.state === 'checked');
  const checkedRadios = radios.filter((r) => r.state === 'checked');
  const scopes = new Map<string, Set<string>>();
  const runs = new Map<string, Map<string, Span[]>>();
  for (const r of radios) runs.set(r.labelEvidenceId, new Map());
  for (const r of radios) {
    const set = new Set<string>([r.labelEvidenceId]);
    for (const s of visible) if (s.controlId === r.controlId) set.add(s.evidenceId);
    if (radios.length === 1) for (const s of pageLevel) set.add(s.evidenceId);
    else {
      for (const s of pageLevel) {
        const hit = named((idx.byId.get(s.evidenceId)?.norm ?? '').toLowerCase());
        if (hit.length === 1 && hit[0] === r.labelEvidenceId) set.add(s.evidenceId);
      }
    }
    // The page's "Due today" total is the selected plan's due-now amount only when exactly one plan is
    // checked, nothing else is in it (no add-on checkbox checked) and it does not name another option.
    if (radios.length > 1 && checkedRadios.length === 1 && checkedRadios[0] === r && !anyBoxChecked) {
      for (const s of pageLevel) {
        if (s.role !== 'total') continue;
        const hit = named((idx.byId.get(s.evidenceId)?.norm ?? '').toLowerCase());
        if (hit.every((h) => h === r.labelEvidenceId)) set.add(s.evidenceId);
      }
    }
    scopes.set(r.labelEvidenceId, set);
  }
  // Sentence runs inside page-level snippets that name several options (multi-option pages only).
  if (radios.length > 1) {
    for (const s of pageLevel) {
      const norm = idx.byId.get(s.evidenceId)?.norm ?? '';
      if (named(norm.toLowerCase()).length < 2) continue;
      let cur: string | null = null;
      let run: Span | null = null;
      for (const sp of sentenceSpans(norm)) {
        const hit = named(norm.slice(sp.start, sp.end).toLowerCase());
        if (hit.length > 1 || (hit.length === 1 && hit[0] !== cur)) { cur = hit.length === 1 ? (hit[0] ?? null) : null; run = null; }
        if (cur === null) continue;
        if (run) { run.end = sp.end; continue; } // same option, no naming break: the run continues
        run = { start: sp.start, end: sp.end };
        const m = runs.get(cur) as Map<string, Span[]>;
        m.set(s.evidenceId, [...(m.get(s.evidenceId) ?? []), run]);
      }
    }
  }
  const boxes = capture.controls.filter((c) => c.kind === 'checkbox');
  return {
    radios,
    pageLevel,
    optionScope: (ev) => scopes.get(ev) ?? null,
    optionRuns: (ev) => runs.get(ev) ?? new Map(),
    quoteInOption: (labelEv, ev, quote) => {
      if (scopes.get(labelEv)?.has(ev)) return true;
      const spans = runs.get(labelEv)?.get(ev);
      if (!spans) return false;
      const norm = idx.byId.get(ev)?.norm ?? '';
      const q = normalizeText(quote);
      const at = norm.indexOf(q);
      if (q.length === 0 || at < 0 || norm.indexOf(q, at + 1) >= 0) return false;
      return spans.some((sp) => at >= sp.start && at + q.length <= sp.end);
    },
    addOnScope: (ev) => {
      const ctl = boxes.find((c) => c.labelEvidenceId === ev);
      const set = new Set<string>([ev]);
      if (ctl) for (const s of visible) if (s.controlId === ctl.controlId) set.add(s.evidenceId);
      return set;
    },
  };
}
