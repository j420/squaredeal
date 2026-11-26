/**
 * In-memory change notifier around the panel's RecordStore (F38/F46 mounting). It forwards every
 * call unchanged to the wrapped store and, after a successful write, tells the panel what changed
 * so "My subscriptions" and the open record can re-read. No storage of its own, nothing sent.
 */
import type { RecordStore } from '@sd/records';

export type RecordChange =
  | { kind: 'saved' | 'event' | 'deleted'; receiptId: string }
  | { kind: 'deleted_all' };

export function observeRecords(inner: RecordStore, onChange: (c: RecordChange) => void): RecordStore {
  return {
    get persistence() { return inner.persistence; },
    get mode() { return inner.mode; },
    saveReceipt: async (r, evidence) => { await inner.saveReceipt(r, evidence); onChange({ kind: 'saved', receiptId: r.receiptId }); },
    loadReceipt: (id) => inner.loadReceipt(id),
    appendEvent: async (e) => { const out = await inner.appendEvent(e); onChange({ kind: 'event', receiptId: e.receiptId }); return out; },
    listReceiptIds: () => inner.listReceiptIds(),
    deleteReceipt: async (id) => { await inner.deleteReceipt(id); onChange({ kind: 'deleted', receiptId: id }); },
    deleteAll: async () => { await inner.deleteAll(); onChange({ kind: 'deleted_all' }); },
    exportReceipt: (id) => inner.exportReceipt(id),
    close: () => inner.close(),
  };
}
