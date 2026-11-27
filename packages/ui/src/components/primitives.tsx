/**
 * Shared presentational primitives. No inline styles, no HTML sinks: everything is text nodes and
 * class names styled by `ui.css` (works under `style-src 'self'` and Trusted Types 'none').
 */
import { createContext, useContext, type ReactNode } from 'react';
import type { DecisionState, Instant } from '@sd/domain';
import { STATE_COPY } from '../copy.js';
import { fmtInstantLocal, fmtInstantUTC, localSameAsUTC, type FormatOptions } from '../format.js';

export const FormatContext = createContext<FormatOptions>({});
export const useFormat = (): FormatOptions => useContext(FormatContext);

/** Status = icon + word + shape (never colour alone). The icon is decorative; the word is the label. */
export function StatePill({ state }: { state: DecisionState }): ReactNode {
  const c = STATE_COPY[state];
  return (
    <span className={`sd-pill sd-pill--${c.tone}`}>
      <span className={`sd-pill__icon sd-shape--${c.shape}`} aria-hidden="true">{c.icon}</span>
      <span className="sd-pill__word">{c.word}</span>
    </span>
  );
}

/** An instant in UTC (labelled) plus the viewer's local time via Intl. */
export function TimeText({ at }: { at: Instant }): ReactNode {
  const fmt = useFormat();
  // Omitted when the viewer's zone shows the same clock time as UTC (it would only repeat it).
  const local = localSameAsUTC(at, fmt) ? null : fmtInstantLocal(at, fmt);
  return (
    <time className="sd-time" dateTime={at}>
      {fmtInstantUTC(at)}
      {local ? <span className="sd-time__local"> (your time: {local})</span> : null}
    </time>
  );
}

export function Card({ title, titleId, children, className }: { title: string; titleId: string; children: ReactNode; className?: string }): ReactNode {
  return (
    <section className={`sd-card${className ? ` ${className}` : ''}`} aria-labelledby={titleId}>
      <h3 className="sd-card__title" id={titleId}>{title}</h3>
      {children}
    </section>
  );
}

export function Notice({ tone, children }: { tone: 'stale' | 'warning' | 'info'; children: ReactNode }): ReactNode {
  return (
    <p className={`sd-notice sd-notice--${tone}`}>
      <span className="sd-notice__icon" aria-hidden="true">{tone === 'stale' ? '↻' : tone === 'warning' ? '!' : 'i'}</span>
      <span>{children}</span>
    </p>
  );
}
