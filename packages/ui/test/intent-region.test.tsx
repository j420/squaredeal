// @vitest-environment jsdom
/** F21: the user states their region in the requirements form; it is never pre-filled or inferred. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { IntentSchema, type Instant, type Intent } from '@sd/domain';
import { IntentForm, intentSummary } from '../src/index.js';

afterEach(cleanup);
const clock = (): Instant => '2026-11-26T00:00:00Z';
const fillAndConfirm = (): void => {
  fireEvent.change(screen.getByLabelText('Check charges up to (UTC)'), { target: { value: '2027-12-01T00:00' } });
  fireEvent.click(screen.getByRole('button', { name: 'Review requirements' }));
  fireEvent.click(screen.getByRole('button', { name: 'Confirm requirements' }));
};

describe('IntentForm region (F21)', () => {
  it('defaults to "Not stated": the confirmed intent carries no region', () => {
    const onConfirm = vi.fn<(i: Intent) => void>();
    render(<IntentForm onConfirm={onConfirm} clock={clock} />);
    expect((screen.getByLabelText('Your region (optional)') as HTMLSelectElement).value).toBe('');
    fillAndConfirm();
    expect(onConfirm.mock.calls[0]?.[0]).not.toHaveProperty('region');
  });

  it('a chosen region is shown at review and carried in the schema-valid confirmed intent', () => {
    const onConfirm = vi.fn<(i: Intent) => void>();
    render(<IntentForm onConfirm={onConfirm} clock={clock} />);
    fireEvent.change(screen.getByLabelText('Your region (optional)'), { target: { value: 'GB' } });
    fireEvent.change(screen.getByLabelText('Check charges up to (UTC)'), { target: { value: '2027-12-01T00:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review requirements' }));
    expect(screen.getByRole('region', { name: 'Review your requirements' }).textContent).toContain('Your region: United Kingdom. Used only on this device');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm requirements' }));
    const i = onConfirm.mock.calls[0]?.[0];
    expect(i?.region).toBe('GB');
    expect(IntentSchema.safeParse(i).success).toBe(true);
  });

  it('a value outside the list is refused inline (never passed through)', () => {
    const onConfirm = vi.fn();
    render(<IntentForm onConfirm={onConfirm} clock={clock} initial={{ region: 'ZZ' }} />);
    fireEvent.change(screen.getByLabelText('Check charges up to (UTC)'), { target: { value: '2027-12-01T00:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Review requirements' }));
    expect(screen.getAllByRole('alert').map((a) => a.textContent)).toContain('Choose a region from the list, or "Not stated".');
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('summary has no region line when none is stated', () => {
    const base = { id: 'i', revision: 'r1', currency: 'USD', horizonEnd: '2027-12-01T00:00:00Z', recurrencePolicy: 'recurring_ok', explicitlyConfirmed: true, confirmedAt: '2026-11-26T00:00:00Z' } as const;
    expect(intentSummary(base).join(' ')).not.toMatch(/region/i);
    expect(intentSummary({ ...base, region: 'US' }).join(' ')).toContain('Your region: United States.');
  });
});
