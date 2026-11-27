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
| T13 | Navigation egress not governed by CSP: `window.open`, `chrome.tabs.create/update`, `chrome.windows.create`, link clicks, `location.*` (found by independent review; VERIFIED leaking a canary under the CSP) | Runtime hardening in `boot.ts` (window.open/tabs/windows disabled, external link activation cancelled); ESLint bans incl. `open`, `location`, `chrome.tabs/windows/downloads/identity/webRequest`, URL-bearing property/attribute writes; bundle scan | Control leaks winopen/tabscreate/anchor; test build blocks them, zero hits | `location.*` assignment cannot be intercepted at runtime → static-only (lint + review) |
| T14 | WebRTC (STUN/ICE over UDP) — not governed by CSP (VERIFIED by review) | `RTCPeerConnection` & friends removed at boot; lint ban; bundle scan | Control: STUN with canary ufrag reaches UDP sink; test build: constructor unavailable, zero UDP hits | — |
| T15 | Release audit holes: extra permissions, stale tree, synthetic config | Exact permission allowlist; no host/optional perms/content_scripts without ADR; source-hash stamp; synthetic-config markers fail release | Verified by mutating a release (nativeMessaging/downloads/host perms → FAIL; changed source → stale FAIL; synthetic config → FAIL) | — |
| T16 | F25 "Show on page" reveals what the user inspected, and changes the page's selection | User-initiated only (a click in the panel, current result only); read-only: Selection `removeAllRanges`+`addRange` and one `scrollIntoView`, nothing else (no CSS, DOM write, focus or listener); refused when focus is in an editable field (`focus_in_field`); the range Square Deal set is never read back by F08 (`square_deal_selection`) | `tests/e2e/panel-show-on-page.spec.ts` (zero store mutations/focus events/egress), listener audit, single-site bundle check | **Residual (accepted):** the merchant page CAN observe the resulting `selectionchange` and scroll, so it can learn which clause the user inspected; and the user's existing selection on the page is replaced |
| T12 | Overclaiming privacy | Copy scoped to "extension pages are blocked from making network requests; Chrome may download its model" | Panel test | Video/README review at G5 |

Known harness blind spots (documented, not silently covered): DNS lookups (host-resolver-rules short-circuits DNS), QUIC/DoH, TLS payload to the browser-baseline host `accounts.google.com` (covered instead by the CSP-violation oracle), plain-HTTP bodies sent after headers in separate segments.

Out of scope: compromised device/profile, malicious extensions with host access, Chrome's own model download/update and sign-in traffic (measured baseline: `accounts.google.com`).
