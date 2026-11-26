/**
 * F32 "Untick add-on (preview)" — pure panel-side model. No DOM, no chrome.*, no network.
 *
 *  planDisarm(capture)   decides what the panel may offer for a capture:
 *     - not a build-time demo-store origin → guidance only ("You can untick X yourself");
 *     - demo store → at most ONE candidate: a reported checkbox that is checked, enabled, has a
 *       visible label with exactly one USD amount, visible "optional" evidence attributed to it,
 *       no mandatory/consent wording, and a page with exactly one visible "Due today" total.
 *       The modeled new total is exact integer cents: total − amount (untick) / + amount (retick).
 *  verifyObserved(...)   compares the content script's fresh capture with the modeled total, to the
 *                        cent, plus the observed control value and "nothing else changed".
 *
 * Everything shown is derived from the capture (visible page text), never from a model.
 */
import { formatMoney, minorOf, money, parseAmountEnUS, type CaptureResult, type DisarmOp, type DisarmRefusal, type DisarmResult, type Money } from '@sd/domain';

const AMOUNT_RE = /(?:US\$|\$|USD\s?)\d[\d,]*(?:\.\d+)?/g;
const OPTIONAL_RE = /\boptional\b/i;
const NOT_OPTIONAL_RE = /\b(not|non)[\s-]optional\b/i;
const MANDATORY_RE = /\b(required|mandatory|compulsory|i agree|i accept|i consent|i have read|i understand|terms (and|&) conditions|terms of (service|use)|privacy policy)\b/i;
const TOTAL_LABEL_RE = /^(due today|total due today|amount due today|total due|you pay today|pay today|today's total|total today)\b/i;

/** Exactly one USD amount in `text`, else null. */
export function singleAmount(text: string): Money | null {
  const hits = text.match(AMOUNT_RE) ?? [];
  if (hits.length !== 1 || !hits[0]) return null;
  return parseAmountEnUS(hits[0], 'USD');
}

/** The page's one visible "due today" total, from a single snippet or a label + amount pair. */
export function dueTodayTotal(c: CaptureResult): { amount: Money; evidenceIds: string[] } | null {
  const vis = c.snippets.filter((s) => s.visibility === 'visible').sort((a, b) => a.order - b.order);
  const found: { amount: Money; evidenceIds: string[] }[] = [];
  vis.forEach((s, i) => {
    if (!TOTAL_LABEL_RE.test(s.text)) return;
    const own = singleAmount(s.text);
    if (own) { found.push({ amount: own, evidenceIds: [s.evidenceId] }); return; }
    if ((s.text.match(AMOUNT_RE) ?? []).length > 0) return; // several amounts: ambiguous
    const next = vis[i + 1];
    if (next && next.order === s.order + 1 && /^\s*(US\$|\$|USD\s?)\d[\d,]*(\.\d+)?\s*$/.test(next.text)) {
      const a = singleAmount(next.text);
      if (a) found.push({ amount: a, evidenceIds: [s.evidenceId, next.evidenceId] });
    }
  });
  return found.length === 1 ? found[0] ?? null : null;
}

export function originOfUrl(sanitizedUrl: string): string | null {
  try { const u = new URL(sanitizedUrl); return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null; } catch { return null; }
}

export type DisarmCandidate = {
  controlId: string; revision: string; label: string; amount: Money; totalBefore: Money; totalAfter: Money;
};
export type DisarmPlan =
  | { kind: 'none' }
  | { kind: 'guidance'; labels: string[] }
  | { kind: 'unsupported'; reason: 'several_addons' | 'no_total' | 'no_amount' }
  | { kind: 'candidate'; candidate: DisarmCandidate };

type Checked = { controlId: string; label: string };

function checkedOptionalBoxes(c: CaptureResult): Checked[] {
  const byId = new Map(c.snippets.map((s) => [s.evidenceId, s]));
  const out: Checked[] = [];
  for (const ctl of c.controls) {
    if (ctl.kind !== 'checkbox' || ctl.state !== 'checked' || ctl.disabled) continue;
    const label = byId.get(ctl.labelEvidenceId);
    if (!label || label.visibility !== 'visible') continue;
    const attributed = c.snippets.filter((s) => s.visibility === 'visible' && (s.controlId === ctl.controlId || s.evidenceId === label.evidenceId));
    if (!attributed.some((s) => OPTIONAL_RE.test(s.text) && !NOT_OPTIONAL_RE.test(s.text))) continue;
    if (attributed.some((s) => MANDATORY_RE.test(s.text))) continue;
    out.push({ controlId: ctl.controlId, label: label.text });
  }
  return out;
}

export function planDisarm(c: CaptureResult, demoOrigins: readonly string[]): DisarmPlan {
  const boxes = checkedOptionalBoxes(c);
  if (boxes.length === 0) return { kind: 'none' };
  const origin = originOfUrl(c.sanitizedUrl);
  if (!origin || !demoOrigins.includes(origin)) return { kind: 'guidance', labels: boxes.map((b) => b.label) };
  if (boxes.length !== 1 || !boxes[0]) return { kind: 'unsupported', reason: 'several_addons' };
  const box = boxes[0];
  const amount = singleAmount(box.label);
  if (!amount) return { kind: 'unsupported', reason: 'no_amount' };
  const total = dueTodayTotal(c);
  if (!total) return { kind: 'unsupported', reason: 'no_total' };
  const after = minorOf(total.amount) - minorOf(amount);
  if (after < 0n) return { kind: 'unsupported', reason: 'no_total' };
  return {
    kind: 'candidate',
    candidate: { controlId: box.controlId, revision: c.revision, label: box.label, amount, totalBefore: total.amount, totalAfter: money('USD', after) },
  };
}

/** Modeled totals for an op on a candidate (retick is the exact inverse of untick). */
export function modeled(c: DisarmCandidate, op: DisarmOp): { from: Money; to: Money } {
  return op === 'untick' ? { from: c.totalBefore, to: c.totalAfter } : { from: c.totalAfter, to: c.totalBefore };
}

export type Verification =
  | { kind: 'verified'; observedTotal: Money; afterControlId: string; after: CaptureResult }
  | { kind: 'mismatch'; observedTotal: Money | null; why: 'value_unchanged' | 'total_differs' | 'total_unreadable' | 'other_controls_changed' | 'control_lost' | 'revision_unchanged' };

/** Exact-cents comparison of what the page shows AFTER the change with the modeled total. */
export function verifyObserved(c: DisarmCandidate, op: DisarmOp, r: Extract<DisarmResult, { status: 'performed' }>): Verification {
  const observed = dueTodayTotal(r.after)?.amount ?? null;
  const want = op === 'untick' ? 'unchecked' : 'checked';
  if (r.observedState !== want) return { kind: 'mismatch', observedTotal: observed, why: 'value_unchanged' };
  if (r.otherControlsChanged) return { kind: 'mismatch', observedTotal: observed, why: 'other_controls_changed' };
  if (!r.afterControlId) return { kind: 'mismatch', observedTotal: observed, why: 'control_lost' };
  if (r.after.revision === c.revision && op === 'untick') return { kind: 'mismatch', observedTotal: observed, why: 'revision_unchanged' };
  const afterCtl = r.after.controls.find((x) => x.controlId === r.afterControlId);
  if (!afterCtl || afterCtl.state !== want) return { kind: 'mismatch', observedTotal: observed, why: 'value_unchanged' };
  if (!observed) return { kind: 'mismatch', observedTotal: null, why: 'total_unreadable' };
  const target = modeled(c, op).to;
  if (observed.currency !== target.currency || observed.minor !== target.minor) return { kind: 'mismatch', observedTotal: observed, why: 'total_differs' };
  return { kind: 'verified', observedTotal: observed, afterControlId: r.afterControlId, after: r.after };
}

/** Fixed user-facing copy per typed refusal (never page text or browser error strings). */
export const REFUSAL_COPY: Readonly<Record<DisarmRefusal | 'token_unknown_or_used' | 'no_response' | 'invalid_response' | 'stale_panel', string>> = {
  token_replayed: 'This approval was already used. Nothing was changed.',
  token_unknown_or_used: 'This approval was already used. Nothing was changed.',
  token_expired: 'This approval expired (it lasts 30 seconds). Nothing was changed.',
  not_demo_origin: 'Square Deal only changes boxes on its fictional demo store. Nothing was changed.',
  stale_revision: 'The page changed since it was checked, so nothing was changed. Check the page again.',
  stale_panel: 'The page changed since it was checked, so nothing was changed. Check the page again.',
  not_captured: 'Square Deal hasn’t read this exact page yet. Check the page again. Nothing was changed.',
  unknown_control: 'That box isn’t on the page any more. Nothing was changed.',
  identity_mismatch: 'That box no longer looks like the one Square Deal read. Nothing was changed.',
  ambiguous_control: 'More than one box matches, so Square Deal won’t guess. Nothing was changed.',
  not_checkbox: 'Only simple checkboxes are supported. Nothing was changed.',
  not_optional: 'The page doesn’t say this box is optional. Nothing was changed.',
  mandatory_control: 'This box looks required, so Square Deal won’t change it. Nothing was changed.',
  disabled: 'That box is disabled on the page. Nothing was changed.',
  unexpected_state: 'That box isn’t in the state Square Deal expected. Nothing was changed.',
  unsupported_context: 'That box sits inside a form or button Square Deal won’t touch. Nothing was changed.',
  not_undoable: 'Square Deal can only undo a box it unticked itself. Nothing was changed.',
  no_response: 'The page didn’t answer. Nothing was confirmed as changed — look at the page.',
  invalid_response: 'The page reply wasn’t in the expected format, so it was ignored. Look at the page to see its state.',
};

export const fmt = (m: Money): string => formatMoney(m);
