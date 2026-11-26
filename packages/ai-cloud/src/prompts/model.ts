/**
 * The ONE place the public cloud model id is pinned (REVIEW §2.1: never rely on SDK defaults).
 * TO BE VERIFIED against the owner's Firebase project (model list + quota) on the first real
 * synthetic call (IMPLEMENTATION_PLAN §5.3); record the resolved model in the evidence bundle.
 */
export const CLOUD_MODEL_ID = 'gemini-3.5-flash-lite' as const;
export const CLOUD_MODEL_VERIFIED = false as const;
