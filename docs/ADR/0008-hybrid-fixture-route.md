# ADR-0008 — Hosted hybrid fixture route (`/hybrid/`, spec prompt D1)

**Status:** Accepted (built 27 Nov 2026). Real `on_device` / `in_cloud` runs are NOT RUN until the owner's Firebase config exists (G0c §5b, G0b step 10).

**Context.** IMPLEMENTATION_PLAN §AI allows `PREFER_ON_DEVICE` "only for fixed synthetic demo inputs". REVIEW_AND_PLAN §2.3 asks for one surface that shows both `on_device` and `in_cloud` sources without private data touching the cloud. The submission-readiness audit (27 Nov, A12/C) found no `PREFER_*` mode anywhere in the code. The judging criterion is how effectively the project uses Firebase AI Logic hybrid inference.

**Decision.**
1. **Separate page** `apps/web/hybrid/` (Vite input `hybrid`, served at `/hybrid/`). It is not the store or the preview: those keep `connect-src 'none'`.
2. **Inputs** are only `HYBRID_FIXTURES` (`apps/web/hybrid/src/fixtures.ts`): four fictional checkout captures with fixed dates, chosen by radio button. They hold no expected answers. There is no text input, no page capture, no URL, and no message channel to the extension.
3. **Build-time allowlist** (`apps/web/hybrid/src/allowlist.ts`): literal SHA-256 digests per fixture id, of (a) the exact UTF-8 payload sent to the model and (b) the whole fixture (capture, intent, clock, plan). `verifyFixture` recomputes both before any call. `HybridFixtureModel` re-checks the payload digest before creating any Firebase model object. A tampered or unknown fixture makes zero model calls (unit tests and real-SDK tests). `allowlist.test.ts` fails on drift and prints the recomputed table, so changing a fixture needs a deliberate allowlist update.
4. **SDK use** (`packages/ai-cloud/src/hybrid-fixture-adapter.ts`, `firebase@13.4.0` / `@firebase/ai@3.1.0`):
   - `getGenerativeModel(ai, { mode, onDeviceParams, inCloudParams })`, with `mode` limited to `PREFER_ON_DEVICE` (default) or `ONLY_IN_CLOUD` (comparison button). There is no `ONLY_ON_DEVICE` and no private mode.
   - On device: the system text goes in `createOptions.initialPrompts`, with text-only `en` expected inputs and outputs and `promptOptions.responseConstraint` (ADR-0003 fact 4).
   - In the cloud: pinned `CLOUD_MODEL_ID`, `systemInstruction`, and `responseMimeType`/`responseJsonSchema` without sampling parameters.
   - `getAI(app, { backend: GoogleAIBackend, useLimitedUseAppCheckTokens: true })`.
   - The prompt is the same N1 extraction prompt and schema the extension uses on device.
5. **Source label** = `response.inferenceSource` only. A missing value is discarded (`source_mismatch`, never labelled). An `ONLY_IN_CLOUD` result that is not `in_cloud` is discarded. The UI says the label is for transparency and is **not a privacy safeguard**. Privacy here rests on (2)+(3): only synthetic fixtures can be sent.
6. **Model output is untrusted.** `validateProposal` (strict schema, exact quote in the fixture, scope, value re-derived from the quote) runs first. The page then shows per field: rules value, model value, and agree / disagree / model only / rules only / rejected (with reason). The pure engine runs on the rules-only claims and on rules + validated model claims (disagreements compile to conflicts), and the page says whether the outcomes are the same.
7. **App Check / init** is shared with the studio (`apps/web/shared/firebase-public.ts`): `parseStudioEnv` → `initializeApp` (name `hybrid-fixture-route`, `automaticDataCollectionEnabled: false`) → `initializeAppCheck(ReCaptchaEnterpriseProvider)`. The debug provider is DEV-only. Without owner config there is no app, no App Check and no model; the page shows "Not configured".
8. **Boundaries.**
   - dependency-cruiser `hybrid-route-public-only`: `apps/web/(hybrid|shared)` must not import `apps/extension`, `packages/(ai-local|records|testkit)` or the other pages' sources.
   - `extension-no-web`: `apps/extension` must not import `apps/web`. The existing rules `extension-no-cloud` and `web-no-local-ai` still apply.
   - ESLint: network-API bans (`fetch`, XHR, `sendBeacon`, `location`, `countTokens`, …) and import bans (ai-local, extension, records, test kit, other pages) on `apps/web/hybrid/src` and `apps/web/shared`. The private-code import ban now also covers `web/hybrid`, `web/shared` and `web/studio`.
   - Both tools were checked for sensitivity with probe imports.

**CSP (`firebase.json`, `/hybrid/**` only).** No other path changes. Store, preview and studio keep their policies, and the extension CSP is untouched.
```
default-src 'none'; script-src 'self' https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/;
style-src 'self'; img-src 'self' data:; font-src 'none';
connect-src https://firebasevertexai.googleapis.com https://content-firebaseappcheck.googleapis.com;
frame-src https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/; form-action 'none'; base-uri 'none';
frame-ancestors 'none'; object-src 'none'; manifest-src 'none'; media-src 'none'; worker-src 'none'
```
- This is narrower than the studio's: no `'self'`, no Remote Config and no Installations in `connect-src`, because this route uses neither.
- The reCAPTCHA hosts are what the App Check provider loads. On-device inference needs no network.
- Trusted Types are not required, as on the studio: the App Check provider injects the reCAPTCHA script.
- Re-check against the deployed page's real traffic in G0c §5b. Any additional host needs an update to this ADR, never a wildcard.

**Verified in this container** (`apps/web/hybrid/test/hybrid-route.spec.ts`, Chromium 158, served with the exact header above):
- With no config: zero non-origin requests, no CSP violation, no `chrome.runtime` or window `message` use, and no extension, private-adapter or test-kit markers in the loaded bundles.
- With a synthetic non-working config and every external request aborted or answered by a labelled test-only stub:
  - Only the reCAPTCHA, App Check and Firebase AI Logic hosts are attempted.
  - No model request happens before the click.
  - A failed App Check exchange means no model request at all.
  - The one model request carries the App Check header and exactly an allowlisted fixture payload. `x-goog-api-client` contains `hybrid`, and PREFER_ON_DEVICE fell back to the cloud because this Chromium has no usable on-device model.

**Not verified:** real Gemini Nano on this route, a real cloud response, real App Check enforcement, and the reCAPTCHA host list on the deployed origin.

**Consequences.** One page shows both SDK-reported sources (`on_device` × n, `in_cloud` × m) when run on a Nano-capable Chrome. Private checkout text still goes only through the extension's `ONLY_ON_DEVICE` guarded adapter. `PREFER_ON_DEVICE` is never used for private data.
