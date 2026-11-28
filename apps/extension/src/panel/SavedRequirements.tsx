/**
 * F11 "Saved requirements" (E persistent scope; shown only when encrypted records persistence is on —
 * OFF in every release build until the owner's G4 verification; TEST build: `?sdPersistRecords=1`).
 *
 *  - Saving is a separate, explicit step after the requirements were confirmed for a check; each
 *    save is a new encrypted revision (@sd/records openProfileStore), listed as a history.
 *  - "Use my saved requirements for this check" only PRE-FILLS the form (per-purchase override):
 *    the user still reviews and confirms, may change anything for this check, and that never changes
 *    what is saved.
 *  - An unreadable history is never used; the user can delete it. Delete is two-click and
 *    crypto-erases the key and data (the database is deleted), then a fresh empty store is opened.
 * Nothing here is sent anywhere.
 */
import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import type { Instant, Intent } from '@sd/domain';
import { TimeText, intentSummary } from '@sd/ui';
import { canonicalJson, type ProfileHistory, type ProfileRevision, type ProfileStore, type RecordsErrorCode } from '@sd/records';
import { RECORDS_ERROR_TEXT } from './records-errors.js';

/** The store, or why it could not be opened plus a keyless reset (same shape as App's ProfilesApi). */
export type SavedRequirementsApi =
  | { store: ProfileStore; reopen: () => Promise<ProfileStore> }
  | { store: null; error: RecordsErrorCode; resetKeyless: () => Promise<void>; reopen: () => Promise<ProfileStore> };

/** Same requirements (ignoring id, revision and confirmation time). */
export function sameRequirements(a: Intent, b: Intent): boolean {
  const strip = (i: Intent): unknown => { const x: Partial<Intent> = { ...i }; delete x.id; delete x.revision; delete x.confirmedAt; return x; };
  return canonicalJson(strip(a)) === canonicalJson(strip(b));
}

export function SavedRequirements({ api, intent, clock, onUse }: {
  api: SavedRequirementsApi;
  /** The requirements confirmed for the current check (null: none yet). */
  intent: Intent | null;
  clock: () => Instant;
  onUse: (rev: ProfileRevision) => void;
}): ReactNode {
  const id = useId();
  const reopen = api.reopen;
  const [store, setStore] = useState<ProfileStore | null>(api.store);
  /** Set while the store could not be opened: the typed reason (shown in words) and the keyless reset. */
  const [openError, setOpenError] = useState<RecordsErrorCode | null>(api.store === null ? api.error : null);
  const [h, setH] = useState<ProfileHistory | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const reload = useCallback(() => { if (store) store.history().then((x) => { setH(x); setFailed(false); }, () => setFailed(true)); }, [store]);
  useEffect(reload, [reload]);

  const save = (): void => {
    if (!intent || !store) return;
    setBusy(true); setNotice(null);
    store.saveRevision(intent, clock()).then(
      (r) => { setNotice(`Saved as revision ${r.n}.`); reload(); },
      () => setNotice('Your requirements could not be saved.'),
    ).finally(() => setBusy(false));
  };
  const reset = (): void => {
    setBusy(true); setNotice(null);
    // With an unusable store, delete without the key (nothing is read or decrypted).
    const erase = store ? store.reset() : api.store === null ? api.resetKeyless() : Promise.reject(new Error('no store'));
    erase.then(
      () => reopen().then((s) => { setStore(s); setOpenError(null); setNotice('Your saved requirements and their encryption key were deleted from this device.'); }, () => { setFailed(true); setNotice('Your saved requirements were deleted from this device.'); }),
      () => setNotice('Your saved requirements could not be deleted.'),
    ).finally(() => { setBusy(false); setPending(false); });
  };

  const current = h?.state === 'ok' ? h.current : null;
  const earlier = h?.state === 'ok' ? h.revisions.slice(0, -1).reverse() : [];
  const unchanged = intent && current ? sameRequirements(intent, current.intent) : false;
  return (
    <section className="sd-card sd-saved-requirements" aria-labelledby={`${id}-h`}>
      <h2 className="sd-card__title" id={`${id}-h`}>Saved requirements</h2>
      <p className="sd-muted">Kept encrypted on this device only. They are never used for a check unless you fill them in and confirm them for that check.</p>
      {failed ? <p role="status">Saved requirements can&rsquo;t be used right now.</p> : null}
      {openError !== null ? (
        <p role="status" data-testid="profile-open-failed">Saved requirements can&rsquo;t be opened on this device ({RECORDS_ERROR_TEXT[openError]}), so none are used. You can delete them and start again.</p>
      ) : null}
      {h === null && !failed && openError === null ? <p className="sd-muted">Loading…</p> : null}
      {h?.state === 'unreadable' ? (
        <p role="status" data-testid="profile-unreadable">Your saved requirements could not be read, so they are not used. Delete them to start again.</p>
      ) : null}
      {h?.state === 'ok' && current === null ? <p>None saved.</p> : null}
      {current ? (
        <div data-testid="profile-current" data-revision={current.n}>
          <p>Revision {current.n}, saved <TimeText at={current.savedAt} />:</p>
          <ul className="sd-list">{intentSummary(current.intent).map((s) => <li key={s}>{s}</li>)}</ul>
          <button type="button" className="sd-button sd-button--secondary" disabled={busy} onClick={() => onUse(current)}>Use my saved requirements for this check</button>
        </div>
      ) : null}
      {intent && h?.state === 'ok' ? (
        unchanged
          ? <p className="sd-muted">The requirements you confirmed for this check are the same as revision {current?.n}.</p>
          : <button type="button" className="sd-button" disabled={busy} onClick={save}>Save these requirements as my default</button>
      ) : null}
      {earlier.length > 0 ? (
        <details className="sd-details" data-testid="profile-history">
          <summary>Earlier revisions ({earlier.length})</summary>
          <ol className="sd-list">
            {earlier.map((r) => <li key={r.n} data-revision={r.n}>Revision {r.n}, saved <TimeText at={r.savedAt} />: {intentSummary(r.intent).join(' ')}</li>)}
          </ol>
        </details>
      ) : null}
      {openError !== null || (h && (h.state === 'unreadable' || h.current !== null)) ? (
        pending ? (
          <p>
            <span>Delete your saved requirements and their history from this device? This can&rsquo;t be undone.</span>{' '}
            <button type="button" className="sd-button" disabled={busy} onClick={reset}>Delete permanently</button>{' '}
            <button type="button" className="sd-button sd-button--secondary" disabled={busy} onClick={() => setPending(false)}>Keep</button>
          </p>
        ) : <button type="button" className="sd-button sd-button--secondary" disabled={busy} onClick={() => setPending(true)}>Delete saved requirements</button>
      ) : null}
      {notice ? <p role="status">{notice}</p> : null}
    </section>
  );
}
