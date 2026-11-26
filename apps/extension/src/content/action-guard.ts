/**
 * Pure decision logic for the F32 action (ADR-005). No DOM, no clock, no I/O: content/action.ts
 * gathers plain facts from the live page and this module decides whether the ONE allowed change
 * may happen. Unit-tested in apps/extension/test/disarm-guard.test.ts.
 */
import { ACTION_TOKEN_TTL_MS, EXPECTED_FOR, type DisarmRefusal, type DisarmRequest } from '@sd/domain';

/** Allowed clock skew between the panel (minting) and this content script (same browser). */
export const TOKEN_SKEW_MS = 2_000;
const LEDGER_MAX = 256;

/**
 * Single-use ledger for one document. A token is consumed on FIRST receipt, whatever the outcome,
 * so a refused or failed request can never be retried with the same token.
 */
export class TokenLedger {
  #seen = new Map<string, number>(); // token → expiresAt
  consume(token: string, expiresAt: number, nowMs: number): DisarmRefusal | null {
    for (const [t, exp] of this.#seen) if (exp + TOKEN_SKEW_MS < nowMs) this.#seen.delete(t); // expired ones can never be accepted anyway
    if (this.#seen.has(token)) return 'token_replayed';
    if (this.#seen.size >= LEDGER_MAX) return 'token_replayed'; // fail closed rather than forget a live token
    this.#seen.set(token, expiresAt);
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
  /** Reported checkbox controls on the page whose label text equals this one's (incl. itself). */
  sameLabelCount: number;
  /** Checkbox elements on the page with this exact structural path (incl. itself). */
  samePathCount: number;
  checked: boolean;
  disabled: boolean;
  required: boolean;
  /** Has a form owner, or sits inside a link/button/summary/role=button|link/contenteditable. */
  unsupportedContext: boolean;
  /** Visible label or visible text structurally attributed to the control says "optional". */
  optionalEvidence: boolean;
  /** Label or attributed text uses mandatory/consent wording. */
  mandatoryWording: boolean;
};

export type RememberedIdentity = { pathDigest: string; labelDigest: string };

export type DisarmFacts = {
  pageOrigin: string;
  demoOrigins: readonly string[];
  currentRevision: string;
  /** Identity of request.controlId remembered from a capture of THIS document at request.revision. */
  remembered: RememberedIdentity | null;
  /** The control with request.controlId in a fresh snapshot, or null. */
  target: TargetFacts | null;
  /** This document's Square Deal unticked this very element earlier (required for retick). */
  untickedByUs: boolean;
};

export const OPTIONAL_RE = /\boptional\b/i;
export const NOT_OPTIONAL_RE = /\b(not|non)[\s-]optional\b/i;
export const MANDATORY_RE = /\b(required|mandatory|compulsory|i agree|i accept|i consent|i have read|i understand|terms (and|&) conditions|terms of (service|use)|privacy policy)\b/i;

export function isDemoOrigin(origin: string, demoOrigins: readonly string[]): boolean {
  return origin !== '' && origin !== 'null' && demoOrigins.includes(origin);
}

/** First failing check, in a fixed order; null = the change may be performed. */
export function evaluateDisarm(req: DisarmRequest, f: DisarmFacts): DisarmRefusal | null {
  if (!isDemoOrigin(f.pageOrigin, f.demoOrigins)) return 'not_demo_origin';
  if (f.currentRevision !== req.revision) return 'stale_revision';
  const t = f.target;
  if (!t) return 'unknown_control';
  if (!f.remembered) return 'not_captured';
  if (t.pathDigest !== f.remembered.pathDigest || t.labelDigest !== f.remembered.labelDigest) return 'identity_mismatch';
  if (t.kind !== 'checkbox') return 'not_checkbox';
  if (t.sameLabelCount !== 1 || t.samePathCount !== 1) return 'ambiguous_control';
  if (t.disabled) return 'disabled';
  if (t.required || t.mandatoryWording) return 'mandatory_control';
  if (!t.optionalEvidence) return 'not_optional';
  if (t.unsupportedContext) return 'unsupported_context';
  const current = t.checked ? 'checked' : 'unchecked';
  if (current !== req.expected || current !== EXPECTED_FOR[req.op]) return 'unexpected_state';
  if (req.op === 'retick' && !f.untickedByUs) return 'not_undoable';
  return null;
}
