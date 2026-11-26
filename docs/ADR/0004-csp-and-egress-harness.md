# ADR-0004 — Extension CSP and the egress test harness

**Status:** Accepted (G0a).

**CSP** (single source `apps/extension/csp.mjs`, asserted by test and `verify:release`):
`default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; frame-ancestors 'none'; worker-src 'self'; manifest-src 'none'; media-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'`

Measured in Chrome for Testing 158 (container): `connect-src 'none'` alone let `<img>` egress through — hence `default-src 'none'`. The extension_pages CSP also governs the MV3 service worker (SW fetch, no-cors fetch blocked). It does **not** govern content scripts (none exist yet; G2 adds static bans + runtime canaries). Zod runs `jitless` (its `Function("")` probe is otherwise blocked and logged). Trusted Types `'none'` works with the current panel (no HTML sinks).

**Harness** (`tests/security/`): Chrome launched with `--host-resolver-rules=MAP * 127.0.0.1:<sink>` and `--no-proxy-server`; a raw TCP sink records every connection, HTTP request line and TLS SNI. Leak = plaintext canary, any probe/Firebase/Google-AI/App-Check/reCAPTCHA host, or **any host not present in a no-extension baseline run measured in the same session** (differential oracle; observed baseline: `accounts.google.com`, Chrome's own sign-in service). CSP-blocked attempts are invisible to Playwright request events, so in-page `securitypolicyviolation` events are collected as a second oracle.

**Sensitivity:** the `control` build (identical code, CSP removed) must leak every channel and the raw SDK call to the sink; the suite fails otherwise.

**Review follow-up (26 Nov, independent four-eyes review):** CSP does not govern navigation (`window.open`, `chrome.tabs.create`, link clicks) or WebRTC — both verified leaking a canary under the CSP. Added: runtime hardening in `apps/extension/src/panel/boot.ts` (skipped only in the control build via the build constant `__SD_DISABLE_HARDENING__`, asserted present in shipped bundles by `verify:release`), ESLint bans, bundle scan, navigation + WebRTC probes, a UDP sink, all-channel positive controls, the same leak oracle asserted to fire on the control build, and a CSP-oracle probe to the baseline host `accounts.google.com`. `verify:release` now enforces an exact permission allowlist and a source-hash build stamp.

**Deviations from REVIEW §2.2 harness spec:** no CDP `Audits` collector on the SW target and no `context.on('request')`/`page.on('websocket')` collectors — the ground-truth TCP+UDP sink plus in-page `securitypolicyviolation` events cover the same attempts for G0a scope. Content-script probes are deferred to G2 (no content script exists yet).

**Limits:** headless Chromium in a container, no real Nano model; a real-Chrome rerun on owner hardware is part of G0b. Browser-managed model download traffic is out of scope of extension egress and is reported separately.
