/**
 * F37 Case File — synthetic C3 cloud review (public studio). The pane builds the exact semantic
 * payload from a fixed, FICTIONAL case (no personal data, no page text), shows it verbatim, freezes
 * it with `approveDraft` (SHA-256 over the canonical JSON) and only then allows Send. Any edit to a
 * fact invalidates the approval (`isApprovalCurrent`) and disables Send until approved again.
 * Every returned draft goes through `validateC3Draft` and `checkDraftGrounded` before display;
 * anything ungrounded is shown as rejected with its reasons, never as a draft. Output is
 * copy/export only (clipboard, own-origin blob .txt); nothing is sent to a merchant.
 * With no Firebase config there is no generator and no request is made.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { InferenceOutcome, Instant } from '@sd/domain';
import {
  C3_REVIEW_CASE_FILE, c3Document, c3DraftFacts, checkC3Payload, validateC3Draft, type C3Output, type C3Payload,
} from '@sd/ai-cloud';
import { approveDraft, checkDraftGrounded, isApprovalCurrent, type DraftApproval } from '../../../../packages/records/src/draft.js';
import type { CloudStatus } from './firebase.js';
import { toInstant, type Generator } from './logic.js';

/** Fixed, fictional cases. Every value is invented for this demo; none comes from a real page or person. */
export const SYNTHETIC_CASES: readonly { title: string; payload: C3Payload }[] = [
  {
    title: 'Synthetic: disclosed annual renewal charged as stated (Fictional Fitness Plus)',
    payload: {
      schema: 'sd.c3.payload/1', synthetic: true, caseId: 'syn_fitness_renewal', kind: 'consistent',
      facts: [
        { id: 'f_purchase', role: 'purchase_date', text: '20 Nov 2026 (UTC)' },
        { id: 'f_charge_amount', role: 'charge_amount', text: '$119.88' },
        { id: 'f_charge_date', role: 'charge_date', text: '27 Nov 2026 (UTC)' },
        { id: 'f_saved_amount', role: 'saved_recurring_amount', text: '$119.88' },
        { id: 'f_renewal', role: 'renewal_terms', text: 'renews automatically, disclosed at purchase' },
      ],
      labels: [{ role: 'merchant', text: 'Fictional Fitness Plus' }, { role: 'plan', text: 'annual membership' }],
    },
  },
  {
    title: 'Synthetic: charge differs from the saved amount (Fictional Meal Box)',
    payload: {
      schema: 'sd.c3.payload/1', synthetic: true, caseId: 'syn_mealbox_charge', kind: 'discrepancy',
      facts: [
        { id: 'f_purchase', role: 'purchase_date', text: '2 Nov 2026 (UTC)' },
        { id: 'f_charge_amount', role: 'charge_amount', text: '$34.99' },
        { id: 'f_charge_date', role: 'charge_date', text: '16 Nov 2026 (UTC)' },
        { id: 'f_saved_amount', role: 'saved_recurring_amount', text: '$29.99' },
        { id: 'f_renewal', role: 'renewal_terms', text: 'no renewal terms saved' },
      ],
      labels: [{ role: 'merchant', text: 'Fictional Meal Box' }, { role: 'plan', text: 'introductory offer' }],
    },
  },
];

const FIRST_CASE: C3Payload = SYNTHETIC_CASES[0]?.payload ?? (() => { throw new Error('no synthetic case'); })();

const ROLE_TEXT: Record<C3Payload['facts'][number]['role'], string> = {
  purchase_date: 'Purchase date', charge_amount: 'Charge amount', charge_date: 'Charge date',
  saved_recurring_amount: 'Saved recurring amount', saved_next_charge_date: 'Saved next charge date', renewal_terms: 'Renewal terms',
};
export const TEST_GENERATOR_LABEL = 'Test generator (not a real model)';
export const DRAFT_FILENAME = 'case-file-draft-synthetic.txt';

export type C3Verdict = { ok: true; text: string; cited: string[] } | { ok: false; reasons: string[] };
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

/** Both filters, always: the C3 validator and the records grounding filter (cited facts only). */
export function groundDraft(out: C3Output, payload: C3Payload): C3Verdict {
  const v = validateC3Draft(out, payload);
  const g = checkDraftGrounded(out.draftText, c3DraftFacts(payload, out.citedFactIds));
  const reasons = [...(v.ok ? [] : v.reasons), ...(g.ok ? [] : [`grounding: ${g.reason}`])];
  return reasons.length > 0 ? { ok: false, reasons } : { ok: true, text: out.draftText, cited: [...out.citedFactIds] };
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
    setCandidate((c) => ({ ...c, facts: c.facts.map((f, j) => (j === i ? { ...f, text } : f)) }));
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
              ? <>● Cloud configured · Firebase AI Logic · model <code>{cloud.modelId}</code> (pinned; to be verified). The C3 payload is not in the adapter&apos;s public allowlist, so the adapter is expected to refuse it.</>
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
          <p className="muted">Only these typed fields are sent: dates, amounts, a renewal-terms enum and two display labels. No page text, quotes or free text.</p>
          <ul className="cards" aria-label="Semantic fields">
            {candidate.labels.map((l) => <li key={l.role} className="card">{l.role === 'merchant' ? 'Merchant label' : 'Plan label'}: <strong>{l.text}</strong></li>)}
            <li className="card">Case kind: <strong>{candidate.kind}</strong></li>
            {candidate.facts.map((f, i) => (
              <li key={f.id} className="card">
                <label htmlFor={`cf-fact-${f.id}`}>{ROLE_TEXT[f.role]} <code>{f.id}</code></label><br />
                <input id={`cf-fact-${f.id}`} type="text" value={f.text} disabled={busy} spellCheck={false} autoComplete="off" onChange={(e) => editFact(i, e.target.value)} />
              </li>
            ))}
          </ul>
          {!check.ok ? <p className="fail" role="alert">✗ Payload invalid: <code>{check.reasons.join(', ')}</code>. It cannot be approved or sent.</p> : null}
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
                  <span className="verdict">✗ Draft rejected</span> — it is not shown because it is not grounded in the approved facts.
                  <p className="reason">Reasons: <code>{verdict.reasons.join(', ')}</code></p>
                </div>
              ) : verdict && verdict.ok ? (
                <div className="card ok">
                  <span className="verdict">✓ Draft passed the grounding checks</span>{isTest ? <> ({TEST_GENERATOR_LABEL})</> : null}
                  <p className="muted">Cites: {verdict.cited.map((id) => <code key={id}>{id} </code>)}. A model-written draft is not a merchant statement or legal advice.</p>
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
      <footer className="muted">Synthetic, fictional data only. Copy or download only: nothing is sent to any merchant. Drafts are checked lexically for ungrounded numbers, dates, amounts, legal and accusatory wording; that cannot prove every sentence true.</footer>
    </div>
  );
}
