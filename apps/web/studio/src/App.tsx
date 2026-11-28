/**
 * Public Policy Studio: Public terms → Cloud proposed → Validator → Pack (+ baseline vs cloud).
 * Only allowlisted synthetic documents can be sent. Cloud cards render ONLY real adapter results;
 * with no Firebase config the page says so and offers no AI output at all.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { PUBLIC_CORPUS, PublicCloudModel, type PublicDoc } from '@sd/ai-cloud';
import type { CloudStatus } from './firebase.js';
import { assemblePack, compare, packExportFile, runC1, runC2, toInstant, type CloudRun, type Comparison, type PackBuild } from './logic.js';
import type { ClauseFactValidation, ItemVerdict, ScenarioValidation } from './deps.js';
import { DEMO_CASES } from './demo.js';
import { buildRunLog, FAKE_LABEL } from './runlog.js';
import { PACK_TRUST_LABEL, packFingerprint } from '@sd/ui';
import type { PackTrust } from '@sd/domain';

type Props = { cloud: CloudStatus; clock: () => number };
type Step = 1 | 2 | 3 | 4;
const STEPS: { n: Step; title: string }[] = [
  { n: 1, title: 'Public terms' }, { n: 2, title: 'Cloud proposed' }, { n: 3, title: 'Validator' }, { n: 4, title: 'Pack' },
];

function itemSummary(raw: unknown): string {
  if (raw === null || typeof raw !== 'object') return String(raw).slice(0, 120);
  const r = raw as Record<string, unknown>;
  if (typeof r.key === 'string' && 'value' in r) return `${r.key} = ${JSON.stringify(r.value)}`;
  if (typeof r.key === 'string' && 'note' in r) return `ambiguity: ${r.key}`;
  if (typeof r.template === 'string') return `${r.template} ${JSON.stringify(r.variables ?? null).slice(0, 160)}`;
  return JSON.stringify(raw).slice(0, 160);
}
function itemQuotes(raw: unknown): string[] {
  if (raw === null || typeof raw !== 'object') return [];
  const r = raw as Record<string, unknown>;
  if (typeof r.quote === 'string') return [r.quote];
  if (Array.isArray(r.evidenceQuotes)) return r.evidenceQuotes.filter((q): q is string => typeof q === 'string');
  return [];
}

function CloudBadge({ run }: { run: CloudRun<unknown> }) {
  return (
    <p className="meta">
      <span className="badge badge-cloud">Cloud</span>{' '}
      <span>{run.promptId}</span> · <span>prompt {run.promptVersion}</span> · <span>model {run.modelId} (requested, pinned)</span> ·{' '}
      <time dateTime={run.receivedAt}>{run.receivedAt.replace('T', ' ').replace('Z', ' UTC')}</time>
      {run.outcome.ok ? <> · {run.outcome.durationMs} ms · source <code>{run.outcome.source}</code></> : null}
    </p>
  );
}

function Proposed({ run, label }: { run: CloudRun<unknown> | null; label: string }) {
  if (!run) return null;
  return (
    <section aria-label={label}>
      <h3>{label}</h3>
      <CloudBadge run={run} />
      {!run.outcome.ok ? (
        <p className="fail" role="status">✗ No usable cloud output: <code>{run.outcome.reason}</code> ({run.outcome.detail}). Nothing is shown in its place.</p>
      ) : run.rawItems.length === 0 ? (
        <p className="muted">The model returned no items.</p>
      ) : (
        <ol className="cards">
          {run.rawItems.map((raw, i) => (
            <li key={i} className="card">
              <span className="badge badge-cloud">Cloud</span> <strong>{itemSummary(raw)}</strong>
              {itemQuotes(raw).map((q, j) => <blockquote key={j}>{q}</blockquote>)}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Verdicts<T>({ title, verdicts, raws, offset = 0 }: { title: string; verdicts: ItemVerdict<T>[]; raws: unknown[]; offset?: number }) {
  if (verdicts.length === 0) return null;
  return (
    <section aria-label={title}>
      <h3>{title}</h3>
      <ol className="cards">
        {verdicts.map((v) => (
          <li key={v.index} className={`card ${v.ok ? 'ok' : 'rejected'}`}>
            <span className="verdict">{v.ok ? '✓ accepted' : '✗ rejected'}</span> <span>{itemSummary(raws[v.index + offset])}</span>
            {!v.ok ? <p className="reason">Reason: <code>{v.reasons.join(', ')}</code>{v.detail ? <> — {v.detail}</> : null}</p> : null}
          </li>
        ))}
      </ol>
    </section>
  );
}

function ComparisonPanel({ comparison, trust }: { comparison: Comparison; trust: PackTrust }) {
  return (
    <section className="comparison" aria-labelledby="cmp-h">
      <h2 id="cmp-h">Baseline vs baseline + cloud candidates (computed locally by the deterministic engine)</h2>
      <p className="muted">Pack trust here: <strong>{PACK_TRUST_LABEL[trust]}</strong>. Candidate hypotheses can only add conditional tests; they never change the decision.</p>
      <table>
        <thead><tr><th scope="col">Synthetic intent</th><th scope="col">Decision (baseline)</th><th scope="col">Exit-plan search</th><th scope="col">Baseline witnesses</th><th scope="col">Cloud candidates tested</th><th scope="col">Added material witnesses</th></tr></thead>
        <tbody>
          {comparison.map((c) => (
            <tr key={c.label}>
              <th scope="row">{c.label}</th>
              <td><code>{c.hints.state}</code></td>
              <td><code>{c.hints.exitState}</code></td>
              <td>{c.hints.baseline.witnessCount}</td>
              <td>{c.hints.candidates.filter((x) => x.status === 'tested').length} of {c.hints.candidates.length}</td>
              <td><strong>{c.hints.material.count}</strong>{c.hints.material.count > 0 ? <> ({c.hints.material.pairs.join(', ')}; conditional)</> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export function App({ cloud, clock }: Props) {
  const [docId, setDocId] = useState<string>(PUBLIC_CORPUS[0]?.id ?? '');
  const doc: PublicDoc | undefined = useMemo(() => PUBLIC_CORPUS.find((d) => d.id === docId), [docId]);
  const [step, setStep] = useState<Step>(1);
  const [busy, setBusy] = useState<null | 'c1' | 'c2' | 'pack'>(null);
  const [c1, setC1] = useState<CloudRun<ClauseFactValidation> | null>(null);
  const [c2, setC2] = useState<CloudRun<ScenarioValidation> | null>(null);
  const [pack, setPack] = useState<PackBuild | null>(null);
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [download, setDownload] = useState<string | null>(null);

  useEffect(() => () => { if (download) URL.revokeObjectURL(download); }, [download]);
  // F22: the run log of the runs shown (own-origin blob, saved only on click; nothing is sent).
  // A PublicCloudModel instance is the real adapter; anything else is written as a fake adapter.
  const adapterKind = cloud.state === 'ready' && cloud.model instanceof PublicCloudModel ? 'firebase-ai-logic' : 'fake';
  const runLog = useMemo(() => buildRunLog(adapterKind, c1, c2), [adapterKind, c1, c2]);
  const [runLogUrl, setRunLogUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!runLog.ok) { setRunLogUrl(null); return undefined; }
    const url = URL.createObjectURL(new Blob([runLog.json], { type: 'application/json' }));
    setRunLogUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [runLog]);
  // The document currently selected, readable after an await (state closures are stale).
  const docRef = useRef(docId);
  const reset = (id: string) => { docRef.current = id; setDocId(id); setC1(null); setC2(null); setPack(null); setComparison(null); setDownload(null); };
  const ready = cloud.state === 'ready';

  const doC1 = async () => {
    if (cloud.state !== 'ready' || !doc) return;
    setBusy('c1'); setC2(null); setPack(null); setComparison(null); setDownload(null);
    try {
      const run = await runC1(cloud.model, cloud.modelId, doc, clock);
      if (run.docId !== docRef.current) return; // the user switched documents: drop the stale run
      setC1(run); setStep(2);
    } finally { setBusy(null); }
  };
  const doC2 = async () => {
    if (cloud.state !== 'ready' || !doc || !c1?.validation || c1.docId !== doc.id) return;
    setBusy('c2'); setPack(null); setComparison(null); setDownload(null);
    try {
      const run = await runC2(cloud.model, cloud.modelId, doc, c1.validation.accepted, clock);
      if (run.docId !== docRef.current) return;
      setC2(run); setStep(3);
    } finally { setBusy(null); }
  };
  const doPack = async () => {
    if (!doc || !c1) return;
    setBusy('pack');
    try {
      const now = toInstant(clock());
      const p = await assemblePack(doc, c1, c2, now);
      if (doc.id !== docRef.current) return;
      setPack(p);
      const file = packExportFile(p);
      if (p.ok) setComparison(compare(p.pack, p.trust, doc.id, now));
      if (file.ok) setDownload(URL.createObjectURL(new Blob([file.json], { type: 'application/json' })));
      setStep(4);
    } finally { setBusy(null); }
  };

  const demo = DEMO_CASES.find((d) => d.docId === docId);
  const exported = pack ? packExportFile(pack) : null;
  return (
    <div className="studio">
      <header>
        <h1>Policy Studio <span className="muted">— public, synthetic terms only</span></h1>
        <p role="status" aria-live="polite" className={`status ${ready ? 'status-ready' : 'status-off'}`}>
          {cloud.state === 'ready'
            ? <>● Cloud configured · Firebase AI Logic · model <code>{cloud.modelId}</code> (pinned; requested id accepted by the backend in a real call, 28 Nov 2026; serving version not reported) · App Check: {cloud.appCheck === 'debug-token' ? 'debug token (dev only)' : 'reCAPTCHA Enterprise'}</>
            : cloud.state === 'not_configured'
              ? <>○ Cloud not configured: {cloud.reason}. No cloud request can be made and no AI output is shown. The validator, pack format and engine below are local code.</>
              : <>✗ Cloud initialisation failed ({cloud.reason}). No AI output is shown.</>}
        </p>
        <nav className="stepper" aria-label="Studio steps">
          {STEPS.map((s) => <button key={s.n} type="button" aria-current={step === s.n ? 'step' : undefined} onClick={() => setStep(s.n)}>{s.n}. {s.title}</button>)}
        </nav>
      </header>

      <main className="columns">
        <section className={`col ${step === 1 ? 'active' : ''}`} aria-labelledby="h1-terms">
          <h2 id="h1-terms">1. Public terms</h2>
          <fieldset>
            <legend>Allowlisted synthetic document</legend>
            {PUBLIC_CORPUS.map((d) => (
              <label key={d.id} className="radio"><input type="radio" name="doc" value={d.id} checked={d.id === docId} disabled={busy !== null} onChange={() => reset(d.id)} /> {d.title}</label>
            ))}
          </fieldset>
          <p className="muted">There is no free-text input: only these fixed, fictional documents can reach the cloud (the adapter re-checks each one by SHA-256).</p>
          {doc ? <blockquote className="doc" aria-label="Document text (read-only)">{doc.text}</blockquote> : null}
          <button type="button" disabled={!ready || busy !== null} onClick={() => void doC1()}>{busy === 'c1' ? 'Asking cloud…' : 'Ask cloud: interpret policy (C1)'}</button>
          {!ready ? <p className="muted">Disabled: cloud not configured.</p> : null}
        </section>

        <section className={`col ${step === 2 ? 'active' : ''}`} aria-labelledby="h2-cloud">
          <h2 id="h2-cloud">2. Cloud proposed</h2>
          {!c1 ? <p className="muted">Nothing yet. Only a real Firebase AI Logic response appears here.</p> : null}
          <Proposed run={c1} label="C1 clause facts and ambiguities" />
          {c1?.validation ? <button type="button" disabled={!ready || busy !== null} onClick={() => void doC2()}>{busy === 'c2' ? 'Asking cloud…' : `Ask cloud: generate tests (C2) from ${c1.validation.accepted.length} validated facts`}</button> : null}
          <Proposed run={c2} label="C2 scenario candidates" />
        </section>

        <section className={`col ${step === 3 ? 'active' : ''}`} aria-labelledby="h3-val">
          <h2 id="h3-val">3. Validator</h2>
          <p className="muted">Deterministic checks: strict schema, verbatim quote found once in the document, value re-derived from the quote, bounded ranges, de-duplication, limits.</p>
          {c1?.validation === null && c1 ? <p className="fail">✗ C1 output rejected as a whole.</p> : null}
          {c1?.validation ? <>
            <Verdicts title="C1 clause facts" verdicts={c1.validation.facts} raws={c1.rawItems} />
            <Verdicts title="C1 ambiguities" verdicts={c1.validation.ambiguityVerdicts} raws={c1.rawItems} offset={c1.validation.facts.length} />
          </> : null}
          {c2?.validation ? <Verdicts title="C2 scenario candidates" verdicts={c2.validation.verdicts} raws={c2.rawItems} /> : null}
          {c1?.validation ? <button type="button" disabled={busy !== null} onClick={() => void doPack()}>Build pack from accepted items</button> : null}
        </section>

        <section className={`col ${step === 4 ? 'active' : ''}`} aria-labelledby="h4-pack">
          <h2 id="h4-pack">4. Pack</h2>
          {!pack ? <p className="muted">No pack built yet.</p> : !pack.ok ? (
            pack.issues.includes('no_relevant_terms')
              ? <p className="fail" role="status">✗ Not relevant: none of the subscription words Square Deal looks for (subscription, membership, plan, billing, renew, cancel, trial…) appear in this document, so no pack was built and nothing can be exported (<code>no_relevant_terms</code>).</p>
              : pack.issues.includes('no_validated_terms')
                ? <p className="fail" role="status">✗ No proposed term passed the validator; no pack built, nothing exported (<code>no_validated_terms</code>).</p>
                : <p className="fail">✗ Pack not built: <code>{pack.issues.join(', ')}</code></p>
          ) : (
            <>
              <dl>
                <dt>Trust</dt><dd>{PACK_TRUST_LABEL[pack.trust]} — any review state written in the file is ignored</dd>
                <dt>Contents</dt><dd>{pack.pack.clauseFacts.length} clause facts · {pack.pack.scenarioCandidates.length} scenario candidates</dd>
              </dl>
              <details>
                <summary>Details</summary>
                <dl>
                  <dt>Pack</dt><dd><code>{pack.pack.packId}@{pack.pack.version}</code></dd>
                  <dt>Fingerprint</dt><dd><code className="digest" title={pack.pack.digest}>{packFingerprint(pack.pack.digest)}</code> (first characters of its RFC 8785 JCS SHA-256 digest). It identifies this pack version; it doesn&rsquo;t prove who wrote it.</dd>
                </dl>
              </details>
              <p className="note">Imported packs stay candidates in the extension. Only a digest added to the bundled manifest after human review becomes “bundled-reviewed”.</p>
              {download ? (
                <>
                  <a className="button" href={download} download={exported?.ok ? exported.filename : undefined}>Export pack JSON (candidate)</a>
                  <p className="muted">The file is saved on your device only. To use it, open the Square Deal panel (or the web preview) and choose &ldquo;Use a pack file&rdquo;. It stays a candidate there: its tests are conditional and never change a result.</p>
                </>
              ) : exported && !exported.ok ? <p className="fail">✗ This pack cannot be exported (<code>{exported.reason}</code>).</p> : null}
            </>
          )}
        </section>
      </main>

      {runLog.ok && runLogUrl ? (
        <section className="runlog" aria-label="Run log">
          <a className="button" href={runLogUrl} download={runLog.filename}>Download run log (synthetic only)</a>
          <p className="muted">
            {adapterKind === 'fake' ? <><strong>{FAKE_LABEL}.</strong> </> : null}
            Records this run&rsquo;s raw cloud replies, the source the adapter reported, the model and prompt versions, and every accepted and rejected item with its reasons, so it can be replayed. No keys, tokens or request headers are included. Saved on your device only.
          </p>
        </section>
      ) : null}
      {comparison && pack?.ok ? <ComparisonPanel comparison={comparison} trust={pack.trust} /> : (
        <section className="comparison" aria-label="Comparison">
          <h2>Baseline vs cloud</h2>
          <p className="muted">{demo ? demo.checkoutSummary : 'No synthetic checkout for this document.'} The comparison runs after a pack is built from real cloud output.</p>
        </section>
      )}
      <footer className="muted">Synthetic, fictional data only. Modelled outcomes are not merchant guarantees or legal advice. This site is protected by reCAPTCHA Enterprise when cloud is configured.</footer>
    </div>
  );
}
