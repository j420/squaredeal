/**
 * Which snippets may ground which option / add-on (review H4/H5). Shared by the rules extractor and
 * the validator so a model cannot move a price from one option to another undetected.
 *
 * A snippet belongs to an option when it is
 *  - the option's own radio label, or
 *  - marked with that radio's `controlId` by the capture (the label/option group in the DOM), or
 *  - page-level text (not any control's label/group) that names this option's label text and no
 *    other option's label text ("The intro plan includes three deliveries …").
 * With exactly one option, all page-level text belongs to it. Fee-inclusion wording on page-level
 * text applies to every option. Add-on fields come from the add-on's label or its controlId group.
 */
import type { CaptureResult, ControlObs, Snippet } from '@sd/domain';
import type { CaptureIndex } from './evidence-index.js';

export type Scopes = {
  radios: ControlObs[];
  /** Page-level snippets: visible, not a control label, not marked with any controlId. */
  pageLevel: Snippet[];
  /** Evidence ids an option (keyed by its label evidence id) may cite; null = not a radio option. */
  optionScope(labelEvidenceId: string): ReadonlySet<string> | null;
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
  const anyBoxChecked = capture.controls.some((c) => c.kind === 'checkbox' && c.state === 'checked');
  const scopes = new Map<string, Set<string>>();
  for (const r of radios) {
    const set = new Set<string>([r.labelEvidenceId]);
    for (const s of visible) if (s.controlId === r.controlId) set.add(s.evidenceId);
    if (radios.length === 1) for (const s of pageLevel) set.add(s.evidenceId);
    else {
      const mine = names.get(r.labelEvidenceId);
      if (mine) {
        for (const s of pageLevel) {
          const t = (idx.byId.get(s.evidenceId)?.norm ?? '').toLowerCase();
          if (!mine.test(t)) continue;
          const others = radios.some((o) => o !== r && (names.get(o.labelEvidenceId)?.test(t) ?? false));
          if (!others) set.add(s.evidenceId);
        }
      }
    }
    // The page's "Due today" total is the selected plan's due-now amount only when nothing else is in
    // it: the radio is checked and no add-on checkbox is checked (fee lines are separate snippets).
    if (radios.length > 1 && r.state === 'checked' && !anyBoxChecked) for (const s of pageLevel) if (s.role === 'total') set.add(s.evidenceId);
    scopes.set(r.labelEvidenceId, set);
  }
  const boxes = capture.controls.filter((c) => c.kind === 'checkbox');
  return {
    radios,
    pageLevel,
    optionScope: (ev) => scopes.get(ev) ?? null,
    addOnScope: (ev) => {
      const ctl = boxes.find((c) => c.labelEvidenceId === ev);
      const set = new Set<string>([ev]);
      if (ctl) for (const s of visible) if (s.controlId === ctl.controlId) set.add(s.evidenceId);
      return set;
    },
  };
}
