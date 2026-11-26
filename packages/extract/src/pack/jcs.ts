/**
 * RFC 8785 (JCS) canonical JSON for the subset of JSON that policy packs contain: objects,
 * arrays, strings, booleans, null and SAFE INTEGERS only. Anything else (floats, -0, NaN,
 * undefined, functions, lone surrogates, non-plain objects) throws, so a digest can never be
 * computed over a value whose canonical form we do not implement exactly.
 *
 * - Object keys sorted by UTF-16 code units (RFC 8785 §3.2.3) — JS default string comparison.
 * - No whitespace.
 * - Strings serialised as ECMAScript JSON.stringify does (RFC 8785 §3.2.2.2).
 * - Integers serialised as ECMAScript Number→String (identical to RFC 8785 for safe integers).
 */
export class CanonicalJsonError extends Error {
  constructor(msg: string) { super(msg); this.name = 'CanonicalJsonError'; }
}

const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function str(s: string): string {
  if (LONE_SURROGATE.test(s)) throw new CanonicalJsonError('lone surrogate in string');
  return JSON.stringify(s);
}

export function canonicalize(v: unknown, depth = 0): string {
  if (depth > 32) throw new CanonicalJsonError('nesting too deep');
  if (v === null) return 'null';
  switch (typeof v) {
    case 'boolean': return v ? 'true' : 'false';
    case 'string': return str(v);
    case 'number':
      if (!Number.isSafeInteger(v) || Object.is(v, -0)) throw new CanonicalJsonError('only safe integers are supported');
      return String(v);
    case 'object': {
      if (Array.isArray(v)) return `[${v.map((x) => canonicalize(x, depth + 1)).join(',')}]`;
      const proto = Object.getPrototypeOf(v) as unknown;
      if (proto !== Object.prototype && proto !== null) throw new CanonicalJsonError('non-plain object');
      const rec = v as Record<string, unknown>;
      const keys = Object.keys(rec).sort();
      return `{${keys.map((k) => {
        if (rec[k] === undefined) throw new CanonicalJsonError(`undefined value at key ${k}`);
        return `${str(k)}:${canonicalize(rec[k], depth + 1)}`;
      }).join(',')}}`;
    }
    default: throw new CanonicalJsonError(`unsupported type ${typeof v}`);
  }
}

export async function sha256Hex(data: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** `sha256:<hex>` over the UTF-8 bytes of the JCS form. */
export async function jcsDigest(v: unknown): Promise<string> {
  return `sha256:${await sha256Hex(canonicalize(v))}`;
}

/** FNV-1a 32-bit — for short deterministic ids only (NOT an integrity check). */
export function fnv1a32(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}
