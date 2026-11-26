# ADR-0002 — Machine-enforced boundaries

**Status:** Accepted (G0a).

- `dependency-cruiser@18.7.2` rules in `.dependency-cruiser.cjs`: domain is a leaf; engine imports only domain; ai-local ⟂ ai-cloud; extension never reaches ai-cloud or App Check / Remote Config / Analytics / Installations / Auth / Firestore / Functions / Storage modules; testkit never imported from any `src`; `src` never imports `test/` / oracle files; no cycles.
- Sensitivity proven manually on 26 Nov: a temporary `apps/extension/src` import of `@sd/testkit` produced `error testkit-never-shipped` (exit non-zero).
- ESLint (`eslint.config.js`): engine/domain banned from fetch/DOM/storage/chrome/`Date.now`/`new Date()`/`Math.random`; extension + ai-local banned from fetch/XHR/WebSocket/EventSource/Image/sendBeacon/window.open/postMessage, `countTokens`, HTML sinks, and non-`firebase/app|ai` Firebase modules; content scripts additionally banned from `src`/`href`/navigation.
- Post-build audit `scripts/verify-release.mjs`: exact CSP, manifest key allowlist, no `web_accessible_resources`, `externally_connectable:{ids:[]}`, no test pages / fakes / canaries / oracle markers / reCAPTCHA / debug-token / Installations / Remote Config / Analytics / Auth / Firestore markers, no `eval`/`new Function(`.
