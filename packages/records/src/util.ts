/**
 * Small shared helpers: canonical JSON (stable key order) for hashing, SHA-256 via WebCrypto,
 * random opaque identifiers. No network, no storage.
 */

/** Deterministic JSON: object keys sorted recursively; arrays keep order; undefined dropped. */
export function canonicalJson(v: unknown): string {
  return JSON.stringify(sortDeep(v));
}
function sortDeep(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortDeep);
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(o).sort()) if (o[k] !== undefined) out[k] = sortDeep(o[k]);
    return out;
  }
  return v;
}

export function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error('WebCrypto SubtleCrypto unavailable');
  return s;
}

export function toHex(buf: ArrayBuffer | Uint8Array): string {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}

export async function sha256Hex(text: string): Promise<string> {
  return toHex(await subtle().digest('SHA-256', new TextEncoder().encode(text)));
}

const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
/** Opaque random id: prefix + 24 base32 chars (120 bits) from the CSPRNG. */
export function randomId(prefix: 'rcpt_' | 'evt_' | 'rec_'): string {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(24));
  let s = prefix;
  for (const b of bytes) s += B32[b & 31];
  return s;
}
