/**
 * F14 Consent Replay: pure view model. The consumer picks the option and add-ons again, starting
 * from nothing selected, and the choice is compared with what the page had selected at capture
 * (offer.selectedOptionId and addOns[].initiallySelected). The comparison is a neutral, fixed-template
 * description of the two selections. It never scores, rates or labels the merchant or the consumer,
 * never changes the offer, the price or the terms, and never writes to the merchant page.
 */
import type { Offer } from '@sd/domain';
import { quotesForFields, type QuoteRef } from './view-model.js';
import { fieldDescriptors } from '@sd/engine';

export type ReplayChoice = { id: string; label: string; quotes: QuoteRef[] };

export type ConsentReplayView = {
  options: ReplayChoice[];
  addOns: ReplayChoice[];
  /** False when the capture does not show that every option was read. */
  optionsComplete: boolean;
};

/** The consumer's own selection. Starts empty: nothing is preselected. */
export type ReplaySelection = { optionId: string | null; addOnIds: readonly string[] };
export const EMPTY_SELECTION: ReplaySelection = Object.freeze({ optionId: null, addOnIds: Object.freeze([]) as readonly string[] });

export type ReplayComparison = {
  /** True when both the option and the add-ons match what the page had selected. */
  same: boolean;
  optionSame: boolean;
  addOnsSame: boolean;
  /** Fixed-template sentences: one per part that differs, or the single "same" sentence. */
  lines: string[];
  /** What the consumer chose (recorded in the panel only). */
  chosen: { optionId: string | null; optionLabel: string | null; addOnIds: string[]; addOnLabels: string[] };
  /** What the page had selected when it was read. */
  page: { optionId: string; optionLabel: string; addOnIds: string[]; addOnLabels: string[] };
};

export const REPLAY_COPY = {
  title: 'Choose for yourself',
  intro: 'Nothing is selected here. Pick the option and any add-ons you want, using the page’s own words, then confirm. Your choice is compared with what the page had selected.',
  legendOption: 'Which option do you want?',
  legendAddOns: 'Which add-ons do you want? (optional)',
  noAddOns: 'The page lists no add-ons.',
  incomplete: 'The page may offer more options than were read.',
  confirm: 'Confirm my choice',
  skip: 'Skip this',
  again: 'Choose again',
  reopen: 'Show this again',
  skipped: 'Skipped. Nothing was recorded.',
  needOption: 'Choose one option, or skip this.',
  same: 'Same as what the page had selected.',
  recordedHead: 'Your choice',
  recordedNote: 'Kept in this panel only. It is not saved and nothing is sent.',
  readOnly: 'This doesn’t change the page, the price or the terms. Square Deal never selects anything on the merchant’s page for you.',
  stale: 'The page changed since it was read. Check it again before relying on this comparison.',
} as const;

const joinAnd = (xs: string[]): string =>
  xs.length <= 1 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1] ?? ''}`;

function quotesWithPrefix(offer: Offer, prefix: string): QuoteRef[] {
  return quotesForFields(offer, fieldDescriptors(offer).map((d) => d.id).filter((id) => id.startsWith(prefix)));
}

export function consentReplayView(offer: Offer): ConsentReplayView {
  return {
    options: offer.options.map((o) => ({ id: o.id, label: o.label, quotes: quotesWithPrefix(offer, `option:${o.id}.`) })),
    addOns: offer.addOns.map((a) => ({ id: a.id, label: a.label, quotes: quotesWithPrefix(offer, `addon:${a.id}.`) })),
    optionsComplete: offer.optionsComplete,
  };
}

/** Toggle an add-on in a selection (pure; returns a new selection in the offer's add-on order). */
export function toggleAddOn(offer: Offer, sel: ReplaySelection, addOnId: string): ReplaySelection {
  const on = new Set(sel.addOnIds);
  if (on.has(addOnId)) on.delete(addOnId); else on.add(addOnId);
  return { optionId: sel.optionId, addOnIds: offer.addOns.map((a) => a.id).filter((id) => on.has(id)) };
}

const addOnText = (labels: string[]): string => (labels.length === 0 ? 'no add-ons' : joinAnd(labels));

/**
 * Compare the consumer's selection with the page's selection at capture. Unknown ids in the
 * selection are ignored (only listed options/add-ons can be chosen). Never computes a score.
 */
export function compareReplay(offer: Offer, sel: ReplaySelection): ReplayComparison {
  const optLabel = (id: string | null): string | null => (id === null ? null : offer.options.find((o) => o.id === id)?.label ?? null);
  const chosenOptionId = sel.optionId !== null && offer.options.some((o) => o.id === sel.optionId) ? sel.optionId : null;
  const chosenAddOns = offer.addOns.filter((a) => sel.addOnIds.includes(a.id));
  const pageAddOns = offer.addOns.filter((a) => a.initiallySelected);
  const pageOptionLabel = optLabel(offer.selectedOptionId) ?? 'an option not listed here';
  const chosenOptionLabel = optLabel(chosenOptionId);

  const optionSame = chosenOptionId !== null && chosenOptionId === offer.selectedOptionId;
  const chosenIds = chosenAddOns.map((a) => a.id);
  const pageIds = pageAddOns.map((a) => a.id);
  const addOnsSame = chosenIds.length === pageIds.length && chosenIds.every((id) => pageIds.includes(id));
  const same = optionSame && addOnsSame;

  const lines: string[] = [];
  if (same) lines.push(REPLAY_COPY.same);
  else {
    if (!optionSame) {
      lines.push(chosenOptionLabel === null
        ? `You didn’t choose an option; the page had ${pageOptionLabel} selected.`
        : `You chose ${chosenOptionLabel}; the page had ${pageOptionLabel} selected.`);
    }
    if (!addOnsSame) {
      const chosenText = addOnText(chosenAddOns.map((a) => a.label));
      lines.push(`You chose ${chosenText}; the page had ${addOnText(pageAddOns.map((a) => a.label))} selected.`);
    }
  }
  return {
    same, optionSame, addOnsSame, lines,
    chosen: { optionId: chosenOptionId, optionLabel: chosenOptionLabel, addOnIds: chosenIds, addOnLabels: chosenAddOns.map((a) => a.label) },
    page: { optionId: offer.selectedOptionId, optionLabel: pageOptionLabel, addOnIds: pageIds, addOnLabels: pageAddOns.map((a) => a.label) },
  };
}
