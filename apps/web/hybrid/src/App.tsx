/**
 * D1 hosted hybrid route UI. One surface that shows where each real Firebase AI Logic response came
 * from (the SDK's `inferenceSource`: on_device or in_cloud), next to the deterministic rules-only
 * result and the engine's outcome with the validated model facts. Inputs are only the bundled
 * synthetic fixtures (radio buttons); there is no text input, no page capture, no extension link.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { DecisionState } from '@sd/domain';
import { RECURRENCE_POLICY_COPY, STATE_COPY, fmtInstantUTC, fmtMoney } from '@sd/ui';
import type { DeviceAvailability, HybridMode, HybridPromptSpec } from '@sd/ai-cloud';
import { HYBRID_FIXTURES, type HybridFixture } from './fixtures.js';
import { HYBRID_PROMPT, baselineOutcome, fixturePayload, runHybrid, verifyFixture, type Agreement, type EngineView, type FixtureCheck, type HybridGenerator, type HybridRun } from './route.js';

export type HybridPort = HybridGenerator & {
  deviceAvailability(): Promise<DeviceAvailability>;
  prepareDevice<T>(p: HybridPromptSpec<T>, onProgress?: (fraction: number) => void): Promise<DeviceAvailability>;
};
export type HybridUiStatus =
  | { state: 'not_configured'; reason: string }
  | { state: 'error'; reason: string }
  | { state: 'ready'; model: HybridPort; modelId: string; appCheck: 'recaptcha-enterprise' | 'debug-token' };

const MODE_LABEL: Record<HybridMode, string> = {
  prefer_on_device: 'On device first, cloud fallback (PREFER_ON_DEVICE)',
  only_in_cloud: 'Cloud only, for comparison (ONLY_IN_CLOUD)',
};
/** Human words for the SDK's `inferenceSource`; the SDK term is shown only in small print beside them. */
const SOURCE_LABEL: Record<'on_device' | 'in_cloud', string> = { on_device: 'On this device', in_cloud: 'In the cloud' };
const DEVICE_COPY: Record<DeviceAvailability, string> = {
  api_missing: 'this browser has no built-in Prompt API, so PREFER_ON_DEVICE will use the cloud',
  available: 'This browser reports the on-device model is available',
  downloadable: 'This browser reports the on-device model can be downloaded; until it is, PREFER_ON_DEVICE uses the cloud',
  downloading: 'This browser is downloading the on-device model; until it is ready, PREFER_ON_DEVICE uses the cloud',
  unavailable: 'This browser reports the on-device model is unavailable on this device, so PREFER_ON_DEVICE uses the cloud',
  error: 'This browser did not report the on-device model state',
};
const AGREEMENT_COPY: Record<Agreement, string> = {
  agree: 'Agree',
  disagree: 'Disagree',
  model_only: 'Model only (validated)',
  rules_only: 'Rules only',
  model_rejected: 'Model value rejected',
};
const FAILURE_COPY: Record<string, string> = {
  capability_missing: 'refused before any model call',
  model_unavailable: 'model unavailable',
  source_mismatch: 'the response did not say where it was produced, so it was discarded',
  invalid_output: 'the response was not valid JSON for the schema, so it was discarded',
  timeout: 'the model took too long',
  input_too_large: 'the fixture is too long for the prompt budget',
  sdk_error: 'the Firebase AI Logic SDK reported an error (for example App Check or network)',
  stale: 'stale',
};
const REJECT_COPY: Record<string, string> = {
  unknown_fixture: 'this fixture id is not in the build-time allowlist',
  payload_digest_mismatch: 'the text to send does not match its build-time SHA-256 digest',
  fixture_digest_mismatch: 'the fixture content does not match its build-time SHA-256 digest',
};

const short = (hex: string | null): string => (hex ? `${hex.slice(0, 12)}…` : '—');

function StateLine({ view }: { view: EngineView | null }): ReactNode {
  if (!view) return <span className="muted">not computed</span>;
  if (view.state === null) return <span className="muted">{view.note ?? 'not computed'}</span>;
  const c = STATE_COPY[view.state as DecisionState];
  return <span className={`state state-${c.tone}`}><span aria-hidden="true">{c.icon}</span> <strong>{c.word}</strong> — {c.headline}</span>;
}

function SourceBadge({ source }: { source: 'on_device' | 'in_cloud' }): ReactNode {
  return source === 'on_device'
    ? <span className="badge badge-device">{SOURCE_LABEL.on_device} <small className="sdk-term">(on_device)</small> · built-in browser model; the SDK does not report which model</span>
    : <span className="badge badge-cloud">{SOURCE_LABEL.in_cloud} <small className="sdk-term">(in_cloud)</small> · Gemini via Firebase AI Logic</span>;
}

function RunCard({ run, fixture }: { run: HybridRun; fixture: HybridFixture | undefined }): ReactNode {
  const title = fixture ? `${fixture.title} — ${fixture.variant}` : run.fixtureId;
  if (run.kind === 'rejected') {
    return (
      <li className="card rejected">
        <p className="verdict">✗ Refused before any model call: {REJECT_COPY[run.check.reason] ?? run.check.reason}.</p>
        <p className="meta">{title} · {MODE_LABEL[run.mode]}</p>
      </li>
    );
  }
  return (
    <li className={`card ${run.source ? 'ok' : 'rejected'}`}>
      <p>
        {run.source ? <SourceBadge source={run.source} /> : <span className="badge badge-none">no model result</span>}{' '}
        <span className="meta">{title} · {MODE_LABEL[run.mode]} · received <time dateTime={run.receivedAt}>{fmtInstantUTC(run.receivedAt)}</time></span>
      </p>
      {!run.outcome.ok ? (
        <p className="fail">✗ No model result: {FAILURE_COPY[run.outcome.reason] ?? run.outcome.reason} (<code>{run.outcome.detail}</code>). Nothing is substituted; the rules-only result above still stands.</p>
      ) : run.source ? (
        <>
          <p className="meta">
            Source reported by the SDK response: {SOURCE_LABEL[run.source]} <small className="sdk-term">({run.source})</small>
            {run.source === 'in_cloud' ? <> · cloud model <code>{run.modelId}</code> (pinned; requested id accepted by the backend in a real call, 28 Nov 2026; serving version not reported)</> : <> · the SDK does not report the on-device model version</>}
            {' '}· {run.outcome.durationMs} ms · prompt <code>{run.outcome.promptId}@{run.outcome.promptVersion}</code> · sent payload sha256 <code>{short(run.payloadSha256)}</code>
          </p>
          <p>
            Validator: {run.validation?.ok ? `✓ ${run.validation.accepted} model facts accepted` : '✗ proposal rejected as a whole'}
            {run.validation && run.validation.rejected.length > 0 ? `, ${run.validation.rejected.length} rejected` : ''} (exact quote in the fixture, scope, value re-derived from the quote).
          </p>
          {run.rows.length > 0 ? (
            <div className="table-wrap">
              <table>
                <caption>Model proposal next to the deterministic rules, per field</caption>
                <thead><tr><th scope="col">Where</th><th scope="col">Field</th><th scope="col">Rules (no AI)</th><th scope="col">Model proposed</th><th scope="col">Result</th></tr></thead>
                <tbody>
                  {run.rows.map((r, i) => (
                    <tr key={i} className={`ag-${r.agreement}`}>
                      <td>{r.scope}</td><td><code>{r.field}</code></td><td>{r.rules ?? <span className="muted">not stated</span>}</td>
                      <td>{r.model ?? <span className="muted">not stated</span>}{r.modelQuote ? <blockquote>{r.modelQuote}</blockquote> : null}</td>
                      <td>{AGREEMENT_COPY[r.agreement]}{r.rejectReason ? <> (<code>{r.rejectReason}</code>)</> : null}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          <dl className="engine">
            <dt>Engine, rules only</dt><dd><StateLine view={run.baseline} /></dd>
            <dt>Engine, rules + validated model facts</dt><dd><StateLine view={run.withModel} /></dd>
          </dl>
          <p className="verdict">
            {run.sameOutcome === true ? '= Same engine outcome with and without the model’s validated facts.'
              : run.sameOutcome === false ? '≠ The engine outcome changes when the model’s validated facts are added (disagreeing facts become conflicts, never a silent pick).'
                : 'No engine comparison: the model proposal was not usable.'}
          </p>
        </>
      ) : null}
    </li>
  );
}

export function App({ status, clock }: { status: HybridUiStatus; clock: () => number }): ReactNode {
  const [fixtureId, setFixtureId] = useState<string>(HYBRID_FIXTURES[0]?.id ?? '');
  const [check, setCheck] = useState<FixtureCheck | null>(null);
  const [baseline, setBaseline] = useState<EngineView | null>(null);
  const [device, setDevice] = useState<DeviceAvailability | null>(null);
  const [busy, setBusy] = useState<HybridMode | 'prepare' | null>(null);
  const [runs, setRuns] = useState<HybridRun[]>([]);
  const current = useRef(fixtureId);
  const fixture = HYBRID_FIXTURES.find((f) => f.id === fixtureId);
  const ready = status.state === 'ready';

  useEffect(() => {
    current.current = fixtureId;
    setCheck(null); setBaseline(null);
    if (!fixture) return;
    // Async results never update an unmounted view (or one that has moved to another fixture).
    let live = true;
    void verifyFixture(fixture).then((c) => { if (live && current.current === fixture.id) setCheck(c); });
    void baselineOutcome(fixture).then((b) => { if (live && current.current === fixture.id) setBaseline(b.engine); });
    return () => { live = false; };
  }, [fixtureId, fixture]);

  useEffect(() => {
    if (status.state !== 'ready') return;
    let live = true;
    void status.model.deviceAvailability().then((d) => { if (live) setDevice(d); });
    return () => { live = false; };
  }, [status]);

  const run = async (mode: HybridMode): Promise<void> => {
    if (status.state !== 'ready' || !fixture || busy) return;
    setBusy(mode);
    try {
      const r = await runHybrid(status.model, fixture, mode, clock);
      setRuns((prev) => [r, ...prev].slice(0, 20));
    } finally { setBusy(null); }
  };
  const prepare = async (): Promise<void> => {
    if (status.state !== 'ready' || busy) return;
    setBusy('prepare');
    try { setDevice(await status.model.prepareDevice(HYBRID_PROMPT)); } finally { setBusy(null); }
  };

  const seen = runs.flatMap((r) => (r.kind === 'ran' && r.source ? [r.source] : []));
  const count = (s: 'on_device' | 'in_cloud'): number => seen.filter((x) => x === s).length;

  return (
    <div className="hybrid">
      <header>
        <h1>Hybrid inference <span className="muted">— fixed synthetic fixtures only</span></h1>
        <p>
          This page runs Firebase AI Logic in <code>PREFER_ON_DEVICE</code> mode: the browser’s built-in on-device model when it is ready (for example Gemini Nano in Chrome), otherwise cloud Gemini.
          It can only send the fixed, fictional checkout fixtures below. Each one is checked against a build-time SHA-256 allowlist before any model call.
          There is no free-text input, and this page never reads other pages or anything from the Square Deal extension.
        </p>
        <p role="status" aria-live="polite" className={`status ${ready ? 'status-ready' : 'status-off'}`}>
          {status.state === 'ready'
            ? <>● Configured · Firebase AI Logic · cloud model <code>{status.modelId}</code> (pinned; requested id accepted by the backend in a real call, 28 Nov 2026; serving version not reported) · App Check: {status.appCheck === 'debug-token' ? 'debug token (dev only)' : 'reCAPTCHA Enterprise'}</>
            : status.state === 'not_configured'
              ? <>○ Not configured: {status.reason}. No model call can be made and no AI output is shown. The fixtures, rules and engine below are local code.</>
              : <>✗ Firebase initialisation failed ({status.reason}). No model call is made and no AI output is shown.</>}
        </p>
        <p className="note">Where a response came from (on this device, or in the cloud) is read from the SDK response and shown for transparency. It is not a privacy safeguard: these inputs may go to the cloud because they are synthetic. Private checkout text is handled only by the extension, on device.</p>
      </header>

      <main>
        <section aria-labelledby="h-fixture">
          <h2 id="h-fixture">1. Fixture</h2>
          <fieldset>
            <legend>Allowlisted synthetic fixture</legend>
            {HYBRID_FIXTURES.map((f) => (
              <label key={f.id} className="radio"><input type="radio" name="fixture" value={f.id} checked={f.id === fixtureId} disabled={busy !== null} onChange={() => setFixtureId(f.id)} /> {f.title} — {f.variant}</label>
            ))}
          </fieldset>
          <p className="meta" aria-live="polite">
            {check === null ? 'Checking the fixture against the build-time allowlist…'
              : check.ok ? <>✓ Matches the build-time allowlist · payload sha256 <code>{short(check.payloadSha256)}</code> · fixture sha256 <code>{short(check.fixtureSha256)}</code></>
                : <span className="fail">✗ Not sendable: {REJECT_COPY[check.reason]}</span>}
          </p>
          {fixture ? (
            <details>
              <summary>Text this fixture sends to the model (read-only, {fixturePayload(fixture).length} characters)</summary>
              <ol className="records" aria-label="Fixture text (read-only)">
                {fixture.capture.snippets.map((s) => <li key={s.evidenceId}><code>{s.evidenceId}</code> {s.text}</li>)}
              </ol>
            </details>
          ) : null}
          {fixture ? (
            <p className="meta">Synthetic intent for the engine (never sent to a model): renewals: {RECURRENCE_POLICY_COPY[fixture.intent.recurrencePolicy].title.toLowerCase()}{fixture.intent.maxTotal ? `; most you want to pay in total: ${fmtMoney(fixture.intent.maxTotal)}` : ''}; cancellation request modelled at {fixture.cancelRequestAt ? fmtInstantUTC(fixture.cancelRequestAt) : 'none'}; demo clock {fmtInstantUTC(fixture.now)} (fixed).</p>
          ) : null}
        </section>

        <section aria-labelledby="h-rules">
          <h2 id="h-rules">2. Deterministic result (no AI)</h2>
          <p>Fixed rules extract the facts, and the pure engine computes the outcome. This needs no model and no network.</p>
          <p><StateLine view={baseline} /></p>
        </section>

        <section aria-labelledby="h-run">
          <h2 id="h-run">3. Hybrid model run</h2>
          {ready && device ? <p className="meta">On-device: {DEVICE_COPY[device]}. This is what the browser reports; the source of each response below comes from the SDK.</p> : null}
          <button type="button" disabled={!ready || busy !== null || !check?.ok} onClick={() => void run('prefer_on_device')}>{busy === 'prefer_on_device' ? 'Running…' : 'Run: prefer on device (PREFER_ON_DEVICE)'}</button>{' '}
          <button type="button" disabled={!ready || busy !== null || !check?.ok} onClick={() => void run('only_in_cloud')}>{busy === 'only_in_cloud' ? 'Running…' : 'Run in the cloud for comparison (ONLY_IN_CLOUD)'}</button>{' '}
          {ready && device === 'downloadable' ? <button type="button" disabled={busy !== null} onClick={() => void prepare()}>{busy === 'prepare' ? 'Preparing…' : 'Download the on-device model'}</button> : null}
          {!ready ? <p className="muted">Disabled: cloud AI isn’t set up for this copy of the site, so no model call is made.</p> : null}
        </section>

        <section aria-labelledby="h-runs">
          <h2 id="h-runs">4. Runs</h2>
          <p className="meta">Where responses on this page came from: on this device × {count('on_device')}, in the cloud × {count('in_cloud')}.</p>
          {runs.length === 0 ? <p className="muted">No runs yet. Only real Firebase AI Logic responses appear here.</p> : (
            <ul className="cards">{runs.map((r, i) => <RunCard key={runs.length - i} run={r} fixture={HYBRID_FIXTURES.find((f) => f.id === r.fixtureId)} />)}</ul>
          )}
        </section>
      </main>
      <footer className="muted">Square Deal · fictional fixtures only · model output is a proposal; the engine computes outcomes · not legal or financial advice.</footer>
    </div>
  );
}
