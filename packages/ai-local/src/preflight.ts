/**
 * Capability guard (F27, ADR-003). Runs BEFORE any Firebase model object exists.
 *
 * Why: in firebase@13.4.0 / @firebase/ai@3.1.0, getGenerativeModel() freezes the Chrome adapter
 * at creation time, and generateContent() with no adapter goes to the CLOUD even in
 * ONLY_ON_DEVICE mode (firebase-js-sdk#10635, fix PR #10643 unmerged as of 26 Nov 2026).
 * initializeDeviceModel() also resolves silently when LanguageModel is missing, so it cannot be
 * used as a readiness signal. This module is the only place that decides "local is usable".
 *
 * This is a capability check, not inference: it calls LanguageModel.availability() only.
 */
import type { LocalCapability } from '@sd/domain';

/** Text-only, English. The SDK default would add {type:'image'}, changing availability. */
export function textOnlyCreateOptions(): { expectedInputs: { type: 'text'; languages: string[] }[]; expectedOutputs: { type: 'text'; languages: string[] }[] } {
  return { expectedInputs: [{ type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] };
}

type AvailabilityFn = (opts: unknown) => Promise<string>;
type LanguageModelLike = { availability?: AvailabilityFn };

/** Read the global without triggering getters on unrelated objects. */
export function languageModelGlobal(g: object = globalThis): LanguageModelLike | undefined {
  const lm = (g as { LanguageModel?: unknown }).LanguageModel;
  if (typeof lm !== 'function' && (typeof lm !== 'object' || lm === null)) return undefined;
  return lm as LanguageModelLike;
}

export async function checkLocalCapability(g: object = globalThis): Promise<LocalCapability> {
  const lm = languageModelGlobal(g);
  if (!lm) return { state: 'api_missing' };
  if (typeof lm.availability !== 'function') return { state: 'api_missing' };
  let a: unknown;
  try {
    a = await lm.availability(textOnlyCreateOptions());
  } catch (e) {
    return { state: 'error', message: e instanceof Error ? e.name : 'availability_failed' };
  }
  switch (a) {
    case 'available': return { state: 'available' };
    case 'downloadable': return { state: 'downloadable' };
    case 'downloading': return { state: 'downloading' };
    case 'unavailable': return { state: 'unavailable' };
    default: return { state: 'error', message: 'unexpected_availability_value' };
  }
}

/** F41 N6 picture check: image + English text in, English text out (the inputs a cropped-image verdict would need). */
export function imageCreateOptions(): { expectedInputs: ({ type: 'image' } | { type: 'text'; languages: string[] })[]; expectedOutputs: { type: 'text'; languages: string[] }[] } {
  return { expectedInputs: [{ type: 'image' }, { type: 'text', languages: ['en'] }], expectedOutputs: [{ type: 'text', languages: ['en'] }] };
}

/**
 * F41 picture-check availability (capability guard only). Calls LanguageModel.availability() with
 * image input and NOTHING else: no model object, no session, no download, no image, no page content.
 * The N6 verdict itself is not built (needs a real multimodal Nano run, G0b); callers use this only
 * to state that the picture check is unavailable, and keep the measured subset unchanged.
 */
export async function checkImageCapability(g: object = globalThis): Promise<LocalCapability> {
  const lm = languageModelGlobal(g);
  if (!lm || typeof lm.availability !== 'function') return { state: 'api_missing' };
  let a: unknown;
  try { a = await lm.availability(imageCreateOptions()); } catch (e) {
    return { state: 'error', message: e instanceof Error ? e.name : 'availability_failed' };
  }
  switch (a) {
    case 'available': return { state: 'available' };
    case 'downloadable': return { state: 'downloadable' };
    case 'downloading': return { state: 'downloading' };
    case 'unavailable': return { state: 'unavailable' };
    default: return { state: 'error', message: 'unexpected_availability_value' };
  }
}

/** Only these states permit creating a Firebase model object at all. */
export function permitsModelCreation(c: LocalCapability): boolean {
  return c.state === 'available' || c.state === 'downloadable' || c.state === 'downloading';
}
