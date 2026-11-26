/**
 * Action contract (F32 "Untick add-on (preview)", ADR-005). The ONLY panel → content command that
 * changes a merchant page, and only on the build-time fictional demo-store origins.
 *
 *   panel → content : `sd.disarm` (DisarmRequestSchema, strict)
 *   content → panel : `sd.actionObserved` (DisarmResultSchema)
 *
 * The request cannot carry intent, money limits, decisions, selectors, URLs or page text: only a
 * single-use random token, the captured revision, the captured controlId and the expected current
 * value. The token is a single-use nonce, NOT a cryptographic binding: the {tab, document} part is
 * enforced by routing (the panel sends with chrome.tabs.sendMessage to frame 0 of one documentId,
 * and only extension pages can message the content script); the content script independently
 * re-checks revision, control identity and state against the live DOM and refuses replays.
 * The modeled total never leaves the panel: the content script reports what it OBSERVED (a fresh
 * read-only capture) and the panel compares.
 */
import { z } from 'zod';
import { CaptureResultSchema } from './capture.js';

/** Validity window of a minted action token (ADR-005). */
export const ACTION_TOKEN_TTL_MS = 30_000;

/** 128-bit random, lowercase hex. */
export const ActionTokenSchema = z.string().regex(/^[0-9a-f]{32}$/);
export const ControlIdSchema = z.string().regex(/^ctl_[a-z0-9_-]{1,48}$/);
export const RevisionSchema = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const RequestIdSchema = z.string().regex(/^req_[a-z0-9]{8,32}$/);

/** untick: checked → unchecked (Disarm). retick: unchecked → checked (Undo of a prior untick). */
export const DisarmOpSchema = z.enum(['untick', 'retick']);
export type DisarmOp = z.infer<typeof DisarmOpSchema>;
export const CheckStateSchema = z.enum(['checked', 'unchecked']);
export type CheckState = z.infer<typeof CheckStateSchema>;

/** The value the control must currently have for `op` to be allowed. */
export const EXPECTED_FOR: Readonly<Record<DisarmOp, CheckState>> = { untick: 'checked', retick: 'unchecked' };
/** The value the control must have after `op`. */
export const TARGET_FOR: Readonly<Record<DisarmOp, CheckState>> = { untick: 'unchecked', retick: 'checked' };

export const DisarmRequestSchema = z.strictObject({
  type: z.literal('sd.disarm'),
  requestId: RequestIdSchema,
  token: ActionTokenSchema,
  op: DisarmOpSchema,
  controlId: ControlIdSchema,
  /** The revision the preview was computed from; the content script recomputes and compares. */
  revision: RevisionSchema,
  expected: CheckStateSchema,
  /** Epoch ms. At most ACTION_TOKEN_TTL_MS after minting. */
  expiresAt: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
}).refine((r) => r.expected === EXPECTED_FOR[r.op], { message: 'expected value does not match op', path: ['expected'] });
export type DisarmRequest = z.infer<typeof DisarmRequestSchema>;

/** Typed refusal reasons. A refusal means NOTHING on the page was touched. */
export const DisarmRefusalSchema = z.enum([
  'token_replayed',       // this token was already used in this document
  'token_expired',        // past expiresAt, or expiresAt further out than the TTL allows
  'not_demo_origin',      // page origin is not a build-time demo-store origin
  'stale_revision',       // the page's current semantic revision differs from the previewed one
  'not_captured',         // this document never captured that control at that revision
  'unknown_control',      // no control with that id on the current page
  'identity_mismatch',    // structural path or label digest differs from capture time
  'ambiguous_control',    // more than one checkbox matches the control's identity/label
  'not_checkbox',         // H supports checkboxes only
  'not_optional',         // no visible evidence that the control is optional
  'mandatory_control',    // required attribute or mandatory/consent wording
  'disabled',
  'unexpected_state',     // current value differs from `expected`
  'unsupported_context',  // form-owned, or inside a link/button/summary/interactive ancestor
  'not_undoable',         // retick of a box this document's Square Deal did not untick
  'unverifiable_label',   // CSS-generated content on label/control/container: text we cannot vouch for
  'page_incomplete',      // the page is not fully readable (truncated capture, shadow roots, frames/objects)
]);
export type DisarmRefusal = z.infer<typeof DisarmRefusalSchema>;

const ResultBase = {
  type: z.literal('sd.actionObserved'),
  requestId: RequestIdSchema,
  token: ActionTokenSchema,
  op: DisarmOpSchema,
  controlId: ControlIdSchema,
};

export const DisarmResultSchema = z.discriminatedUnion('status', [
  z.strictObject({ ...ResultBase, status: z.literal('refused'), reason: DisarmRefusalSchema }),
  z.strictObject({
    ...ResultBase,
    /** The one DOM write happened (checked set, input+change dispatched). Not a claim of success. */
    status: z.literal('performed'),
    /** The control's value observed AFTER the page settled. */
    observedState: CheckStateSchema,
    /** Id of the same element in `after` (null if it is no longer reported). */
    afterControlId: ControlIdSchema.nullable(),
    /** Any OTHER reported control changed value/disabled state between before and after. */
    otherControlsChanged: z.boolean(),
    /**
     * While settling, ANY attribute changed other than the control's own `checked`, or the CSS
     * generated text over the control's row and ancestors changed. (CSSOM edits without a DOM
     * mutation are not observed: an accepted limit, covered by "page text Square Deal can read".)
     */
    outsideAttributesChanged: z.boolean(),
    /**
     * CSS-generated (::before/::after/::marker) text on the box's OWN row, label or description
     * changed during the change (R4-1). The panel never offers Undo then.
     */
    rowPresentationChanged: z.boolean(),
    /**
     * Text, attributes or generated text changed in parts of the page the capture does not read
     * (anything marked [data-sd-demo-controls]: the PAGE can set that attribute, so it is not a
     * trust boundary). Never "Verified" then (R6).
     */
    hiddenAreasChanged: z.boolean(),
    /**
     * The content script's OWN verdict that this untick was clean (box identity unchanged, no
     * hidden-area / row-presentation / attribute / generated-text change, no element added, and
     * every text change limited to amounts or to removing the add-on's own line items). Undo is
     * possible only when this is true AND the panel also verified the result (stricter wins).
     */
    undoEligible: z.boolean(),
    /** Fresh read-only capture after the page settled (same contract and limits as sd.capture). */
    after: CaptureResultSchema,
  }),
]);
export type DisarmResult = z.infer<typeof DisarmResultSchema>;

// ---- shared rules: the panel preview AND the content-script enforcement use exactly these ----
//
// HEURISTIC, NOT PROOF. These rules decide from rendered English text whether a checkbox is
// evidenced as optional. They are deliberately fail-closed (anything ambiguous → refuse), but a
// page can always present information in ways no text rule sees. They gate ONE fictional demo
// control in H; they are not a general "this box is safe to untick" detector.

/**
 * Demo pages = a build-time demo-store origin AND the store path (that origin also serves
 * /studio/ and /preview/). Decided on the RAW URL path (no percent-decoding: "%2F" is never a
 * slash). The path rule is defence in depth only: a same-origin page can rewrite its own path with
 * history.replaceState, so the real boundary is the origin (the store belongs on its own origin).
 */
export const DEMO_STORE_PATH_PREFIX = '/store/';
export function isDemoStorePage(url: string, demoOrigins: readonly string[]): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  return u.origin !== 'null' && demoOrigins.includes(u.origin) && u.pathname.startsWith(DEMO_STORE_PATH_PREFIX);
}

/** NFKC fold (fullwidth → ASCII), apostrophe-likes → "'", invisible format chars dropped, spaces collapsed. */
export function foldText(x: string): string {
  return x.normalize('NFKC').replace(/\p{Cf}/gu, '')
    .replace(/[‘’‛ʼʹʻ′`´＇]/g, "'").replace(/\s+/g, ' ').trim();
}
/** After folding, any non-ASCII LETTER (Cyrillic "о" in "оptional", Greek, …) makes a text unverifiable. */
export const NON_ASCII_LETTER_RE = /[^\P{L}A-Za-z]/u;
export const OPTIONAL_WORD_RE = /\boptional\b/i;
/** Negation anywhere in ANY of the control's texts makes "optional" evidence unusable (fail closed). */
export const NEGATION_RE = /\b(not|no|non|never|nor|cannot|without|neither|unless|except)\b|n't\b|\bnon-/i;
export const MANDATORY_RE = /\b(required|requires|mandatory|compulsory|must|obligatory|i agree|i accept|i consent|i have read|i understand|terms (and|&) conditions|terms of (service|use)|privacy policy)\b/i;
/** Mandatory-LIKE wording: not proof of "mandatory", but it contradicts "optional" → unknown. */
export const MANDATORY_LIKE_RE = /\b(needed|necessary|essential|needs?|keep (it |this )?(ticked|checked|selected)|leave (it |this )?(ticked|checked|selected)|can't (be )?remov\w*|cannot (be )?remov\w*|don't untick|do not untick|included automatically|auto-?added)\b/i;
/** A bare asterisk is the conventional "required" marker. */
export const REQUIRED_MARK_RE = /\*/;

export type OptionalVerdict = 'optional' | 'mandatory' | 'unknown';
/**
 * Decide from visible text only (every text is folded with foldText first).
 *  - `label`: the control's own visible label text.
 *  - `description`: the control's own visible description (content script: aria-describedby
 *    targets; panel preview: the visible snippet right after the label, attributed to the control).
 *  - `attributed`: every other visible text structurally attributed to the control.
 *  - `generated`: CSS-generated (::before/::after/::marker) text around the control.
 * Mandatory wording or a required mark → 'mandatory'. Non-ASCII letters, negation or
 * mandatory-like wording in ANY of these texts → 'unknown'. Otherwise 'optional' only if the
 * label or its own description says so.
 */
export function classifyOptional(t: { label: string; description: readonly string[]; attributed: readonly string[]; generated?: readonly string[] }): OptionalVerdict {
  const label = foldText(t.label);
  const description = t.description.map(foldText);
  const generated = (t.generated ?? []).map(foldText);
  const all = [label, ...description, ...t.attributed.map(foldText), ...generated];
  if (all.some((x) => MANDATORY_RE.test(x)) || REQUIRED_MARK_RE.test(label) || generated.some((x) => REQUIRED_MARK_RE.test(x))) return 'mandatory';
  if (all.some((x) => NON_ASCII_LETTER_RE.test(x))) return 'unknown';
  if (all.some((x) => NEGATION_RE.test(x) || MANDATORY_LIKE_RE.test(x))) return 'unknown';
  return [label, ...description].some((x) => OPTIONAL_WORD_RE.test(x)) ? 'optional' : 'unknown';
}

// ---- removed-line matching (R8): shared by the content-script verdict and the panel check ----

export type LineKind = 'name' | 'amount' | 'filler' | 'other';
/**
 * Align `shorter` as a subsequence of `longer` (greedy, earliest match); the unmatched entries of
 * `longer` are the lines that went away. They are accepted only as ONE contiguous add-on block,
 * matched occurrence by occurrence in document order, each line consumed once:
 *   [name line] then optional [amount-only line] then optional [filler line(s)].
 * Returns every line not consumed by that block, plus every entry of `shorter` that could not be
 * aligned (it appeared or moved). Empty result = the change is exactly one add-on block (or none).
 */
export function unconsumedLines(longer: readonly string[], shorter: readonly string[], kind: (line: string) => LineKind): string[] {
  const removedIdx: number[] = [];
  let j = 0;
  for (let i = 0; i < longer.length; i++) {
    if (j < shorter.length && longer[i] === shorter[j]) j++; else removedIdx.push(i);
  }
  const unmatchedShorter = shorter.slice(j);
  const accepted = new Set<number>();
  const removed = new Set(removedIdx);
  const start = removedIdx[0];
  if (start !== undefined && kind(longer[start] ?? '') === 'name') {
    accepted.add(start);
    let p = start + 1;
    if (removed.has(p) && kind(longer[p] ?? '') === 'amount') { accepted.add(p); p++; }
    while (removed.has(p) && kind(longer[p] ?? '') === 'filler') { accepted.add(p); p++; }
  }
  return [...unmatchedShorter, ...removedIdx.filter((i) => !accepted.has(i)).map((i) => longer[i] ?? '')];
}
