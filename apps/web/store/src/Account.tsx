import { useEffect, useRef, useState, type ReactElement } from 'react';
import { fill } from './scenarios';
import { ACCOUNT_MERCHANT, SCREEN_IDS, SCREENS, accountTokens, isScreenId, parseAccountHash, screenLabel, toAccountHash, type ScreenId } from './account-flow';
import { DemoClock } from './App';

/**
 * Fictional account page + cancellation flow (F36/F43). Buttons only move between fictional
 * screens; nothing is submitted, cancelled or sent. The fragment is kept in sync (never sent).
 */
export function AccountApp({ onOpenCheckout }: { onOpenCheckout: () => void }): ReactElement {
  const [booted] = useState(() => parseAccountHash(window.location.hash, Date.now()));
  const [screen, setScreen] = useState<ScreenId>(booted.screen);
  const [clockMs, setClockMs] = useState(booted.clockMs);
  const [problems, setProblems] = useState<string[]>(booted.problems);
  const [noChange, setNoChange] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  useEffect(() => {
    const h = toAccountHash(screen, clockMs);
    if (window.location.hash !== h) window.history.replaceState(null, '', h);
  }, [screen, clockMs]);
  useEffect(() => {
    const onHash = (): void => {
      const p = parseAccountHash(window.location.hash, Date.now());
      setProblems(p.problems); setScreen(p.screen); setClockMs(p.clockMs); setNoChange(false);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  // Move focus to the new screen's heading after an in-page button (as a real multi-screen flow would).
  useEffect(() => { if (moved.current) { heading.current?.focus(); moved.current = false; } }, [screen]);

  const s = SCREENS[screen];
  const tk = accountTokens(clockMs);
  const go = (to: ScreenId | null): void => {
    if (to === null) { setNoChange(true); return; }
    moved.current = true; setNoChange(false); setScreen(to);
  };

  return (
    <>
      <header>
        <p className="banner" role="note">
          <strong>Fictional demo store — no real payments, no real accounts.</strong>{' '}
          Every company, product and price on this page is made up for testing Square Deal.
        </p>
      </header>
      <div className="layout">
        <main className="checkout account" id="account">
          <header className="merchant">
            <p className="merchant-name">{ACCOUNT_MERCHANT}</p>
            <p className="merchant-step">Account (demo)</p>
          </header>
          <section className="card" aria-labelledby="account-h">
            <h1 id="account-h" tabIndex={-1} ref={heading}>{s.heading}</h1>
            {s.details.length > 0 && (
              <dl className="lines">
                {s.details.map((d) => <div key={d.label}><dt>{d.label}</dt><dd>{fill(d.value, tk)}</dd></div>)}
              </dl>
            )}
            {s.paragraphs.map((p) => <p key={p}>{fill(p, tk)}</p>)}
            {s.buttons.length > 0 && (
              <div className="steps">
                {s.buttons.map((b) => <button type="button" key={b.label} onClick={() => go(b.to)}>{b.label}</button>)}
              </div>
            )}
            <p className="order-status" role="status" data-testid="account-status">{noChange ? s.noChange : ''}</p>
          </section>
        </main>

        <aside className="controls" aria-labelledby="account-controls-h" data-sd-demo-controls="">
          <h2 id="account-controls-h">Demo controls</h2>
          <p className="hint">These controls change this fictional page only. Nothing is sent anywhere.</p>
          {problems.length > 0 && (
            <p className="notice" role="status">
              This link had an unknown {problems.join(', ')} value, so the default was used.{' '}
              <button type="button" className="link-button" onClick={() => setProblems([])}>Dismiss</button>
            </p>
          )}
          <div className="control">
            <label htmlFor="account-screen">Account screen</label>
            <select id="account-screen" value={screen} onChange={(e) => { const v = e.currentTarget.value; if (isScreenId(v)) { setNoChange(false); setScreen(v); } }}>
              {SCREEN_IDS.map((id) => <option key={id} value={id}>{screenLabel(id)}</option>)}
            </select>
            <p className="hint">The buttons on the page move between these screens too. Later screens show what the fictional merchant says afterwards.</p>
          </div>
          <DemoClock clockMs={clockMs} dispatch={(a) => { if (a.type === 'clock') setClockMs(a.ms); }} />
          <div className="control">
            <button type="button" onClick={onOpenCheckout}>Back to the fictional checkout</button>
          </div>
        </aside>
      </div>
    </>
  );
}
