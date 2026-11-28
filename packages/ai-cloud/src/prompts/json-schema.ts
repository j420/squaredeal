/**
 * Zod → JSON Schema for `responseJsonSchema`. Discriminated unions emit `oneOf`; since every
 * branch has a distinct `const` discriminator the branches are mutually exclusive, so `anyOf`
 * is equivalent and is the more widely supported keyword for structured output. `$schema` is
 * meta-data and dropped. Supported-keyword coverage of the pinned model is TO BE VERIFIED on the
 * first real call (a schema rejection shows up as `sdk_error`, never as fabricated output).
 */
import { z } from 'zod';

/**
 * Size/shape constraints are NOT sent to the model: the Gemini API compiles them into a decoding
 * automaton and rejected the C2 schema on the first real call (28 Nov 2026: HTTP 400 "The specified
 * schema produces a constraint that has too many states"). Every one of them is still enforced
 * locally: the adapter parses the reply with the full Zod schema and the validator re-checks
 * quotes, values and scope, so dropping them here can only make the model's output be REJECTED
 * more often, never accepted more loosely.
 */
const LOCAL_ONLY = new Set(['$schema', 'pattern', 'minLength', 'maxLength', 'minItems', 'maxItems', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'format', 'multipleOf']);

function rewrite(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(rewrite);
  if (v === null || typeof v !== 'object') return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (LOCAL_ONLY.has(k)) continue;
    out[k === 'oneOf' ? 'anyOf' : k] = rewrite(x);
  }
  return out;
}

/** The same cloud-safe rewrite for a schema that is already JSON (e.g. the shared N1 prompt's). */
export function cloudSafeJsonSchema(json: Record<string, unknown>): Record<string, unknown> {
  return rewrite(json) as Record<string, unknown>;
}

export function toCloudJsonSchema(schema: z.ZodType): Record<string, unknown> {
  return rewrite(z.toJSONSchema(schema, { target: 'draft-2020-12' })) as Record<string, unknown>;
}
