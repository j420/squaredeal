# Privacy statement (draft, hackathon release)

This statement describes the code in this repository and how it has been tested. It is scoped to what
[`STATUS.md`](STATUS.md) and the tests show. Where something has not been verified, this page says so.

Square Deal has two separate parts with different privacy rules:

- the **extension**, which handles private data on your device; and
- the hosted **policy studio** and **fictional test store**, which handle only public or synthetic content.

## Extension: what is read, and when

- **Only when you click.** Nothing is read until you click **Check this page** in the panel. The
  extension has no content script that runs automatically. On your click, it injects its capture script
  into the one tab you chose. It uses the permissions `activeTab`, `scripting` and `sidePanel`, and has
  no host permissions (checked by test and by `verify:release`).
- **What is read.** Visible text blocks on the page, labels and checked state of controls (for example
  plan radios and add-on checkboxes), the page title, and the site origin.
- **What is not read.** Input field values, editable text, hidden elements (kept only as "suspicious"
  text that can never support a result), URL query strings and fragments, and cross-origin frames.
- **Redaction.** Before text leaves the page's content script, a heuristic redactor replaces email
  addresses, phone numbers, card-like numbers and some address patterns. It over-redacts on purpose.
- **After a check.** The capture script watches for changes to the page so it can tell the panel
  "page changed — check again". The notice carries only a revision hash, not page text. The script stops
  when the page is closed or navigated away.

Tests: [`tests/e2e/capture-content.spec.ts`](../tests/e2e/capture-content.spec.ts),
[`tests/e2e/capture-review.spec.ts`](../tests/e2e/capture-review.spec.ts),
[`tests/e2e/capture-pure.spec.ts`](../tests/e2e/capture-pure.spec.ts).

## Extension: where it is processed

- **On your device.** Facts are proposed either by deterministic rules or, if Chrome's on-device model
  is available, by Gemini Nano through Firebase AI Logic in `ONLY_ON_DEVICE` mode. A pure engine with no
  AI then computes every result from validated facts.
- **No cloud fallback.** Firebase SDK issue #10635 can send `ONLY_ON_DEVICE` prompts to the cloud when
  the on-device API is missing. Square Deal guards against this. It checks the on-device model *before*
  creating the Firebase model object and refuses if the check fails, falling back to rules only. It
  rejects any result not marked as on-device. It never calls `countTokens` on private text.
- **Network blocked on Square Deal's own pages.** The extension's pages and service worker run under a
  CSP with `default-src 'none'` and `connect-src 'none'`. Opening windows, creating tabs, navigating
  through links and WebRTC are disabled at runtime, because the CSP does not cover them. The capture
  script contains no network code. This is enforced by lint bans and a scan of the built file.
- **What Chrome does is separate.** Setting up the on-device model asks Chrome to download it. Chrome,
  not Square Deal, contacts Google for that. Chrome also has its own sign-in and update traffic.

**Real on-device inference has not been run yet** (G0b BLOCKED on the owner's hardware run). All
results so far come from the rules-only path.

## What never leaves your device through Square Deal code

The checkout text, your stated intent (budget, dates, preferences), the results, and your records.
Square Deal has no server for them, no cloud adapter in the extension, and no analytics.

How this was tested (build container, real Chromium via Playwright, a local "sink" that receives all
outgoing traffic; [ADR-0004](ADR/0004-csp-and-egress-harness.md)):

- [`tests/security/egress.spec.ts`](../tests/security/egress.spec.ts):
  - the guard refuses when the on-device API is missing;
  - a raw SDK call that would fall back to the cloud is blocked by the CSP;
  - nine CSP-governed channels (including fetch, beacon, WebSocket, images, styles, fonts, iframes,
    prefetch and server-sent events) are blocked from extension pages;
  - service-worker requests are blocked;
  - window opening, tab creation, link clicks and WebRTC are disabled.

  Every check passes with zero canary hits at the sink. A control build with the CSP removed leaks on
  all of these, which proves the test can see leaks.
- [`tests/security/content-egress.spec.ts`](../tests/security/content-egress.spec.ts): capture plus live
  change watching on canary-laden pages sends nothing beyond the browser baseline. A deliberate probe
  from the content-script world *does* reach the sink, which shows content scripts are not protected by
  the CSP and why they are kept free of network code.
- [`tests/e2e/panel-flow.spec.ts`](../tests/e2e/panel-flow.spec.ts) and
  [`tests/e2e/panel-records.spec.ts`](../tests/e2e/panel-records.spec.ts): the full panel flow (check →
  decision → page change → record → reminder download) with no page text and no AI/Firebase host at the sink.
- [`packages/ai-local/test/`](../packages/ai-local/test/): the guard against the real SDK browser build,
  with a control test that shows the SDK's cloud fallthrough when the guard is bypassed.
- The privacy log behind the panel's meter holds only ids, counts and durations. A unit test checks that
  it contains no canary text.

We do not claim "zero network bytes". The claim is narrower: Square Deal's extension pages and service
worker are blocked from making network requests, and in these tests no canary content reached the sink.

## Storage

- **Memory only, for now.** The panel keeps records in memory, and they are gone when the panel closes.
  Nothing is written to disk.
- An encrypted IndexedDB store (AES-GCM, a non-extractable key, AAD binding and a per-receipt hash
  chain) is implemented. It passed restart and tamper tests in Playwright's Chromium. It stays off until
  a restart test on the owner's desktop Chrome passes (NOT RUN).
- A downloaded calendar reminder (.ics) is a file you save yourself. Tests check that it contains no URL,
  attachment, attendee or organizer fields.

## Cloud: the policy studio only

- The studio is a separate web app on Firebase Hosting. It sends text to a cloud Gemini model through
  Firebase AI Logic, protected by App Check.
- It sends only **allowlisted synthetic or public policy text**, such as the fictional
  "Fictional Fitness Plus" and "Fictional Meal Box" terms in `packages/ai-cloud/src/public-corpus.ts`,
  plus fixed enum tokens. It never receives anything from the extension.
- Hosting gives the studio a CSP that allows only the Firebase AI Logic, App Check, Remote Config,
  Installations and reCAPTCHA hosts ([ADR-0006](ADR/0006-hosting-headers.md)).
- **No real cloud call has been made yet** (G0c BLOCKED). Hosting is not deployed.

## Fictional test store

The store is a static page with fictional merchants. Its hosting CSP has `connect-src 'none'`, so text
you edit there cannot be sent anywhere by the page. It has no forms, and its card and email fields are
disabled demo fields. See [`tests/e2e/store-privacy.spec.ts`](../tests/e2e/store-privacy.spec.ts).

## Telemetry

None. No analytics, crash reporting or usage metrics are collected. Firebase Analytics is not used, and
the extension build is checked for Analytics, Installations and Remote Config markers.

## Residual risks and blind spots

From [`privacy-threat-model.md`](privacy-threat-model.md):

- The harness does not observe DNS lookups, QUIC/DoH, or the TLS payload to Chrome's own baseline host
  (`accounts.google.com`, covered instead by a CSP-violation check). It may miss plain-HTTP bodies sent
  in a separate segment after the headers.
- `location.*` assignments cannot be blocked at runtime. They are controlled by lint and review only.
- Prompt injection through merchant text is mitigated, not eliminated. Mitigations: treating page text
  as untrusted, a strict schema, exact-quote validation, dropping hidden text, and the engine deciding
  outcomes.
- Out of scope: a compromised device or browser profile, other extensions with access to the page, and
  Chrome's own model download, update and sign-in traffic.
- Content-script, real-device and offline tests on real Nano (G0b) are still pending.

This statement is not legal advice and is not a certification.
