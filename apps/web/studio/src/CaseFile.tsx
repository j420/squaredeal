/**
 * F37 Case File — synthetic C3 cloud review (public studio). The pane builds the exact semantic
 * payload from a fixed, FICTIONAL case (no personal data, no page text), shows it verbatim, freezes
 * it with `approveDraft` (SHA-256 over the canonical JSON) and only then allows Send. Any edit to a
 * fact invalidates the approval (`isApprovalCurrent`) and disables Send until approved again.
 * The model never writes text: it only picks a code-owned template and points each slot at a fact
 * id. `validateC3Choice` checks the template applies and every slot has a fact of exactly the
 * declared role, then the draft is rendered in code and re-checked by `checkDraftGrounded`.
 * Anything else is shown as rejected with its reasons. Output is
 * copy/export only (clipboard, own-origin blob .txt); nothing is sent to a merchant.
 * With no Firebase config there is no generator and no request is made.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { InferenceOutcome, Instant } from '@sd/domain';
import {
  C3_RENEWAL_TERMS, C3_REVIEW_CASE_FILE, C3_SYNTHETIC_CASES, C3_TEMPLATES, c3Document, c3DraftFacts, checkC3Payload, parseC3Day, validateC3Choice,
  type C3Output, type C3Payload,
} from '@sd/ai-cloud';
import {
  approveDraft, checkDraftGrounded, isApprovalCurrent, type DraftApproval, type DraftLineTemplate,
} from '@sd/records/draft';
import type { CloudStatus } from './firebase.js';
import { toInstant, type Generator } from './logic.js';

/** Fixed, fictional cases (defined beside the C3 schema, which only accepts their labels). */
export const SYNTHETIC_CASES = C3_SYNTHETIC_CASES;

const FIRST_CASE: C3Payload = SYNTHETIC_CASES[0]?.payload ?? (() => { throw new Error('no synthetic case'); })();

const ROLE_TEXT: Record<C3Payload['facts'][number]['role'], string> = {
  purchase_date: 'Purchase date', charge_amount: 'Charge amount', charge_date: 'Charge date',
  saved_recurring_amount: 'Saved recurring amount', saved_next_charge_date: 'Saved next charge date', cancel_request_date: 'Cancellation request date', renewal_terms: 'Renewal terms',
};
type Role = C3Payload['facts'][number]['role'];
const DATE_ROLES: readonly Role[] = ['purchase_date', 'charge_date', 'saved_next_charge_date', 'cancel_request_date'];
const AMOUNT_ROLES: readonly Role[] = ['charge_amount', 'saved_recurring_amount'];
/** The format each field takes, as shown next to it and in its error. */
export function formatHint(role: Role): string {
  if (DATE_ROLES.includes(role)) return 'a day like 20 Nov 2026 (UTC), or 2026-11-20';
  if (AMOUNT_ROLES.includes(role)) return 'an amount like $119.88 or EUR 34.99';
  return 'one of the listed choices';
}
/** Case kinds in plain words (the kind itself is computed, never chosen by the model). */
export const KIND_TEXT: Record<C3Payload['kind'], string> = {
  consistent: 'The charge matches the saved terms (for example, a renewal that was disclosed)',
  discrepancy: 'The charge differs from the saved terms',
  unresolved: 'Not enough information to match the charge to the saved terms',
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/**
 * Accept the ISO form the hint shows ("2026-11-20") for a date field: rewritten to the payload's
 * day format in the zone the field already uses (UTC if none). The rewritten text is what the
 * preview shows and what is approved; impossible dates are still refused by the payload check.
 */
export function normalizeFactInput(role: Role, text: string, previous: string): string {
  const m = /^\s*(\d{4})-(\d{2})-(\d{2})\s*$/.exec(text);
  if (!DATE_ROLES.includes(role) || !m) return text;
  const mon = MONTHS[Number(m[2]) - 1];
  if (!mon) return text;
  const zone = parseC3Day(previous)?.zone ?? 'UTC';
  return `${Number(m[3])} ${mon} ${m[1]} (${zone})`;
}
/** A payload check reason in plain words; the code stays visible (small) for reference. */
export function reasonText(code: string): string {
  const bad = /^bad_format:(.+)$/.exec(code);
  if (bad) {
    const role = bad[1] as Role;
    return `${ROLE_TEXT[role] ?? 'A field'}: not in the expected format. Use ${formatHint(role)}.`;
  }
  switch (code) {
    case 'kind_contradicts_facts': return 'The amounts don’t fit this case: for a matching charge both amounts must be equal; for a differing charge they must differ.';
    case 'kind_not_supported_by_facts': return 'A matching charge needs both the charge amount and the saved recurring amount.';
    case 'mixed_currency': return 'The amounts are in different currencies; this case cannot compare them (nothing is converted).';
    case 'mixed_zones': return 'All dates must use the same time zone.';
    case 'charge_before_purchase': return 'The charge date is before the purchase date.';
    case 'payload_too_large': return 'The case is too large to send.';
    default: return 'The case is not valid.';
  }
}
export const TEST_GENERATOR_LABEL = 'Test generator (not a real model)';
export const DRAFT_FILENAME = 'case-file-draft-synthetic.txt';

export type C3Verdict = { ok: true; templateId: string; text: string; cited: string[] } | { ok: false; reasons: string[] };
export type C3Review = {
  caseId: string; promptId: string; promptVersion: string; receivedAt: Instant;
  outcome: InferenceOutcome<C3Output>;
  verdict: C3Verdict | null;
};
export type Approval = DraftApproval & { json: string };

/**
 * Send the approved payload and validate the reply. Refuses (no generator call) unless the
 * approval digest matches the exact JSON being sent and that JSON is a valid payload.
 */
export async function reviewCaseFile(gen: Generator, approval: Approval, json: string, clock: () => number): Promise<C3Review | { refused: string }> {
  if (approval.json !== json || !(await isApprovalCurrent(approval, json))) return { refused: 'approval_not_current' };
  let parsed: unknown;
  try { parsed = JSON.parse(json); } catch { return { refused: 'payload_not_json' }; }
  const check = checkC3Payload(parsed);
  if (!check.ok || check.json !== json) return { refused: 'payload_invalid' };
  const outcome = await gen.generate<C3Output>(C3_REVIEW_CASE_FILE, c3Document(json, check.payload.caseId));
  const base = { caseId: check.payload.caseId, promptId: C3_REVIEW_CASE_FILE.id, promptVersion: C3_REVIEW_CASE_FILE.version, receivedAt: toInstant(clock()), outcome };
  if (!outcome.ok) return { ...base, verdict: null };
  return { ...base, verdict: groundDraft(outcome.value, check.payload) };
}

/**
 * The C3 template lines for the records grounding filter (ADR-0009): the fixed letter frame and each
 * code-owned template body as one line, slots as facts. Written out here independently of the C3
 * renderer, so a renderer change that adds text fails closed (the draft is rejected).
 */
export const C3_DRAFT_LINES: readonly DraftLineTemplate[] = [
  ['Hello,'],
  ['I am writing about my ', { slot: 'label' }, ' with ', { slot: 'label' }, '.'],
  ...C3_TEMPLATES.map((t) => t.body.map((p) => (typeof p === 'string' ? p : { slot: 'fact' as const }))),
  ['Thank you.'],
];

/** Both filters, always: the C3 validator and the records grounding filter (cited facts only). */
export function groundDraft(out: unknown, payload: C3Payload): C3Verdict {
  const v = validateC3Choice(out, payload);
  if (!v.ok) return v;
  // Belt and braces: the code-rendered text must also pass the records grounding filter.
  const g = checkDraftGrounded(v.text, c3DraftFacts(payload, v.cited), C3_DRAFT_LINES);
  return g.ok ? { ok: true, templateId: v.templateId, text: v.text, cited: v.cited } : { ok: false, reasons: [`grounding: ${g.reason}`] };
}

type Props = {
  cloud: CloudStatus;
  clock: () => number;
  /** TESTS ONLY: a fake generator. main.tsx never passes it; its output is always labelled as a test generator. */
  testGenerator?: Generator;
};

export function CaseFile({ cloud, clock, testGenerator }: Props) {
  const [caseIdx, setCaseIdx] = useState(0);
  const [candidate, setCandidate] = useState<C3Payload>(() => structuredClone(FIRST_CASE));
  const check = useMemo(() => checkC3Payload(candidate), [candidate]);
  const json = check.ok ? check.json : null;
  const [approval, setApproval] = useState<Approval | null>(null);
  const [digestOk, setDigestOk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [review, setReview] = useState<C3Review | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const [copy, setCopy] = useState<'idle' | 'copied' | 'selected'>('idle');
  const [download, setDownload] = useState<string | null>(null);
  const draftRef = useRef<HTMLTextAreaElement>(null);
  const gen: Generator | null = testGenerator ?? (cloud.state === 'ready' ? cloud.model : null);
  const isTest = testGenerator !== undefined;

  // The approval is current only if the exact JSON still matches it, re-checked by digest.
  useEffect(() => {
    let live = true;
    setDigestOk(false);
    if (approval && json !== null && approval.json === json) void isApprovalCurrent(approval, json).then((ok) => { if (live) setDigestOk(ok); });
    return () => { live = false; };
  }, [approval, json]);
  const current = approval !== null && json !== null && approval.json === json && digestOk;

  useEffect(() => () => { if (download) URL.revokeObjectURL(download); }, [download]);

  const clearOutput = () => { setReview(null); setRefused(null); setCopy('idle'); setDownload(null); };
  const pickCase = (i: number) => {
    const c = SYNTHETIC_CASES[i];
    if (!c) return;
    setCaseIdx(i); setCandidate(structuredClone(c.payload)); setApproval(null); clearOutput();
  };
  const editFact = (i: number, text: string) => {
    setCandidate((c) => ({ ...c, facts: c.facts.map((f, j) => (j === i ? { ...f, text: normalizeFactInput(f.role, text, f.text) } : f)) }));
    clearOutput();
  };
  const approve = async () => {
    if (json === null) return;
    const a = await approveDraft(json);
    setApproval({ ...a, json });
  };
  const send = async () => {
    if (!gen || !approval || json === null || !current) return;
    setBusy(true); clearOutput();
    try {
      const r = await reviewCaseFile(gen, approval, json, clock);
      if ('refused' in r) { setRefused(r.refused); return; }
      setReview(r);
      if (r.verdict?.ok) {
        const url = URL.createObjectURL(new Blob([r.verdict.text], { type: 'text/plain;charset=utf-8' }));
        if (url.startsWith(`blob:${self.origin}/`)) setDownload(url); else URL.revokeObjectURL(url);
      }
    } finally { setBusy(false); }
  };
  const copyDraft = () => {
    const text = review?.verdict?.ok ? review.verdict.text : null;
    if (!text) return;
    const fallback = () => { draftRef.current?.focus(); draftRef.current?.select(); setCopy('selected'); };
    const clip = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (clip && typeof clip.writeText === 'function') clip.writeText(text).then(() => setCopy('copied'), fallback);
    else fallback();
  };

  const verdict = review?.verdict ?? null;
  return (
    <div className="studio">
      <header>
        <h1>Case File <span className="muted">— synthetic C3 review</span></h1>
        <p role="status" aria-live="polite" className={`status ${gen ? 'status-ready' : 'status-off'}`}>
          {isTest
            ? <>● {TEST_GENERATOR_LABEL}: replies are hand-written test data, not AI output.</>
            : cloud.state === 'ready'
              ? <>● Cloud configured · Firebase AI Logic · model <code>{cloud.modelId}</code> (pinned; requested id accepted by the backend in a real call, 28 Nov 2026; serving version not reported). The C3 payload is not in the adapter&apos;s public allowlist, so the adapter is expected to refuse it.</>
              : cloud.state === 'not_configured'
                ? <>○ Cloud not configured ({cloud.reason}). No request can be made and no AI output is shown. Approval and checks below are local code.</>
                : <>✗ Cloud initialisation failed ({cloud.reason}). No AI output is shown.</>}
        </p>
      </header>

      <main>
        <section aria-labelledby="cf-case">
          <h2 id="cf-case">1. Synthetic case</h2>
          <fieldset>
            <legend>Fictional case (no personal data)</legend>
            {SYNTHETIC_CASES.map((c, i) => (
              <label key={c.payload.caseId} className="radio"><input type="radio" name="case" checked={i === caseIdx} disabled={busy} onChange={() => pickCase(i)} /> {c.title}</label>
            ))}
          </fieldset>
          <p className="muted">Only these typed fields are sent: dates, amounts, a renewal-terms enum and two fixed fictional labels. No page text, quotes or free text.</p>
          <ul className="cards" aria-label="Semantic fields">
            <li className="card">Merchant (fictional): <strong>{candidate.labels.merchant}</strong></li>
            <li className="card">Plan: <strong>{candidate.labels.plan}</strong></li>
            <li className="card">What the local check found: <strong>{KIND_TEXT[candidate.kind]}</strong></li>
            {candidate.facts.map((f, i) => (
              <li key={f.id} className="card">
                <label htmlFor={`cf-fact-${f.id}`}>{ROLE_TEXT[f.role]}</label>{' '}
                <span className="muted" id={`cf-hint-${f.id}`}>({formatHint(f.role)})</span><br />
                {f.role === 'renewal_terms' ? (
                  <select id={`cf-fact-${f.id}`} className="cf-fact" value={f.text} disabled={busy} aria-describedby={`cf-hint-${f.id}`} onChange={(e) => editFact(i, e.target.value)}>
                    {C3_RENEWAL_TERMS.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                ) : (
                  <input id={`cf-fact-${f.id}`} className="cf-fact" type="text" value={f.text} disabled={busy} spellCheck={false} autoComplete="off" aria-describedby={`cf-hint-${f.id}`} onChange={(e) => editFact(i, e.target.value)} />
                )}
              </li>
            ))}
          </ul>
          {!check.ok ? (
            <div className="fail" role="alert">
              <p>✗ This case can&apos;t be approved or sent yet:</p>
              <ul>{check.reasons.map((r) => <li key={r}>{reasonText(r)} <code className="muted">{r}</code></li>)}</ul>
            </div>
          ) : null}
        </section>

        <section aria-labelledby="cf-payload">
          <h2 id="cf-payload">2. Exact payload</h2>
          <p className="muted">This is exactly the text that would be sent (canonical JSON, keys sorted):</p>
          <p className="note"><code className="digest" aria-label="Exact payload JSON">{json ?? '(invalid payload)'}</code></p>
          <button type="button" disabled={json === null || current || busy} onClick={() => void approve()}>{current ? 'Approved' : approval ? 'Approve again' : 'Approve this payload'}</button>
          <p role="status" className={current ? '' : 'muted'}>
            {current && approval
              ? <>✓ Frozen: SHA-256 <code className="digest">{approval.digest}</code></>
              : approval
                ? <>The payload changed since approval. Approve it again before sending.</>
                : <>Not approved yet. Send stays disabled until you approve this exact payload.</>}
          </p>
        </section>

        <section aria-labelledby="cf-send">
          <h2 id="cf-send">3. Review draft</h2>
          <button type="button" disabled={!gen || !current || busy} onClick={() => void send()}>{busy ? 'Waiting for reply…' : 'Send approved payload (C3)'}</button>
          {!gen ? <p className="muted">Disabled: cloud not configured.</p> : null}
          {refused ? <p className="fail" role="alert">✗ Not sent: <code>{refused}</code>.</p> : null}
          {review ? (
            <>
              <p className="meta">
                {isTest ? <span className="badge">{TEST_GENERATOR_LABEL}</span> : <span className="badge badge-cloud">Cloud</span>}{' '}
                <span>{review.promptId}</span> · <span>prompt {review.promptVersion}</span>
                {!isTest && cloud.state === 'ready' ? <> · <span>model {cloud.modelId} (requested, pinned)</span></> : null} ·{' '}
                <time dateTime={review.receivedAt}>{review.receivedAt.replace('T', ' ').replace('Z', ' UTC')}</time>
                {review.outcome.ok && !isTest ? <> · source <code>{review.outcome.source}</code></> : null}
              </p>
              {!review.outcome.ok ? (
                <p className="fail" role="status">✗ No usable output: <code>{review.outcome.reason}</code> ({review.outcome.detail}). Nothing is shown in its place.</p>
              ) : verdict && !verdict.ok ? (
                <div className="card rejected" role="alert">
                  <span className="verdict">✗ Draft rejected</span> — the reply did not choose a valid template filled with approved facts of the right roles, so no draft is shown.
                  <p className="reason">Reasons: <code>{verdict.reasons.join(', ')}</code></p>
                </div>
              ) : verdict && verdict.ok ? (
                <div className="card ok">
                  <span className="verdict">✓ Template draft rendered by this page</span>{isTest ? <> ({TEST_GENERATOR_LABEL} chose the template)</> : null}
                  <p className="muted">Template <code>{verdict.templateId}</code> · facts: {verdict.cited.map((id) => <code key={id}>{id} </code>)}. The reply only chose the template and fact ids; every word is fixed template text or an approved fact. Not a merchant statement or legal advice.</p>
                  <label htmlFor="cf-draft">Draft (read-only)</label>
                  <textarea id="cf-draft" ref={draftRef} readOnly rows={10} cols={40} value={verdict.text} />
                  <p>
                    <button type="button" onClick={copyDraft}>Copy text</button>{' '}
                    {download ? <a className="button" href={download} download={DRAFT_FILENAME}>Download .txt</a> : null}
                  </p>
                  {copy === 'copied' ? <p role="status">Copied.</p> : copy === 'selected' ? <p role="status">Selected: press Ctrl+C to copy.</p> : null}
                </div>
              ) : null}
            </>
          ) : null}
        </section>
      </main>
      <footer className="muted">Synthetic, fictional data only. Copy or download only: nothing is sent to any merchant. No model-written text is ever shown: drafts are fixed templates filled with approved facts.</footer>
    </div>
  );
}
