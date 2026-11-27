/**
 * F14 Consent Replay: pure view model. The consumer picks the option and add-ons again, starting
 * from nothing selected, and the choice is compared with what the page had selected at capture
 * (offer.selectedOptionId and addOns[].initiallySelected), but only where that selection was
 * actually observed. Extraction falls back to the first option when no radio (or several) was
 * checked and to "not selected" for an add-on with no control; it records those fallbacks in
 * offer.unsupported, and here they make that part "could not be read" — never "the page had …".
 * The comparison is a neutral, fixed-template description. It never scores, rates or labels the
 * merchant or the consumer, never changes the offer, the price or the terms, and never writes to the
 * merchant page.
 */
import { isDeterminate, refsOf, type Evidence, type EvidenceRef, type Offer } from '@sd/domain';
import { fieldDescriptors } from '@sd/engine';
import { quotesForFields, type QuoteRef } from './view-model.js';

export const SELECTED_OPTION_NOT_OBSERVED = 'selected_option_not_observed';
export const addOnSelectionNotObserved = (id: string): string => `addon_selection_not_observed:${id}`;

export type ReplayChoice = {
  id: string;
  /** The page's label, shown next to the control (position added only when two labels are identical). */
  label: string;
  /** Short, quoted form used inside comparison sentences. */
  name: string;
  quotes: QuoteRef[];
};
export type ReplayAddOn = ReplayChoice & {
  /** The add-on's optional fact says it is required (from any source; see `requiredBy`). */
  required: boolean;
  /**
   * Who says it is required. 'page': at least one ref resolves (in the registry) to page/merchant
   * evidence. 'you': every resolvable ref is the user's own clarification answer (sourceKind
   * 'user_report'). 'unknown': the refs could not be resolved (no registry, unknown ids), so it is
   * never presented as the page's words. null when not required.
   */
  requiredBy: 'page' | 'you' | 'unknown' | null;
  /** Only page/merchant evidence refs: a user report is never quoted as the page. */
  requiredQuotes: EvidenceRef[];
};

export type ConsentReplayView = {
  options: ReplayChoice[];
  addOns: ReplayAddOn[];
  /** False when the capture does not show that every option was read. */
  optionsComplete: boolean;
};

/** The consumer's own selection. Starts empty: nothing is preselected. */
export type ReplaySelection = { optionId: string | null; addOnIds: readonly string[] };
export const EMPTY_SELECTION: ReplaySelection = Object.freeze({ optionId: null, addOnIds: Object.freeze([]) as readonly string[] });

export type ReplayStatus =
  /** Every part was observed on the page and matches. */
  | 'same'
  /** At least one observed part differs (or a required add-on was left unticked). */
  | 'different'
  /** No observed difference, but part of the page's selection could not be read. Never "same". */
  | 'not_comparable';

export type ReplayComparison = {
  status: ReplayStatus;
  /** True only when status is 'same'. */
  same: boolean;
  /** Fixed-template sentences in a stable order. */
  lines: string[];
  /** What the consumer chose (recorded in the panel only). */
  chosen: { optionId: string | null; addOnIds: string[] };
  /** What the page had selected, where it was observed (null = could not be read). */
  page: { optionId: string | null; addOnIds: { id: string; selected: boolean | null }[] };
};

export const REPLAY_COPY = {
  title: 'Choose for yourself',
  intro: 'Nothing is selected here. Pick the option and any add-ons you want, using the page’s own words, then confirm. Your choice is compared with what the page had selected, where that could be read.',
  legendOption: 'Which option do you want?',
  legendAddOns: 'Which add-ons do you want? (optional)',
  noAddOns: 'The page lists no add-ons.',
  incomplete: 'The page may offer more options than were read.',
  requiredNote: 'The page says this is required:',
  /** Required only because of the user's own clarification answer: never presented as the page's words. */
  requiredNoteYou: 'You said this is required. The page’s own words about this were not found.',
  /** Required, but where that came from could not be checked: not presented as the page's words. */
  requiredNoteUnknown: 'Marked as required, but where that came from could not be checked.',
  confirm: 'Confirm my choice',
  skip: 'Skip this',
  again: 'Choose again',
  /** After confirming, the controls are replaced by this static summary (with each item's quotes). */
  confirmedHead: 'What you confirmed',
  confirmedOption: 'Option:',
  confirmedAddOn: 'Add-on:',
  confirmedAddOns: 'Add-ons:',
  confirmedNoAddOns: 'none ticked',
  confirmedNone: 'none',
  reopen: 'Show this again',
  skipped: 'Skipped. Nothing was recorded.',
  needOption: 'Choose one option, or skip this.',
  same: 'Same as what the page had selected.',
  recordedHead: 'Your choice',
  recordedNote: 'Kept in this panel only. It is not saved and nothing is sent.',
  readOnly: 'This doesn’t change the page, the price or the terms. Square Deal never selects anything on the merchant’s page for you.',
  stale: 'The page changed since it was read. Check it again before relying on this comparison.',
} as const;

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const ordinal = (i: number): string => ORDINALS[i] ?? `number ${i + 1}`;
export const MAX_NAME_CHARS = 60;

/** Collapse whitespace, drop trailing punctuation, shorten at a word boundary with "…". */
export function shortLabel(label: string, max = MAX_NAME_CHARS): string {
  const t = label.replace(/\s+/g, ' ').trim().replace(/[\s.,;:!?·—–-]+$/u, '');
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const sp = cut.lastIndexOf(' ');
  return `${(sp > max / 2 ? cut.slice(0, sp) : cut).replace(/[\s.,;:!?·—–-]+$/u, '')}…`;
}

/** Quoted sentence names and control labels; identical names get their position so they never collide. */
function names(labels: string[], noun: string): { name: string; label: string }[] {
  const short = labels.map((l) => shortLabel(l) || `the ${noun}`);
  const count = new Map<string, number>();
  for (const s of short) count.set(s.toLowerCase(), (count.get(s.toLowerCase()) ?? 0) + 1);
  return short.map((s, i) => {
    const dup = (count.get(s.toLowerCase()) ?? 0) > 1;
    const label = labels[i] ?? '';
    return dup
      ? { name: `“${s}” (the ${ordinal(i)} ${noun})`, label: `${label} (the ${ordinal(i)} ${noun})` }
      : { name: `“${s}”`, label };
  });
}

/** Display order only: the price wording first (the one quote shown before "Show N more quotes"). */
const QUOTE_PRIORITY = ['dueNow', 'recurring', 'amount', 'fixedCharges'];
const quoteRank = (field: string | null): number => {
  const k = field === null ? '' : field.slice(field.lastIndexOf('.') + 1);
  const i = QUOTE_PRIORITY.indexOf(k);
  return i < 0 ? QUOTE_PRIORITY.length : i;
};

function quotesWithPrefix(offer: Offer, prefix: string): QuoteRef[] {
  const qs = quotesForFields(offer, fieldDescriptors(offer).map((d) => d.id).filter((id) => id.startsWith(prefix)));
  return qs.map((q, i) => ({ q, i })).sort((a, b) => quoteRank(a.q.field) - quoteRank(b.q.field) || a.i - b.i).map(({ q }) => q);
}

/**
 * Split refs by the source of the evidence they cite. Only refs that resolve in the registry to a
 * non-user source are page evidence; user reports and unresolvable refs never are.
 */
function bySource(refs: readonly EvidenceRef[], registry?: ReadonlyMap<string, Evidence>): { page: EvidenceRef[]; user: number; unresolved: number } {
  const page: EvidenceRef[] = [];
  let user = 0, unresolved = 0;
  for (const r of refs) {
    const ev = registry?.get(r.evidenceId);
    if (!ev) unresolved++;
    else if (ev.sourceKind === 'user_report' || ev.captureMethod === 'user_report') user++;
    else page.push(r);
  }
  return { page, user, unresolved };
}

/**
 * `registry` tells page evidence from the user's own clarification answers (sourceKind
 * 'user_report'). Without it, no ref can be shown as the page's words.
 */
export function consentReplayView(offer: Offer, registry?: ReadonlyMap<string, Evidence>): ConsentReplayView {
  const on = names(offer.options.map((o) => o.label), 'option');
  const an = names(offer.addOns.map((a) => a.label), 'add-on');
  return {
    options: offer.options.map((o, i) => ({ id: o.id, label: on[i]?.label ?? o.label, name: on[i]?.name ?? '', quotes: quotesWithPrefix(offer, `option:${o.id}.`) })),
    addOns: offer.addOns.map((a, i) => {
      const required = isDeterminate(a.optional) && a.optional.value === false;
      const src = required ? bySource(refsOf(a.optional), registry) : null;
      const requiredBy = !src ? null : src.page.length > 0 ? 'page' : src.user > 0 && src.unresolved === 0 ? 'you' : 'unknown';
      return {
        id: a.id, label: an[i]?.label ?? a.label, name: an[i]?.name ?? '', quotes: quotesWithPrefix(offer, `addon:${a.id}.`),
        required, requiredBy, requiredQuotes: src?.page ?? [],
      };
    }),
    optionsComplete: offer.optionsComplete,
  };
}

/**
 * A stable, exact key for everything the replay view and comparison read: the offer's options and
 * add-ons (labels, facts and their evidence refs), the page's selection, what extraction could not
 * observe, and the source kind of each cited evidence id. It is the canonical JSON itself (bounded
 * by the offer's size limits), so two different bases can never collide. Used as the component key,
 * so a confirmed result never outlives the offer it compared (e.g. after a clarification answer
 * changes an add-on's optional fact without changing offer.id or offer.revision).
 */
export function replayBasis(offer: Offer, registry?: ReadonlyMap<string, Evidence>): string {
  const parts = JSON.stringify([offer.options, offer.addOns]);
  const ids = new Set<string>();
  for (const m of parts.matchAll(/"evidenceId":"(ev_[a-z0-9_-]+)"/g)) if (m[1]) ids.add(m[1]);
  const sources = [...ids].sort().map((id) => `${id}=${registry?.get(id)?.sourceKind ?? '?'}`);
  return JSON.stringify([offer.id, offer.revision, offer.selectedOptionId, offer.optionsComplete, [...offer.unsupported].sort(), parts, sources]);
}

/** Toggle an add-on in a selection (pure; returns a new selection in the offer's add-on order). */
export function toggleAddOn(offer: Offer, sel: ReplaySelection, addOnId: string): ReplaySelection {
  const on = new Set(sel.addOnIds);
  if (on.has(addOnId)) on.delete(addOnId); else on.add(addOnId);
  return { optionId: sel.optionId, addOnIds: offer.addOns.map((a) => a.id).filter((id) => on.has(id)) };
}

/**
 * Compare the consumer's selection with the page's observed selection. Unknown ids in the selection
 * are ignored (only listed options/add-ons can be chosen). A part whose page selection was not
 * observed is described as "could not be read" and keeps the result from being "same". Never
 * computes a score.
 */
export function compareReplay(offer: Offer, sel: ReplaySelection, registry?: ReadonlyMap<string, Evidence>): ReplayComparison {
  const v = consentReplayView(offer, registry);
  const unsupported = new Set(offer.unsupported);
  const optName = (id: string): string => v.options.find((o) => o.id === id)?.name ?? 'an option not listed here';

  const chosenOptionId = sel.optionId !== null && offer.options.some((o) => o.id === sel.optionId) ? sel.optionId : null;
  const pageOptionKnown = offer.options.some((o) => o.id === offer.selectedOptionId) && !unsupported.has(SELECTED_OPTION_NOT_OBSERVED);
  const pageOptionId = pageOptionKnown ? offer.selectedOptionId : null;

  const lines: string[] = [];
  let differs = false;
  let unknown = false;
  const matches: string[] = [];

  // option
  if (offer.options.length > 0) {
    if (!pageOptionKnown) {
      unknown = true;
      lines.push(chosenOptionId === null
        ? 'You didn’t choose an option. The page’s selected option could not be read, so it can’t be compared.'
        : `You chose ${optName(chosenOptionId)}. The page’s selected option could not be read, so it can’t be compared.`);
    } else if (chosenOptionId === null) {
      differs = true;
      lines.push(`You didn’t choose an option; the page had ${optName(offer.selectedOptionId)} selected.`);
    } else if (chosenOptionId !== offer.selectedOptionId) {
      differs = true;
      lines.push(`You chose ${optName(chosenOptionId)}; the page had ${optName(offer.selectedOptionId)} selected.`);
    } else matches.push(`Your option, ${optName(chosenOptionId)}, matches the page’s selected option.`);
  }

  // add-ons, one sentence per add-on that differs or can't be compared
  const chosenAddOnIds = offer.addOns.filter((a) => sel.addOnIds.includes(a.id)).map((a) => a.id);
  const pageAddOns: { id: string; selected: boolean | null }[] = [];
  for (const [i, a] of offer.addOns.entries()) {
    const name = v.addOns[i]?.name ?? '';
    const required = v.addOns[i]?.required === true;
    const ticked = chosenAddOnIds.includes(a.id);
    const known = !unsupported.has(addOnSelectionNotObserved(a.id));
    pageAddOns.push({ id: a.id, selected: known ? a.initiallySelected : null });
    if (!known) {
      unknown = true;
      lines.push(`You ${ticked ? 'ticked' : 'didn’t tick'} ${name}. The page’s selection for it could not be read, so it can’t be compared.`);
    } else if (ticked !== a.initiallySelected) {
      differs = true;
      lines.push(ticked ? `You ticked ${name}; the page had it unticked.` : `You left ${name} unticked; the page had it ticked.`);
    } else if (ticked) matches.push(`You ticked ${name}, matching the page.`);
    if (required && !ticked) {
      // Never "same" with a required add-on left unticked; but only page evidence is "the page says".
      differs = true;
      const by = v.addOns[i]?.requiredBy;
      lines.push(by === 'page' ? `You left ${name} unticked; the page says it is required.`
        : by === 'you' ? `You left ${name} unticked; you said it is required.`
          : `You left ${name} unticked; it is marked as required, but where that came from could not be checked.`);
    }
  }

  const status: ReplayStatus = differs ? 'different' : unknown ? 'not_comparable' : 'same';
  return {
    status, same: status === 'same',
    lines: status === 'same' ? [REPLAY_COPY.same] : [...lines, ...matches],
    chosen: { optionId: chosenOptionId, addOnIds: chosenAddOnIds },
    page: { optionId: pageOptionId, addOnIds: pageAddOns },
  };
}
