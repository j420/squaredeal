/**
 * Case File local request draft (F37/F20 thin). Plain text built from a fixed template, typed facts,
 * original evidence quotes and dates only — no model, no network. Wording rules:
 *  - consistent (e.g. a disclosed renewal): no claim that anything is wrong; asks for confirmation.
 *  - discrepancy candidate: "doesn't match what I saved"; asks for clarification; never accuses.
 *  - unresolved: asks which plan/purchase the charge relates to.
 *  - never legal assertions, never assurance words.
 * `checkDraftGrounded` is enforced on every draft (ADR-0009). Allowlist, fail closed: every
 * non-empty line must be EXACTLY one of the code-owned template lines, with each slot filled by a
 * whole grounding fact string or a usable label — or a quoted verbatim fact (`"<fact>"`). Anything
 * else (an added sentence, a paraphrase, a reordered clause, an edited amount) is rejected. The
 * older lexical checks (no digit outside a fact, banned words, links) remain as a second layer.
 * Matching whole lines avoids a sentence splitter, which would have to guess around "$9.99" or
 * "e.g.".
 */
import { Temporal, formatMoney, type Instant, type TimePoint } from '@sd/domain';
import { sha256Hex } from './util.js';
import { sanitizeLabel } from './ics.js';
import type { ReceiptRecord } from './receipt.js';
import type { ObservedCharge, Reconciliation } from './reconcile.js';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ymdLabel = (y: number, m: number, d: number, zone: string): string => `${d} ${MON[m - 1]} ${y} (${zone})`;
export function formatDay(i: Instant, zone = 'UTC'): string {
  const z = Temporal.Instant.from(i).toZonedDateTimeISO(zone);
  return ymdLabel(z.year, z.month, z.day, zone);
}
function formatTimePoint(t: TimePoint): string | null {
  if (t.precision === 'instant') return formatDay(t.at, t.zone);
  if (t.zone === null) return null;
  const d = Temporal.PlainDate.from(t.ymd);
  return ymdLabel(d.year, d.month, d.day, t.zone);
}
const quoteText = (q: string): string => sanitizeLabel(q, 300);

/**
 * `strings`: grounding facts (formatted amounts/dates, original quotes) — may ground digits.
 * `labels`: user/merchant display labels — untrusted; never ground anything (review M-3).
 */
export type DraftFacts = { strings: string[]; labels: string[] };
export type RequestDraft = { text: string; facts: DraftFacts; kind: Reconciliation['modelConsistency'] };

export const BANNED_DRAFT_WORDS = /\b(fraud\w*|scam\w*|illegal\w*|unlawful\w*|violat\w*|laws?|legal\w*|statut\w*|chargeback\w*|disputes?|lawsuit|sue|demand\w*|guarantee\w*|safe|verified|wrongdoing|stole\w*|theft|deceptive|must refund)\b/i;

/** A label is usable in a draft only if it carries no digits, links/addresses or banned wording. */
export function labelUsable(label: string): boolean {
  return label.length > 0 && !/\d/.test(label) && !/https?:|www\.|@/.test(label) && !BANNED_DRAFT_WORDS.test(label);
}

/** A template line: fixed text with slots. A `fact` slot takes one whole `facts.strings` entry; `label` one whole label. */
export type DraftLinePart = string | { slot: 'fact' | 'label' };
export type DraftLineTemplate = readonly DraftLinePart[];

const F = { slot: 'fact' } as const;
const L = { slot: 'label' } as const;
const CHARGE_PHRASES: readonly DraftLineTemplate[] = [
  ['a charge of ', F, ' on ', F], ['a charge of ', F, ' (date not recorded)'], ['a charge on ', F, ' (amount not recorded)'], ['a charge (amount and date not recorded)'],
];
/** Every line `buildRequestDraft` can produce. Edit together with buildRequestDraft (tests pin both). */
export const LOCAL_DRAFT_LINES: readonly DraftLineTemplate[] = [
  ['Hello,'],
  ['I am writing about the plan "', L, '" that I bought from ', L, ' on ', F, '.'],
  ['I am writing about the plan I bought from ', L, ' on ', F, '.'],
  ...CHARGE_PHRASES.flatMap((c) => [
    ['I noticed ', ...c, '. It appears to match the terms I saved at purchase.'],
    ['I noticed ', ...c, ". It doesn't match what I saved when I made this purchase."],
    ['I noticed ', ...c, ', and I could not match it to the purchase I saved.'],
  ]),
  ['The terms I saved say:'],
  ['"', F, '"'],
  ['I do not have the original wording of the terms saved.'],
  ['Could you please confirm that this charge relates to the plan "', L, '", and tell me when the next charge is scheduled?'],
  ['Could you please confirm that this charge relates to this plan, and tell me when the next charge is scheduled?'],
  ['Could you please explain what this charge is for and which plan it relates to?'],
  ['Could you please tell me which plan or purchase this charge relates to?'],
  ['Thank you.'],
];

/** Exact match of one line against one template (backtracking over slot fillers; inputs are small). */
function matchLine(line: string, tpl: DraftLineTemplate, facts: DraftFacts, i = 0, k = 0): boolean {
  if (k === tpl.length) return i === line.length;
  const part = tpl[k] as DraftLinePart;
  if (typeof part === 'string') return line.startsWith(part, i) && matchLine(line, tpl, facts, i + part.length, k + 1);
  const pool = part.slot === 'fact' ? facts.strings : facts.labels;
  for (const c of pool) if (c.length > 0 && line.startsWith(c, i) && matchLine(line, tpl, facts, i + c.length, k + 1)) return true;
  return false;
}

const MAX_DRAFT_CHARS = 8000;
const MAX_DRAFT_LINES = 64;

/** A bare host or site name (no spaces, dotted labels), not a display name. */
export function hostLike(label: string): boolean {
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(label.trim());
}

export function checkDraftGrounded(text: string, facts: DraftFacts, lines: readonly DraftLineTemplate[] = LOCAL_DRAFT_LINES): { ok: true } | { ok: false; reason: string } {
  for (const l of facts.labels) if (!labelUsable(l)) return { ok: false, reason: 'unusable label' };
  for (const f of [...facts.strings, ...facts.labels]) if (/[\r\n]/.test(f) || f.length === 0) return { ok: false, reason: 'fact is empty or spans lines' };
  if (text.length > MAX_DRAFT_CHARS) return { ok: false, reason: 'draft too long' };
  if (text.includes('\r')) return { ok: false, reason: 'carriage return in draft' };
  const all = text.split('\n');
  if (all.length > MAX_DRAFT_LINES) return { ok: false, reason: 'too many lines' };
  // Layer 1 (lexical, kept from the first filter): no digit outside a fact, no banned wording, no links.
  const lx = checkDraftLexical(text, facts);
  if (!lx.ok) return lx;
  // Layer 2 (allowlist): every non-empty line is exactly a template line or a quoted saved fact.
  for (const [n, line] of all.entries()) {
    if (line === '') continue;
    if (!lines.some((t) => matchLine(line, t, facts))) return { ok: false, reason: `line ${n + 1} is not a template line or a quoted saved fact` };
  }
  return { ok: true };
}

/**
 * The lexical layer alone: the text left after removing labels and facts of ≥3 characters may
 * contain no digit, no banned wording and no link/address. Necessary, not sufficient (a sentence
 * like "You never disclosed the renewal." passes it); checkDraftGrounded adds the line allowlist.
 */
export function checkDraftLexical(text: string, facts: DraftFacts): { ok: true } | { ok: false; reason: string } {
  let rest = text;
  // Labels are blanked (they ground nothing); then grounding facts of ≥3 characters are removed.
  for (const l of [...facts.labels].sort((a, b) => b.length - a.length)) if (l.length > 0) rest = rest.split(l).join(' ');
  for (const f of [...facts.strings].sort((a, b) => b.length - a.length)) if (f.length >= 3) rest = rest.split(f).join(' ');
  if (/\d/.test(rest)) return { ok: false, reason: 'ungrounded number or date' };
  const banned = BANNED_DRAFT_WORDS.exec(rest);
  if (banned) return { ok: false, reason: `banned wording: ${banned[0]}` };
  if (/https?:|www\.|@/.test(rest)) return { ok: false, reason: 'link or address in template text' };
  return { ok: true };
}

export class DraftGroundingError extends Error {
  constructor(reason: string) { super(`draft rejected: ${reason}`); this.name = 'DraftGroundingError'; }
}

export function buildRequestDraft(receipt: ReceiptRecord, rec: { observed: ObservedCharge; result: Reconciliation }): RequestDraft {
  const zone = receipt.decision.zone;
  // Review M-3: untrusted labels with digits, links or banned wording fall back to neutral wording.
  const m = sanitizeLabel(receipt.merchantLabel, 60), pl = sanitizeLabel(receipt.planLabel, 60);
  // A merchant label is used only when it reads as a display name; a bare site or host name
  // ("shop.example.test", which is what the panel saves today) becomes "this merchant".
  const merchant = labelUsable(m) && !hostLike(m) ? m : 'this merchant';
  const plan = labelUsable(pl) ? pl : null;
  const purchased = formatDay(receipt.purchaseAt, zone);
  const amount = rec.observed.amount ? formatMoney(rec.observed.amount) : null;
  const when = rec.observed.at ? formatTimePoint(rec.observed.at) : null;
  // Original quotes: the matched modeled charges' evidence, else the saved price terms.
  const refs = rec.result.modelConsistency === 'consistent'
    ? rec.result.matched.flatMap((m) => m.refs)
    : (['recurring', 'fixedCharges', 'dueNow'] as const).flatMap((k) => { const f = receipt.terms[k]; return f.kind === 'observed' || f.kind === 'derived' ? f.refs : []; });
  const quotes = [...new Set(refs.map((r) => quoteText(r.quote)).filter((q) => q.length > 0))].slice(0, 3);

  const charge = amount && when ? `a charge of ${amount} on ${when}` : amount ? `a charge of ${amount} (date not recorded)` : when ? `a charge on ${when} (amount not recorded)` : 'a charge (amount and date not recorded)';
  const quoted = quotes.length > 0 ? ['', 'The terms I saved say:', ...quotes.map((q) => `"${q}"`)] : ['', 'I do not have the original wording of the terms saved.'];
  const lines: string[] = ['Hello,', '', plan !== null
    ? `I am writing about the plan "${plan}" that I bought from ${merchant} on ${purchased}.`
    : `I am writing about the plan I bought from ${merchant} on ${purchased}.`, ''];
  if (rec.result.modelConsistency === 'consistent') {
    lines.push(`I noticed ${charge}. It appears to match the terms I saved at purchase.`, ...quoted, '',
      plan !== null
        ? `Could you please confirm that this charge relates to the plan "${plan}", and tell me when the next charge is scheduled?`
        : 'Could you please confirm that this charge relates to this plan, and tell me when the next charge is scheduled?');
  } else if (rec.result.modelConsistency === 'discrepancy') {
    lines.push(`I noticed ${charge}. It doesn't match what I saved when I made this purchase.`, ...quoted, '',
      'Could you please explain what this charge is for and which plan it relates to?');
  } else {
    lines.push(`I noticed ${charge}, and I could not match it to the purchase I saved.`, ...quoted, '',
      'Could you please tell me which plan or purchase this charge relates to?');
  }
  lines.push('', 'Thank you.');
  const text = lines.join('\n');
  const facts: DraftFacts = { strings: [purchased, ...(amount ? [amount] : []), ...(when ? [when] : []), ...quotes], labels: [merchant, ...(plan !== null ? [plan] : [])] };
  const g = checkDraftGrounded(text, facts);
  if (!g.ok) throw new DraftGroundingError(g.reason);
  return { text, facts, kind: rec.result.modelConsistency };
}

/** Approval binds to the exact text: any edit invalidates it and requires re-approval. */
export type DraftApproval = { digest: string };
export async function approveDraft(text: string): Promise<DraftApproval> { return { digest: await sha256Hex(text) }; }
export async function isApprovalCurrent(a: DraftApproval, text: string): Promise<boolean> { return (await sha256Hex(text)) === a.digest; }
