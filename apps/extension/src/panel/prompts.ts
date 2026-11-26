/** G0 health prompt: synthetic input only; proves a real on-device structured call works. */
import { z } from 'zod';
import type { PromptSpec } from '@sd/ai-local';

const Health = z.strictObject({ ok: z.boolean() });
export const HEALTH_PROMPT: PromptSpec<z.infer<typeof Health>> = {
  id: 'G0_health', version: '1',
  system: 'You are a JSON generator. Reply with {"ok": true}. Do not include any other keys.',
  jsonSchema: z.toJSONSchema(Health) as Record<string, unknown>,
  schema: Health, maxInputChars: 500, timeoutMs: 60000,
};
