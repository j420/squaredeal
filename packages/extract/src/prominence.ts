/**
 * F41 Disclosure Score — MEASURED-ONLY slice (E). Pure: no DOM, network, model, clock or storage.
 *
 * Given two captured snippets (a "headline" term and a "subordinate" term, e.g. the amount due today
 * and the renewal price), report how each was presented, component by component, from the style
 * metrics the read-only capture measured (Snippet.metrics). Every component has an explicit
 * unknown state: a missing metric is never treated as 0 or as "fine".
 *
 * There is deliberately NO single score, grade or verdict. This is a heuristic measurement of
 * presentation, not a judgement of fairness, intent or legality. The rubric is documented in
 * docs/prominence-rubric.md. Declared font weight and family are their own components and never change
 * the size ratio. The N6 cropped-image (vision) verdict of F41 is NOT implemented here.
 */
import type { MetricColor, Offer, Snippet } from '@sd/domain';

export type Tri = 'yes' | 'no' | 'unknown';

export type ProminenceSide = {
  evidenceId: string;
  quote: string;
  /** The capture's own visibility verdict for the snippet ('suspicious' = not confirmed perceivable). */
  visibility: Snippet['visibility'];
  fontPx: number | null;
  /** Declared (computed) numeric font-weight; null = not measured. Never folded into the size ratio. */
  fontWeight: number | null;
  /** Declared (computed) font-family list; null = not measured. Which installed font was drawn is not known. */
  fontFamily: string | null;
  /**
   * WCAG 2.x contrast ratio of the page's STYLED text and background colours, truncated to 2 dp;
   * null = unknown. Not a pixel measurement: what is drawn on screen may differ.
   */
  contrast: number | null;
  /** Effective opacity 0..1; null = unknown. Contrast does NOT include it (reported separately). */
  opacity: number | null;
  inInitialViewport: Tri;
};

export type SizeComponent = { kind: 'known'; headlinePx: number; subordinatePx: number; ratio: number } | { kind: 'unknown'; missing: ('headline' | 'subordinate')[] };
/** Declared font weights (CSS 1..1000), reported next to the size ratio and never combined with it. */
export type WeightComponent = { kind: 'known'; headline: number; subordinate: number } | { kind: 'unknown'; missing: ('headline' | 'subordinate')[] };
/** Declared font-family lists; `same` = identical lists (not a claim about which font was drawn). */
export type FamilyComponent = { kind: 'known'; same: boolean; headline: string; subordinate: string } | { kind: 'unknown'; missing: ('headline' | 'subordinate')[] };
export type DistanceComponent =
  | { kind: 'known'; px: number; direction: 'below' | 'above' | 'overlapping' }
  | { kind: 'unknown'; missing: ('headline' | 'subordinate')[] };

export type ProminenceComparison = {
  ok: true;
  headline: ProminenceSide;
  subordinate: ProminenceSide;
  /** subordinate font size ÷ headline font size (2 dp). */
  size: SizeComponent;
  /** Declared font weight of each text: its own component, the size ratio does not include it. */
  weight: WeightComponent;
  /** Declared font-family list of each text: its own component. */
  family: FamilyComponent;
  /** Vertical gap in CSS px between the two text boxes (document coordinates). */
  distance: DistanceComponent;
};
export type ProminenceUnavailable = { ok: false; reason: 'missing_evidence' | 'same_evidence' };
export type ProminenceResult = ProminenceComparison | ProminenceUnavailable;

const round2 = (v: number): number => Math.round(v * 100) / 100;
/**
 * Contrast is TRUNCATED to 2 dp (never rounded up): 4.4995 shows as 4.49, not as the 4.5:1 AA
 * reference. No epsilon (review round 6): a float artefact can only err LOW, the safe direction.
 */
export const trunc2 = (v: number): number => Math.floor(v * 100) / 100;

/** WCAG 2.x relative luminance of an opaque 8-bit sRGB colour. */
export function relativeLuminance(c: MetricColor): number {
  const ch = (v: number): number => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
}
/** WCAG 2.x contrast ratio (1..21), unrounded. */
export function wcagContrast(a: MetricColor, b: MetricColor): number {
  const x = relativeLuminance(a), y = relativeLuminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

function side(s: Snippet): ProminenceSide {
  const m = s.metrics;
  return {
    evidenceId: s.evidenceId,
    quote: s.text,
    visibility: s.visibility,
    fontPx: m?.fontPx ?? null,
    fontWeight: m?.fontWeight ?? null,
    fontFamily: m?.fontFamily ?? null,
    contrast: m?.color && m.background ? trunc2(wcagContrast(m.color, m.background)) : null,
    opacity: m?.opacity ?? null,
    inInitialViewport: m?.inInitialViewport === undefined ? 'unknown' : m.inInitialViewport ? 'yes' : 'no',
  };
}

/** Compare the presentation of two captured snippets. Pure and deterministic. */
export function compareProminence(snippets: readonly Snippet[], headlineId: string, subordinateId: string): ProminenceResult {
  if (headlineId === subordinateId) return { ok: false, reason: 'same_evidence' };
  const h = snippets.find((s) => s.evidenceId === headlineId);
  const u = snippets.find((s) => s.evidenceId === subordinateId);
  if (!h || !u) return { ok: false, reason: 'missing_evidence' };
  const hs = side(h), us = side(u);

  let size: SizeComponent;
  if (hs.fontPx !== null && us.fontPx !== null) size = { kind: 'known', headlinePx: hs.fontPx, subordinatePx: us.fontPx, ratio: round2(us.fontPx / hs.fontPx) };
  else size = { kind: 'unknown', missing: [...(hs.fontPx === null ? ['headline' as const] : []), ...(us.fontPx === null ? ['subordinate' as const] : [])] };

  let distance: DistanceComponent;
  const hb = h.metrics?.box, ub = u.metrics?.box;
  if (hb && ub) {
    const hBottom = hb.top + hb.height, uBottom = ub.top + ub.height;
    if (ub.top >= hBottom) distance = { kind: 'known', px: ub.top - hBottom, direction: 'below' };
    else if (uBottom <= hb.top) distance = { kind: 'known', px: hb.top - uBottom, direction: 'above' };
    else distance = { kind: 'known', px: 0, direction: 'overlapping' };
  } else distance = { kind: 'unknown', missing: [...(hb ? [] : ['headline' as const]), ...(ub ? [] : ['subordinate' as const])] };

  const missing = (k: 'fontWeight' | 'fontFamily'): ('headline' | 'subordinate')[] =>
    [...(hs[k] === null ? ['headline' as const] : []), ...(us[k] === null ? ['subordinate' as const] : [])];
  const weight: WeightComponent = hs.fontWeight !== null && us.fontWeight !== null
    ? { kind: 'known', headline: hs.fontWeight, subordinate: us.fontWeight } : { kind: 'unknown', missing: missing('fontWeight') };
  const family: FamilyComponent = hs.fontFamily !== null && us.fontFamily !== null
    ? { kind: 'known', same: hs.fontFamily === us.fontFamily, headline: hs.fontFamily, subordinate: us.fontFamily } : { kind: 'unknown', missing: missing('fontFamily') };

  return { ok: true, headline: hs, subordinate: us, size, weight, family, distance };
}

export type ProminencePair = { ok: true; headlineId: string; subordinateId: string } | { ok: false; reason: 'no_headline' | 'no_renewal' | 'same_evidence' };

/**
 * The matched pair F41 compares for an offer: the selected option's amount due today (headline)
 * and its open-ended recurring (renewal) price (subordinate), each from the FIRST evidence ref of
 * an observed/derived fact. Unknown, conflicting, alternative or not-applicable facts give no pair.
 */
export function prominencePair(offer: Offer): ProminencePair {
  const opt = offer.options.find((o) => o.id === offer.selectedOptionId);
  if (!opt) return { ok: false, reason: 'no_headline' };
  const ref = (f: Offer['options'][number]['dueNow'] | Offer['options'][number]['recurring']): string | null =>
    (f.kind === 'observed' || f.kind === 'derived') ? f.refs[0]?.evidenceId ?? null : null;
  const headlineId = ref(opt.dueNow);
  if (!headlineId) return { ok: false, reason: 'no_headline' };
  const subordinateId = ref(opt.recurring);
  if (!subordinateId) return { ok: false, reason: 'no_renewal' };
  if (headlineId === subordinateId) return { ok: false, reason: 'same_evidence' };
  return { ok: true, headlineId, subordinateId };
}
