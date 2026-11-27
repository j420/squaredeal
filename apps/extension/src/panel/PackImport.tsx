/**
 * F21/F23 "Use a pack file": the user picks a policy pack JSON (for example one exported from the
 * public Policy Studio). The file is read in this page's memory only and handed to the controller,
 * which validates it with the shared importer. Nothing is fetched, uploaded or stored: the import
 * lasts until this panel closes. An imported pack is ALWAYS a candidate: its tests are conditional,
 * never definite, and never change the result.
 *
 * The file text is never rendered. Only the validated identity (id, version, digest, merchant,
 * validity) or fixed copy for each machine reason is shown.
 */
import { useId, useRef, useState, type ReactNode } from 'react';
import { MAX_PACK_BYTES } from '@sd/domain';
import type { PackImportOutcome } from './controller.js';

export type PackImportApi = {
  importPackFile(bytes: Uint8Array): Promise<PackImportOutcome>;
  clearImportedPack(): void;
  readonly importedPack: Extract<PackImportOutcome, { ok: true }> | null;
};

type View =
  | { kind: 'idle' }
  | { kind: 'checking'; name: string }
  | { kind: 'invalid'; name: string; reasons: string[] }
  | { kind: 'accepted'; name: string; pack: Extract<PackImportOutcome, { ok: true }> };

/** Fixed, plain copy for each importer reason (prefix-matched; never file text). */
export function importReasonText(reason: string): string {
  if (reason === 'oversize') return `the file is larger than ${MAX_PACK_BYTES / 1024} KB`;
  if (reason === 'empty_file') return 'the file is empty';
  if (reason === 'invalid_utf8' || reason === 'json_parse' || reason === 'not_an_object' || reason === 'not_bytes') return 'the file is not a pack (not valid JSON text)';
  if (reason.startsWith('forbidden_key:')) return 'the file contains a key that is not allowed';
  if (reason === 'unknown_schema_version') return 'the pack format version is not supported';
  if (reason === 'schema:version') return 'the pack version is not in the form 1.2.3';
  if (reason.startsWith('schema:')) return 'the file does not match the pack format';
  if (reason === 'digest_mismatch') return 'the pack’s digest does not match its content (it was changed after it was built)';
  if (reason === 'non_canonical_value') return 'the pack contains a value that cannot be checked';
  if (reason === 'scope:stale') return 'the pack is out of date (its “valid until” date has passed)';
  if (reason === 'scope:not_yet_valid' || reason === 'scope:observed_in_future' || reason === 'createdWith:generated_in_future') return 'the pack is dated in the future';
  if (reason === 'scope:validTo_required' || reason === 'scope:validity_too_long' || reason === 'scope:inverted_validity') return 'the pack does not state a valid period of at most one year';
  if (/:quote_|:offset_mismatch|:unknown_evidence_id|:text_digest_mismatch/.test(reason)) return 'a quoted passage is not found exactly in the pack’s own source text';
  if (/:prose_forbidden_content|packId:claims_status|:developer_authored_claims_cloud_output/.test(reason)) return 'the pack’s wording makes a claim it is not allowed to make';
  if (reason === 'superseded') return 'another file was chosen';
  return 'the pack failed a validation check';
}

const short = (digest: string): string => `${digest.slice(0, 15)}…${digest.slice(-8)}`;
const day = (at: string | null): string => (at ? at.slice(0, 10) : 'not stated');

export function PackImport({ api, applied, onChange }: { api: PackImportApi; applied: boolean | null; onChange?: () => void }): ReactNode {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<View>(() => (api.importedPack ? { kind: 'accepted', name: 'imported file', pack: api.importedPack } : { kind: 'idle' }));
  const seq = useRef(0);

  const onPick = (file: File | undefined): void => {
    if (!file) return;
    const n = ++seq.current;
    const name = file.name.slice(0, 80);
    // Size first, before reading anything (the importer checks again on the bytes).
    if (file.size > MAX_PACK_BYTES) { setView({ kind: 'invalid', name, reasons: ['oversize'] }); return; }
    if (file.size === 0) { setView({ kind: 'invalid', name, reasons: ['empty_file'] }); return; }
    setView({ kind: 'checking', name });
    void file.arrayBuffer().then(
      (buf) => api.importPackFile(new Uint8Array(buf)),
      (): PackImportOutcome => ({ ok: false, reasons: ['not_bytes'] }),
    ).then((out) => {
      if (n !== seq.current) return;
      setView(out.ok ? { kind: 'accepted', name, pack: out } : { kind: 'invalid', name, reasons: out.reasons });
      if (out.ok) onChange?.();
    });
  };

  return (
    <section className="sd-card sd-pack-import" aria-labelledby={`${id}-h`} data-testid="pack-import">
      <h2 className="sd-card__title" id={`${id}-h`}>Use a pack file</h2>
      <p className="sd-muted">
        A pack adds extra cancellation tests written from a merchant&rsquo;s public terms (for example one exported from the Policy Studio).
        The file is checked on this device and kept in this panel&rsquo;s memory only. Nothing is uploaded or saved. An imported pack is a candidate,
        not reviewed: its tests are conditional and never change the result.
      </p>
      <div className="sd-field">
        <label htmlFor={`${id}-f`}>Pack file (JSON, up to {MAX_PACK_BYTES / 1024} KB)</label>
        <input ref={input} id={`${id}-f`} type="file" accept="application/json,.json" onChange={(e) => { onPick(e.currentTarget.files?.[0]); e.currentTarget.value = ''; }} />
      </div>
      <div role="status" aria-live="polite" data-testid="pack-import-status">
        {view.kind === 'checking' ? <p>Checking {view.name}…</p> : null}
        {view.kind === 'invalid' ? (
          <>
            <p><strong>Not used:</strong> {view.name} failed the checks. Nothing changed.</p>
            <ul className="sd-list">
              {[...new Set(view.reasons.map(importReasonText))].map((t) => <li key={t}>{t}</li>)}
            </ul>
            <p className="sd-muted">Codes: <code>{view.reasons.join(', ')}</code></p>
          </>
        ) : null}
        {view.kind === 'accepted' ? (
          <>
            <p><strong>Using imported pack (candidate, not reviewed):</strong> {view.pack.packId} v{view.pack.version}</p>
            <dl className="sd-pack-import__id">
              <dt>Digest</dt><dd><code title={view.pack.digest}>{short(view.pack.digest)}</code></dd>
              <dt>For merchant</dt><dd><code>{view.pack.merchantKey}</code></dd>
              <dt>Built</dt><dd>{day(view.pack.builtAt)}</dd>
              <dt>Valid until</dt><dd>{day(view.pack.validTo)}</dd>
              <dt>Kept</dt><dd>in this panel&rsquo;s memory only, until it closes</dd>
            </dl>
            {view.pack.ignoredReviewState ? <p>The file says it is &ldquo;{view.pack.ignoredReviewState}&rdquo;. That is ignored: only a pack reviewed and bundled with Square Deal can be reviewed.</p> : null}
            {applied === false ? <p className="sd-muted">Not used on this page: it is for a different merchant, plan or region.</p> : null}
            <button type="button" className="sd-button sd-button--secondary" onClick={() => { seq.current++; api.clearImportedPack(); setView({ kind: 'idle' }); onChange?.(); }}>Stop using this pack</button>
          </>
        ) : null}
      </div>
    </section>
  );
}
