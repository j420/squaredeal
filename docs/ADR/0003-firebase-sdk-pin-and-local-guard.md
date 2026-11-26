# ADR-0003 — Firebase SDK pin and the guarded on-device adapter

**Status:** Accepted (G0a). Re-verify on any SDK upgrade.

**Pin:** `firebase@13.4.0` (→ `@firebase/ai@3.1.0`, `@firebase/app@0.16.7`), exact. Lifecycle scripts of `@firebase/util` and `protobufjs` are intentionally not run (pnpm `onlyBuiltDependencies: []`); the extension passes its web config explicitly.

**Verified facts (source + runtime, 26 Nov 2026):**
1. `ONLY_ON_DEVICE` with no `LanguageModel` global sends the prompt to `firebasevertexai.googleapis.com` (firebase-js-sdk#10635, fix PR #10643 unmerged). Reproduced in Node (`packages/ai-local/test/guarded-adapter.browser-sdk.test.ts`, control test) and **inside a real extension page in Chrome 158** (control build: TLS to `firebasevertexai.googleapis.com` reached the sink; `tests/security/egress.spec.ts`).
2. `initializeDeviceModel()` resolves silently when the API is missing → never treated as readiness.
3. **New:** under Node export conditions `@firebase/ai` resolves to `index.node.mjs`, whose AI service is constructed **without** the Chrome adapter factory, so every call goes to the cloud regardless of mode or globals. A `LanguageModel` check alone cannot detect this.
4. On device, `systemInstruction`, `generationConfig`, tools are ignored; only `onDeviceParams.createOptions` and `promptOptions.responseConstraint` (plain JSON Schema) apply. The SDK default `expectedInputs` adds `image`.
5. `initializeApp`/`getAI`/`getGenerativeModel` make no network request.

**Decision — `GuardedLocalModel` invariants (packages/ai-local/src/guarded-adapter.ts):**
1. No model object unless `LanguageModel.availability(text-only)` permits it.
2. Re-check the global immediately before every SDK call.
3. Mode is hard-coded `ONLY_ON_DEVICE`; no mode parameter exists.
4. Results with `inferenceSource !== 'on_device'` are discarded (`source_mismatch`) — detection, not prevention.
5. No `countTokens` (lint-banned); no retries across inference paths.
6. JSON parse + strict Zod schema; callers still validate evidence refs.
7. **After creation the model must carry an on-device adapter in `ONLY_ON_DEVICE` mode** (reads the SDK-internal `chromeAdapter` field of the pinned version). Absent/renamed → refuse (`sdk_adapter_absent`). Fails closed on SDK drift.
System text goes through `createOptions.initialPrompts`; schema via `z.toJSONSchema`; `expectedInputs/Outputs` text-only `en`; `automaticDataCollectionEnabled:false`.

**Prevention is the CSP (ADR-0004);** the guard keeps the attempt from ever being made. Both are tested independently.

**Consequences:** the extension never uses App Check (its provider injects remote reCAPTCHA script) and is never cloud-capable. Test projects run the SDK's browser ESM build explicitly (vitest alias), plus a Node-build test proving invariant 7 refuses.
