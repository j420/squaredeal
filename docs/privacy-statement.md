# Privacy statement (draft, hackathon release)

This statement describes the code in this repository and how it has been tested. It is scoped to what
[`STATUS.md`](STATUS.md) and the tests show. Where something has not been verified, this page says so.

**Runtime state at the time of writing:** real Gemini Nano BLOCKED (G0b, owner device; not run). Real Firebase AI Logic cloud + App Check IN_PROGRESS (G0c): App Check enforcement was observed (one owner-approved synthetic request without a token was rejected with HTTP 401), and no real model response has been received yet. The release extension build passed `verify:release` once in the owner's checkout (8f990b8) and is BLOCKED in clean checkouts without the owner's Firebase config. Hosted deploy NOT RUN. The
privacy tests below ran in a build container in real Chromium, with the rules-only path.

Square Deal has two separate parts with different privacy rules:

- the **extension**, which handles private data on your device; and
- the hosted **policy studio** and **fictional test store**, which handle only public or synthetic content.

## Extension: what is read, and when

- **Only when you click.** Nothing is read until you click **Check this page** in the panel (or, for a
  text selection, **Use selected text**, or, in the Escape Hatch, **Read this screen**). The manifest
  declares no content scripts, so nothing runs automatically. On your click, it injects its script into
  the one tab you chose. It uses the permissions `activeTab`, `scripting` and `sidePanel`, and has
  no host permissions (checked by test and by `verify:release`).
- **What is read.** Visible text blocks on the page, labels and checked state of controls (for example
  plan radios and add-on checkboxes), the page title and language, the site origin and URL path (each
  path segment decoded, id-like segments masked, the rest passed through the heuristic redactor), and the path (same treatment) of
  visible links whose text suggests a policy (for example terms, cancellation, refunds, billing, privacy, FAQ or help).
- **What is not read.** Input field values, editable text, hidden elements (kept only as "suspicious"
  text that can never support a result), URL query strings and fragments, and cross-origin frames.
- **Redaction.** Before text leaves the page's content script, a heuristic redactor replaces email
  addresses, phone numbers, card-like numbers and some address patterns. It over-redacts on purpose.
- **A selection (Evidence Hunter, F08).** When you press **Use selected text**, the extension reads the
  text you selected and a limited window of text around it, on the same site only, and shows it to you
  before anything is used. You confirm or cancel. A selection that Square Deal itself made with
  **Show on page** is never read back as your answer.
- **After a check.** The capture script watches for changes to the page so it can tell the panel
  "page changed — check again". The notice carries only a revision hash, not page text. The script stops
  when the page is closed or navigated away.

## Extension: what it does to a page

Square Deal never writes to a page's content, with one exception, **Disarm (F32)**: on the fictional
demo store only (an origin fixed at build time plus the `/store/` path), it can untick one optional
add-on checkbox after you preview and confirm it. It uses a single-use token and a current-revision
check, and then verifies the page. It never clicks Buy, never submits a form and never navigates. On
any other site it shows guidance text only. See [`tests/e2e/disarm-store.spec.ts`](../tests/e2e/disarm-store.spec.ts) and
[`tests/security/disarm-content.spec.ts`](../tests/security/disarm-content.spec.ts).

**Show on page (F25)** changes the page's *selection and scroll position*, not its content:

- It runs only when you click **Show on page** in the panel, for a quote in the current result.
- The content script takes a fresh snapshot; the page revision must match the result's, the quote must
  occur exactly once in the visible text, and nothing happens while your cursor is in a form field on
  the page (so your caret is not taken away).
- It then sets the page's text selection to that sentence and scrolls it into view. That is its only
  effect: no DOM write, no CSS, no focus change, no event listener. A test watches the page with a
  `MutationObserver` and sees no mutations
  ([`tests/e2e/panel-show-on-page.spec.ts`](../tests/e2e/panel-show-on-page.spec.ts)).
- The reply to the panel carries a status only, never page text.
- **The merchant page can observe the selection and the scroll** (for example through
  `selectionchange`), so it can learn which clause you looked at, and any text you had selected there
  is replaced. This is an accepted residual risk, threat-model entry T16 in
  [`privacy-threat-model.md`](privacy-threat-model.md).

In the web preview, Show on page uses the CSS Custom Highlight API on the store in the same page, with
no DOM writes and the CSP unchanged.

**Escape Hatch (F36)** reads a cancellation screen only when you click **Read this screen**, using the
same capture as **Check this page**. It never presses anything on the page and never cancels for you.
It adds an event to your record **only when you click** an *Add to my record* button, and records it
as **your own report**, bound to the page revision and the record's site. Nothing is added
automatically, and an event recorded this way is not a confirmation from the merchant.

Tests: [`tests/e2e/capture-content.spec.ts`](../tests/e2e/capture-content.spec.ts),
[`tests/e2e/capture-review.spec.ts`](../tests/e2e/capture-review.spec.ts),
[`tests/e2e/capture-pure.spec.ts`](../tests/e2e/capture-pure.spec.ts),
[`tests/e2e/escape-hatch.spec.ts`](../tests/e2e/escape-hatch.spec.ts) and the listener audit
[`tests/security/listener-audit.spec.ts`](../tests/security/listener-audit.spec.ts) (the capture
registers no click, submit, key or pointer listeners on the page).

## Extension: where it is processed

- **On your device.** Facts are proposed either by deterministic rules or, if Chrome's on-device model
  is available, by Gemini Nano through Firebase AI Logic in `ONLY_ON_DEVICE` mode. A pure engine with no
  AI then computes every result from validated facts.
- **No cloud fallback.** Firebase SDK issue #10635 can send `ONLY_ON_DEVICE` prompts to the cloud when
  the on-device API is missing. Square Deal guards against this. It checks the on-device model *before*
  creating the Firebase model object and refuses if the check fails, falling back to rules only. It
  rejects any result not marked as on-device. It never calls `countTokens` on private text.
- **Network blocked on Square Deal's own pages.** The extension's pages and service worker run under a
  CSP with `default-src 'none'` and `connect-src 'none'` (defined once in `apps/extension/csp.mjs`,
  checked against the built manifest by test and by `verify:release`). Opening windows, creating tabs, navigating
  through links and WebRTC are disabled at runtime, because the CSP does not cover them. The capture
  script contains no network code. This is enforced by lint bans and a scan of the built file.
- **What Chrome does is separate.** Setting up the on-device model asks Chrome to download it. Chrome,
  not Square Deal, contacts Google for that. Chrome also has its own sign-in and update traffic.
- **The bundled test pack.** The test build bundles one policy pack, compiled into the build (no
  network). It is a developer-authored synthetic test fixture written with an AI coding assistant, not
  cloud output and not owner-reviewed. Its candidate tests run on the device against your confirmed
  intent; nothing from your page goes into the pack. Release builds ship no pack (`verify:release`
  checks).

**Real on-device inference has not been run yet** (G0b, NOT RUN: it needs the owner's hardware). All
results so far come from the rules-only path.

## What never leaves your device through Square Deal code

The checkout text, your stated intent (budget, dates, preferences), the results, and your records.
Square Deal has no server for them and no analytics. **The extension has no cloud adapter:** a
dependency-cruiser rule (`extension-no-cloud` in `.dependency-cruiser.cjs`) forbids `apps/extension` from
importing `packages/ai-cloud` or the Firebase App Check, Remote Config, Analytics, Installations, Auth,
Firestore, Functions, Performance, Messaging, Storage and Database modules, and the post-build scan
(`scripts/verify-release.mjs`) rejects their markers in the built extension.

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

**The privacy meter** in the panel reads a log that holds only ids, counts, durations and fixed channel
names; a unit test checks that it contains no canary text. It now counts two kinds of blocked attempt
(F39):

- **network-directive CSP blocks**: a `securitypolicyviolation` listener counts only violations of
  network directives on an allowlist taken from `apps/extension/csp.mjs`, and records the directive name only, never
  the URL or sample;
- **hardening refusals**: attempts the panel's runtime hardening refused (window opening, external
  links, `chrome.tabs`/`chrome.windows`, WebRTC), recorded under fixed channel names.

It shows these as *blocked network attempts*, on a separate line from *answers thrown away because they didn't come from this device*. **The
counts cover this panel only, for this session.** The service worker and the content script are
protected by their own policy but are not counted. A real-Chromium security test sees the meter go
to at least 1 after real fetch and image probes, with zero sink hits. Real on-device figures are
NOT RUN (G0b).

We do not claim "zero network bytes". The claim is narrower: Square Deal's extension pages and service
worker are blocked from making network requests, and in these tests no canary content reached the sink.

## Storage

- **Memory only, for now.** The panel keeps records, including the My Subscriptions list, in memory
  (`EphemeralRecordStore`), and they are gone when the panel closes. Nothing is written to disk. The
  extension has no `storage` permission, and a real-Chromium test spies on `chrome.storage`,
  `localStorage`, `sessionStorage` and IndexedDB and sees zero writes while you enter and change
  requirements.
- An encrypted IndexedDB store (AES-GCM, a non-extractable key, AAD binding and a per-receipt hash
  chain) is implemented. It passed restart and tamper tests in Playwright's Chromium. It is off in release and control builds; verify:release fails if either build turns it on (checked on a real control bundle; the release check is unit-tested only, because the release build is BLOCKED on owner config). Only the test build can turn it on, by opening the panel with an opt-in URL parameter that the restart e2e specs use. It stays off for users until a restart test on the owner's desktop Chrome passes (NOT RUN).
- A downloaded calendar reminder (.ics) is a file you save yourself. Tests check that it contains no URL,
  attachment, attendee or organizer fields.

## Cloud: the policy studio and the hybrid demo route only

- The hosted **hybrid demo** (`/hybrid/`, [ADR-0008](ADR/0008-hybrid-fixture-route.md)) runs Firebase AI Logic in `PREFER_ON_DEVICE` mode (it may answer from cloud Gemini) and in `ONLY_IN_CLOUD` mode for comparison. It sends only four bundled fictional fixtures. Each one's exact payload must match a build-time SHA-256 allowlist, checked before any model object is created. Its hosting CSP `connect-src` allows only the AI Logic and App Check hosts, plus reCAPTCHA for scripts and frames (`firebase.json`). Without the owner's config it shows 'Not configured' and makes no calls. It is not deployed and has not been run against real Nano or the real cloud (G0b BLOCKED; G0c IN_PROGRESS, no real model response yet).

- The studio is a separate web app on Firebase Hosting. It sends text to a cloud Gemini model through
  Firebase AI Logic, protected by App Check.
- It sends only **allowlisted synthetic or public policy text**: the fictional "Fictional Fitness Plus" and "Fictional Meal Box" terms and the "Fictional Parcel Co" shipping FAQ in `packages/ai-cloud/src/public-corpus.ts`, plus fixed enum tokens.
  The cloud adapter (`packages/ai-cloud/src/cloud-adapter.ts`) refuses any document whose SHA-256 does
  not match an entry in that list, and any extra field that is not a short enum token. It never
  receives anything from the extension, and the studio has no free-text input for the cloud.
- The studio's **Compare offers** view (F45) runs the deterministic engine in the page on fixed
  fictional offers. It makes no cloud call.
- The studio's **Case File (synthetic)** view (F37) shows the exact payload a C3 review would send,
  built from two fictional cases, and requires approval of that exact payload. Its fact fields are
  editable. **The real cloud adapter refuses C3 payloads** before any request, because they are not in
  the public allowlist (committed test: `input_not_in_public_allowlist`, 0 fetches). This is a lead
  decision, kept because edited fields could carry personal data; it will not be widened without owner
  approval. Without the owner's config the send button is disabled. Drafts are fixed templates filled
  with approved facts; no model-written text is displayed.
- Hosting gives the studio a CSP whose `connect-src` allows only `'self'` and the Firebase AI Logic,
  App Check, Remote Config and Installations hosts, plus reCAPTCHA for scripts and frames
  (`firebase.json`, [ADR-0006](ADR/0006-hosting-headers.md)).
- **No real cloud response has been received yet** (G0c IN_PROGRESS). The only request so far was one owner-approved synthetic request without an App Check token, rejected with HTTP 401 before it reached the model. Hosting is not deployed (NOT RUN).

## Fictional test store and web preview

The store is a static page with fictional merchants. Its hosting CSP has `connect-src 'none'`, so text
you edit there cannot be sent anywhere by the page. The web preview (`/preview/`) has the same
`connect-src 'none'` CSP (`firebase.json`); it runs rules only, with no AI and no records. It includes one synthetic demo pack, not reviewed, built into the page (or a pack file you choose to import). Its tests are candidate tests only, and nothing is downloaded.
Its Consent Replay choice (F14) is kept in the panel only, and the store page is unchanged (checked
byte for byte in a test). These headers apply when the pages are served by Firebase Hosting (not
deployed yet) or by our test server, not by the Vite dev server. The store has no forms, and its card
and email fields are disabled demo fields. Its fictional account page and cancellation flow submit
nothing. See [`tests/e2e/store-privacy.spec.ts`](../tests/e2e/store-privacy.spec.ts).

## Telemetry

None. No analytics, crash reporting or usage metrics are collected. Firebase Analytics is not used
anywhere (the studio imports only `firebase/app`, `firebase/app-check` and the AI adapter), and the
extension build is checked for Analytics, Installations and Remote Config markers. The privacy log
behind the panel's meter stays in the panel's memory.

## Residual risks and blind spots

From [`privacy-threat-model.md`](privacy-threat-model.md):

- The harness does not observe DNS lookups, QUIC/DoH, or the TLS payload to Chrome's own baseline host
  (`accounts.google.com`, covered instead by a CSP-violation check). It may miss plain-HTTP bodies sent
  in a separate segment after the headers.
- `location.*` assignments cannot be blocked at runtime. They are controlled by lint and review only.
- Show on page lets the merchant page observe which quote you inspected (T16, above).
- Prompt injection through merchant text is mitigated, not eliminated. Mitigations: treating page text
  as untrusted, a strict schema, exact-quote validation, dropping hidden text, and the engine deciding
  outcomes.
- Out of scope: a compromised device or browser profile, other extensions with access to the page, and
  Chrome's own model download, update and sign-in traffic.
- STATUS records G0a (fail-closed privacy in the container) as PARTIAL: content-script probes are not
  yet counted toward that gate. Real-device and offline tests on real Nano (G0b) are NOT RUN.

This statement is not legal advice and is not a certification.
