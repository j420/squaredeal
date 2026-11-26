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
    /** Fresh read-only capture after the page settled (same contract and limits as sd.capture). */
    after: CaptureResultSchema,
  }),
]);
export type DisarmResult = z.infer<typeof DisarmResultSchema>;

// ---- shared rules: the panel preview AND the content-script enforcement use exactly these ----

/** Demo pages = a build-time demo-store origin AND the store path (that origin also serves /studio/ and /preview/). */
export const DEMO_STORE_PATH_PREFIX = '/store/';
export function isDemoStorePage(url: string, demoOrigins: readonly string[]): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  return u.origin !== 'null' && demoOrigins.includes(u.origin) && u.pathname.startsWith(DEMO_STORE_PATH_PREFIX);
}

export const OPTIONAL_WORD_RE = /\boptional\b/i;
/** Any negation in a text that also says "optional" makes that evidence unusable (fail closed). */
export const NEGATION_RE = /\b(not|no|non|never|nor|cannot|without)\b|n['’]t\b|\bnon-/i;
export const MANDATORY_RE = /\b(required|requires|mandatory|compulsory|must|obligatory|i agree|i accept|i consent|i have read|i understand|terms (and|&) conditions|terms of (service|use)|privacy policy)\b/i;
/** A bare asterisk is the conventional "required" marker. */
export const REQUIRED_MARK_RE = /\*/;

export type OptionalVerdict = 'optional' | 'mandatory' | 'unknown';
/**
 * Decide from visible text only.
 *  - `label`: the control's own visible label text.
 *  - `description`: the control's own visible description (content script: aria-describedby
 *    targets; panel preview: the visible snippet right after the label, attributed to the control).
 *  - `attributed`: every other visible text structurally attributed to the control.
 *  - `generated`: CSS-generated (::before/::after) text on label/control/container/description.
 * Mandatory wording or a required mark → 'mandatory'. "optional" together with ANY negation in
 * the same text → 'unknown'. Otherwise 'optional' only if the label or its own description says so.
 */
export function classifyOptional(t: { label: string; description: readonly string[]; attributed: readonly string[]; generated?: readonly string[] }): OptionalVerdict {
  const generated = t.generated ?? [];
  const all = [t.label, ...t.description, ...t.attributed, ...generated];
  if (all.some((x) => MANDATORY_RE.test(x)) || REQUIRED_MARK_RE.test(t.label) || generated.some((x) => REQUIRED_MARK_RE.test(x))) return 'mandatory';
  if (all.some((x) => OPTIONAL_WORD_RE.test(x) && NEGATION_RE.test(x))) return 'unknown';
  return [t.label, ...t.description].some((x) => OPTIONAL_WORD_RE.test(x)) ? 'optional' : 'unknown';
}
