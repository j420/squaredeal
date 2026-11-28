/**
 * The ONE place the public cloud model id is pinned (REVIEW §2.1: never rely on SDK defaults).
 * Verified 28 Nov 2026 on the owner's Firebase project: a real C1 generateContent request for this id
 * on the hosted preview (App Check reCAPTCHA Enterprise) returned a response the SDK labelled
 * in_cloud. The SDK does not report the serving model version, so the UI says "requested and
 * accepted", never which exact version served it.
 */
export const CLOUD_MODEL_ID = 'gemini-3.5-flash-lite' as const;
export const CLOUD_MODEL_VERIFIED = true as const;
