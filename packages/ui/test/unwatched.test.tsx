// @vitest-environment jsdom
/**
 * F19 (WP8b, ADR-0012): a kept result whose page was left after the check finished is never shown
 * as plainly current. Real engine decision; the qualifier sits in the capture line AND directly
 * before the crash-test card, so no verdict word ("Matches", "No conflict") renders without it.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { Instant } from '@sd/domain';
import { DecisionFlow } from '../src/index.js';
import { UNWATCHED_COPY } from '../src/components/DecisionFlow.js';
import { B_NOW, ambiguousB, registryFor } from './cases.js';

afterEach(cleanup);

const props = (c: ReturnType<typeof ambiguousB>) => ({
  offer: c.offer, intent: c.intent, decision: c.decision, exitPlan: c.exitPlan, total: c.total, registry: registryFor(c.offer), currentRevision: 'rev1',
  local: { kind: 'rules' as const }, pack: null, privacyEvents: [], clock: (): Instant => '2026-11-26T00:00:00Z', onSaveRecord: vi.fn(),
});

describe('F19 — unwatched result qualifier', () => {
  it('unwatched: the capture line says it is no longer being watched, and the qualifier precedes the crash-test card', () => {
    const c = ambiguousB();
    const { container } = render(<DecisionFlow capture={{ kind: 'unwatched', title: 'Fictional checkout', capturedAt: B_NOW }} {...props(c)} />);
    const statuses = screen.getAllByRole('status').map((n) => n.textContent ?? '');
    expect(statuses.some((t) => t.includes(UNWATCHED_COPY.capture('Fictional checkout')))).toBe(true);
    expect(UNWATCHED_COPY.capture('X')).toMatch(/no longer being watched/);
    expect(UNWATCHED_COPY.capture('X')).toMatch(/Check it again before relying on the result/);
    const q = screen.getByTestId('result-unwatched');
    expect(q.textContent).toContain(UNWATCHED_COPY.result);
    const card = screen.getByRole('region', { name: 'Crash test result' });
    // The qualifier comes BEFORE the verdict in document order (read first by screen readers too).
    expect(q.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.textContent).not.toContain('Read: Fictional checkout');
  });

  it('captured (still watched): no unwatched wording anywhere', () => {
    const c = ambiguousB();
    const { container } = render(<DecisionFlow capture={{ kind: 'captured', title: 'Fictional checkout', capturedAt: B_NOW }} {...props(c)} />);
    expect(container.textContent).toContain('Read: Fictional checkout');
    expect(container.textContent).not.toMatch(/no longer being watched|Not being watched/);
    expect(screen.queryByTestId('result-unwatched')).toBeNull();
  });
});
