/**
 * Pure decision logic for the F32 action (ADR-005). No DOM, no clock, no I/O: content/action.ts
 * gathers plain facts from the live page and this module decides whether the ONE allowed change
 * may happen. Unit-tested in apps/extension/test/disarm-guard.test.ts. Wording rules are shared
 * with the panel preview (@sd/domain classifyOptional / isDemoStorePage).
 *
 * The "optional" decision is a fail-closed HEURISTIC over rendered text, generated content and a
 * few attributes — not proof. It gates one fictional demo-store control in H only; the /store/
 * path rule is defence in depth (a same-origin page can rewrite its path), the origin is the boundary.
 */
import { ACTION_TOKEN_TTL_MS, EXPECTED_FOR, isDemoStorePage, type DisarmRefusal, type DisarmRequest, type OptionalVerdict } from '@sd/domain';

/** Allowed clock skew between the panel (minting) and this content script (same browser). */
export const TOKEN_SKEW_MS = 2_000;
export const LEDGER_MAX = 256;

/**
 * Single-use ledger for one document. A token is consumed on FIRST receipt, whatever the outcome,
 * and is never forgotten for the document's lifetime (no pruning: an expired entry could
 * otherwise be replayed with a fresh expiresAt). When full, every further request is refused.
 */
export class TokenLedger {
  #seen = new Set<string>();
  consume(token: string, expiresAt: number, nowMs: number): DisarmRefusal | null {
    if (this.#seen.has(token)) return 'token_replayed';
    if (this.#seen.size >= LEDGER_MAX) return 'token_replayed'; // fail closed
    this.#seen.add(token);
    if (nowMs > expiresAt) return 'token_expired';
    if (expiresAt - nowMs > ACTION_TOKEN_TTL_MS + TOKEN_SKEW_MS) return 'token_expired'; // not mintable by a 30 s policy
    return null;
  }
}

/** Plain facts about the target control, gathered from the live DOM at request time. */
export type TargetFacts = {
  kind: 'checkbox' | 'radio' | 'select';
  pathDigest: string;
  labelDigest: string;
  /**
   * Digest of everything the user saw ABOUT this control: label text, every aria-describedby
   * target's text and every captured snippet attributed to it (sorted).
   */
  contextDigest: string;
  /** Reported checkbox controls on the page whose label text equals this one's (incl. itself). */
  sameLabelCount: number;
  /** Checkbox elements on the page with this exact structural path (incl. itself). */
  samePathCount: number;
  checked: boolean;
  disabled: boolean;
  /** `required` property, aria-required="true", or aria-invalid set (not "false"). */
  required: boolean;
  /** Has a form owner, or sits inside a link/button/summary/role=button|link/contenteditable. */
  unsupportedContext: boolean;
  /** Shared wording verdict over visible label/description/attributed text + CSS-generated text. */
  wording: OptionalVerdict;
  /** CSS ::before/::after content on label (and descendants), control, container or description. */
  generatedContent: 'none' | 'present' | 'unreadable';
};

export type RememberedIdentity = { pathDigest: string; labelDigest: string };

export type DisarmFacts = {
  pageUrl: string;
  demoOrigins: readonly string[];
  currentRevision: string;
  /** Identity of request.controlId remembered from a capture of THIS document at request.revision. */
  remembered: RememberedIdentity | null;
  /** The control with request.controlId in a fresh snapshot, or null. */
  target: TargetFacts | null;
  /**
   * Context digest (label + descriptions + attributed texts) of this very element at the moment
   * this document's Square Deal unticked it, or null if it never did (required for retick).
   */
  untickedContextDigest: string | null;
  /**
   * R6: the page is completely readable now AND its whole readable state (every text node with its
   * visibility, every element's attributes and generated text, every snippet, control states)
   * equals the state recorded right after this document's Square Deal unticked the box.
   */
  stateMatchesUntick: boolean;
  /** R6: the page is completely readable (no truncation, shadow roots, frames, objects or embeds). */
  pageComplete: boolean;
};

/** First failing check, in a fixed order; null = the change may be performed. */
export function evaluateDisarm(req: DisarmRequest, f: DisarmFacts): DisarmRefusal | null {
  if (!isDemoStorePage(f.pageUrl, f.demoOrigins)) return 'not_demo_origin';
  if (f.currentRevision !== req.revision) return 'stale_revision';
  const t = f.target;
  if (!t) return 'unknown_control';
  if (!f.remembered) return 'not_captured';
  if (t.pathDigest !== f.remembered.pathDigest || t.labelDigest !== f.remembered.labelDigest) return 'identity_mismatch';
  if (t.kind !== 'checkbox') return 'not_checkbox';
  if (t.sameLabelCount !== 1 || t.samePathCount !== 1) return 'ambiguous_control';
  if (t.disabled) return 'disabled';
  if (t.unsupportedContext) return 'unsupported_context';
  const current = t.checked ? 'checked' : 'unchecked';
  if (current !== req.expected || current !== EXPECTED_FOR[req.op]) return 'unexpected_state';
  if (req.op === 'retick') {
    // Undo restores what Square Deal itself changed; the page may since call the box "required",
    // so wording checks are skipped — identity, revision and state checks above still apply.
    if (f.untickedContextDigest === null) return 'not_undoable';
    // The page relabelled or re-described the box after our untick (e.g. into a consent box):
    // never re-tick it — Undo restores only the box, with the wording, the user approved.
    // Fail closed: ANY readable change on the page since our untick, or an incompletely readable
    // page, refuses Undo — we cannot know what new meaning the page attached to the box's state.
    if (f.untickedContextDigest !== t.contextDigest || !f.pageComplete || !f.stateMatchesUntick) return 'identity_mismatch';
    return null;
  }
  if (!f.pageComplete) return 'page_incomplete';
  if (t.required || t.wording === 'mandatory') return 'mandatory_control';
  if (t.generatedContent !== 'none') return 'unverifiable_label';
  if (t.wording !== 'optional') return 'not_optional';
  return null;
}
