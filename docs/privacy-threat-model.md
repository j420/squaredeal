# Privacy threat model (G0 scope) — Square Deal private extension

**Asset:** user's checkout text, intent, receipts. **Goal:** none of it leaves the device through Square Deal code by default.

| # | Threat | Control (implemented) | Proof (G0a, container) | Residual / next |
|---|---|---|---|---|
| T1 | SDK cloud fallthrough in `ONLY_ON_DEVICE` (firebase-js-sdk#10635) | Guard invariants 1–3, 7 (ADR-0003) | Node + real-Chrome tests: guard refuses before SDK; zero sink hits | Real Nano device rerun (G0b) |
| T2 | Same, if the guard has a bug | CSP `connect-src 'none'` + `default-src 'none'` (ADR-0004) | Raw SDK attempt in extension page → CSP violation for firebasevertexai host, zero sink hits; control build leaks | — |
| T3 | SDK build without adapter (Node build) | Invariant 7 (`sdk_adapter_absent`) | `node-sdk-build.test.ts` zero fetches | Re-verify on SDK upgrade |
| T4 | Other egress channels from extension pages (img/css/font/iframe/prefetch/beacon/WS/SSE) | `default-src 'none'` CSP | 9/9 security tests; control leaks | — |
| T5 | Service worker egress | Same CSP governs SW (measured) | SW fetch/no-cors/WS blocked, zero hits | Alarms (E) re-test |
| T6 | Content-script egress (merchant origin, CSP does not apply) | No content script yet; lint bans for `src/content/**` | — | G2: static scan + runtime canary capture tests |
| T7 | `countTokens` on private text | Lint `no-restricted-properties` | Lint | — |
| T8 | Cloud/App Check modules in private build | depcruise + ESLint import bans + bundle marker scan | `verify:release` test build OK | Release build BLOCKED on owner config |
| T9 | Test fakes / canaries / probe pages shipped | depcruise `testkit-never-shipped`; release has no test pages; marker scan | Proven sensitive (manual violation flagged) | — |
| T10 | Privacy log leaks content | Events carry ids/counts/durations only | Unit test: no canary in events | — |
| T11 | Prompt injection via merchant text | Untrusted-records framing, strict schema, exact-quote validation, engine decides | Domain ref tests | G2: visibility filter, prose post-filter (ADR-006/007) |
| T12 | Overclaiming privacy | Copy scoped to "extension pages are blocked from making network requests; Chrome may download its model" | Panel test | Video/README review at G5 |

Out of scope: compromised device/profile, malicious extensions with host access, Chrome's own model download/update and sign-in traffic (measured baseline: `accounts.google.com`).
