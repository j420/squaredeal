import { useEffect, useState, type ReactElement } from 'react';
import { DemoClock } from './App';
import './invoice.css';
import { INVOICE_MERCHANT, formatRate, invoiceFor, isInvoiceHash, money, parseInvoiceHash, toInvoiceHash } from './invoice-model';

/**
 * Fictional invoice page (F43). Read-only: no form, no inputs that collect anything, no payment.
 * The demo clock moves the invoice date and billing month; the fragment is kept in sync (never sent).
 */
export function InvoiceApp({ onOpenCheckout }: { onOpenCheckout?: () => void } = {}): ReactElement {
  const [booted] = useState(() => parseInvoiceHash(window.location.hash, Date.now()));
  const [clockMs, setClockMs] = useState(booted.clockMs);
  const [problems, setProblems] = useState<string[]>(booted.problems);

  useEffect(() => {
    const h = toInvoiceHash(clockMs);
    if (window.location.hash !== h) window.history.replaceState(null, '', h);
  }, [clockMs]);
  useEffect(() => {
    const onHash = (): void => {
      if (!isInvoiceHash(window.location.hash)) return; // another route: Root unmounts this page; never rewrite its hash
      const p = parseInvoiceHash(window.location.hash, Date.now());
      setProblems(p.problems); setClockMs(p.clockMs);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const inv = invoiceFor(clockMs);
  return (
    <>
      <header>
        <p className="banner" role="note">
          <strong>Fictional demo store — no real payments, no real accounts.</strong>{' '}
          Every company, product and price on this page is made up for testing Square Deal.
        </p>
      </header>
      <div className="layout">
        <main className="checkout invoice" id="invoice">
          <header className="merchant">
            <p className="merchant-name">{INVOICE_MERCHANT}</p>
            <p className="merchant-step">Invoice (demo)</p>
          </header>
          <section className="card" aria-labelledby="invoice-h">
            <h1 id="invoice-h">Invoice {inv.number}</h1>
            <dl className="lines" data-testid="invoice-meta">
              <div><dt>Invoice date</dt><dd>{inv.issued}</dd></div>
              <div><dt>Billing period</dt><dd>{inv.periodStart} to {inv.periodEnd}</dd></div>
              <div><dt>Paid with</dt><dd>{inv.paidWith}</dd></div>
            </dl>
          </section>
          <section className="card summary" aria-labelledby="invoice-lines-h">
            <h2 id="invoice-lines-h">Charges</h2>
            <table className="invoice-lines" data-testid="invoice-lines">
              <thead><tr><th scope="col">Item</th><th scope="col">Description</th><th scope="col">Amount</th></tr></thead>
              <tbody>
                {inv.lines.map((l) => <tr key={l.label}><th scope="row">{l.label}</th><td>{l.detail}</td><td>{money(l.cents)}</td></tr>)}
              </tbody>
              <tfoot>
                <tr><th scope="row" colSpan={2}>Subtotal</th><td>{money(inv.subtotal)}</td></tr>
                <tr><th scope="row" colSpan={2}>Sales tax ({formatRate(inv.taxBasisPoints)})</th><td>{money(inv.tax)}</td></tr>
                <tr><th scope="row" colSpan={2}>Total charged</th><td data-testid="invoice-total">{money(inv.total)}</td></tr>
              </tfoot>
            </table>
            {inv.notes.map((n) => <p className="fine-print" key={n}>{n}</p>)}
          </section>
        </main>

        <aside className="controls" aria-labelledby="invoice-controls-h" data-sd-demo-controls="">
          <h2 id="invoice-controls-h">Demo controls</h2>
          <p className="hint">These controls change this fictional page only. Nothing is sent anywhere.</p>
          {problems.length > 0 && (
            <p className="notice" role="status">
              This link had an unknown {problems.join(', ')} value, so the default was used.{' '}
              <button type="button" className="link-button" onClick={() => setProblems([])}>Dismiss</button>
            </p>
          )}
          <DemoClock clockMs={clockMs} dispatch={(a) => { if (a.type === 'clock') setClockMs(a.ms); }} />
          {onOpenCheckout && (
            <div className="control">
              <button type="button" onClick={onOpenCheckout}>Back to the fictional checkout</button>
            </div>
          )}
        </aside>
      </div>
    </>
  );
}
