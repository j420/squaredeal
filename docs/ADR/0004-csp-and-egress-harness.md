# ADR-0004 — Extension CSP and the egress test harness

**Status:** Accepted (G0a).

**CSP** (single source `apps/extension/csp.mjs`, asserted by test and `verify:release`):
`default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; frame-ancestors 'none'; worker-src 'self'; manifest-src 'none'; media-src 'none'; require-trusted-types-for 'script'; trusted-types 'none'`

Measured in Chrome for Testing 158 (container): `connect-src 'none'` alone let `<img>` egress through — hence `default-src 'none'`. The extension_pages CSP also governs the MV3 service worker (SW fetch, no-cors fetch blocked). It does **not** govern content scripts (none exist yet; G2 adds static bans + runtime canaries). Zod runs `jitless` (its `Function("")` probe is otherwise blocked and logged). Trusted Types `'none'` works with the current panel (no HTML sinks).

**Harness** (`tests/security/`): Chrome launched with `--host-resolver-rules=MAP * 127.0.0.1:<sink>` and `--no-proxy-server`; a raw TCP sink records every connection, HTTP request line and TLS SNI. Leak = plaintext canary, any probe/Firebase/Google-AI/App-Check/reCAPTCHA host, or **any host not present in a no-extension baseline run measured in the same session** (differential oracle; observed baseline: `accounts.google.com`, Chrome's own sign-in service). CSP-blocked attempts are invisible to Playwright request events, so in-page `securitypolicyviolation` events are collected as a second oracle.

**Sensitivity:** the `control` build (identical code, CSP removed) must leak every channel and the raw SDK call to the sink; the suite fails otherwise.

**Limits:** headless Chromium in a container, no real Nano model; a real-Chrome rerun on owner hardware is part of G0b. Browser-managed model download traffic is out of scope of extension egress and is reported separately.
