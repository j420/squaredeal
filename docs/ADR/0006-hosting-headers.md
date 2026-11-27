# ADR-0006 — Hosting security headers (store vs studio)

**Status:** Accepted (lane A, 26 Nov). Verified only syntactically until the owner deploys (G0c/O4).

- `/store/**` (fictional test store, F43/F28): `connect-src 'none'`, `script-src 'self'` — the store and the judge's free edits can never be sent anywhere by the page.
- `/studio/**` (public policy studio, G3): only the Firebase AI Logic, App Check, Remote Config (kill switch) and Installations hosts, plus reCAPTCHA script/frame hosts required by the App Check provider. Studio sends only allowlisted synthetic documents (packages/ai-cloud).
- All paths: `Referrer-Policy: no-referrer`, `nosniff`, restrictive `Permissions-Policy`, COOP same-origin, `frame-ancestors 'none'`.
- Hosts must be re-checked against the deployed studio's real traffic (browser devtools) during G0c; any additional host needs an ADR update, never a wildcard.
- `/hybrid/**` (D1 hybrid fixture route): only the Firebase AI Logic and App Check hosts in `connect-src`, plus the reCAPTCHA script/frame hosts. See ADR-0008.
