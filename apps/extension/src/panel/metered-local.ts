/**
 * F39 (WP2): wraps the panel's local model port and records, per call, the source the adapter
 * reported and the UTF-8 byte SIZE of the approved page text per semantic field (the N1 records'
 * snippet roles). Sizes only — the event holds a fixed-enum key set and integers, never text, ids
 * or addresses. The payload and the outcome pass through unchanged.
 */
import { PAYLOAD_FIELDS, type PayloadField, type PrivacyEvent } from '@sd/ui';
import type { LocalModelPort } from './controller.js';

const enc = new TextEncoder();
const isField = (k: unknown): k is PayloadField => typeof k === 'string' && (PAYLOAD_FIELDS as readonly string[]).includes(k);

/** Byte sizes of the records' text by role; an unknown role counts as 'other'; non-records are ignored. */
export function payloadFieldBytes(payload: unknown): { fieldBytes: Partial<Record<PayloadField, number>>; totalBytes: number } {
  const fieldBytes: Partial<Record<PayloadField, number>> = {};
  let totalBytes = 0;
  if (Array.isArray(payload)) {
    for (const r of payload as unknown[]) {
      if (typeof r !== 'object' || r === null) continue;
      const { role, text } = r as { role?: unknown; text?: unknown };
      if (typeof text !== 'string') continue;
      const f: PayloadField = isField(role) ? role : 'other';
      const n = enc.encode(text).length;
      fieldBytes[f] = (fieldBytes[f] ?? 0) + n;
      totalBytes += n;
    }
  }
  return { fieldBytes, totalBytes };
}

export function meteredLocalPort(inner: LocalModelPort, push: (e: PrivacyEvent) => void, clock: () => number = () => performance.now()): LocalModelPort {
  return {
    async generate(payload: unknown) {
      const sizes = payloadFieldBytes(payload);
      const out = await inner.generate(payload);
      push({ type: 'local_request', source: String(out.source), ok: out.ok, ...sizes, at: clock() });
      return out;
    },
  };
}
