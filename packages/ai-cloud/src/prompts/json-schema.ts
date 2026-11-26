/**
 * Zod → JSON Schema for `responseJsonSchema`. Discriminated unions emit `oneOf`; since every
 * branch has a distinct `const` discriminator the branches are mutually exclusive, so `anyOf`
 * is equivalent and is the more widely supported keyword for structured output. `$schema` is
 * meta-data and dropped. Supported-keyword coverage of the pinned model is TO BE VERIFIED on the
 * first real call (a schema rejection shows up as `sdk_error`, never as fabricated output).
 */
import { z } from 'zod';

function rewrite(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(rewrite);
  if (v === null || typeof v !== 'object') return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
    if (k === '$schema') continue;
    out[k === 'oneOf' ? 'anyOf' : k] = rewrite(x);
  }
  return out;
}

export function toCloudJsonSchema(schema: z.ZodType): Record<string, unknown> {
  return rewrite(z.toJSONSchema(schema, { target: 'draft-2020-12' })) as Record<string, unknown>;
}
