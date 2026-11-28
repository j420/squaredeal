# Devpost submission (draft)

> Draft. The feature and status sections were written against [`STATUS.md`](STATUS.md) as of commit
> `fffb697`. STATUS has changed since, and those sections have not all been re-checked (for example
> the F14, F26 and F41 lines are being updated separately). The sections added on 27 Nov (Deadlines,
> Platform, Value proposition, the App Check note, the licence line and the Submission checklist) were
> checked against STATUS and the code at `0ea3c27`. Re-check everything against STATUS on submission
> day, and update or remove anything that changed. **[OWNER: …]** marks
> items only the owner can supply. Do not submit with placeholders left in.

> **Deadlines**
>
> - **Official:** the Submission Period ends **30 Nov 2026, 14:00 PST** (22:00 UTC; 1 Dec 2026,
>   03:30 IST). The rules: "Submission Period: Nov 11, 2026 (01:30 P.M. Pacific Time) – Nov 30, 2026
>   (2:00 P.M. Pacific Time)".
> - **Internal cutoff:** 30 Nov 2026, 20:00 IST (06:30 PST).
> - **Commit freeze:** "Commits pushed to the code repository after the Submission Period ends will not
>   be evaluated, except for modifications permitted in writing by the Sponsor or Devpost under this
>   section."
> - **Judge access:** "The Entrant must make the Project available free of charge and without any
>   restriction, for testing, evaluation and use by the Sponsor, Administrator and Judges until the
>   Judging Period ends." The Judging Period ends **16 Dec 2026, 14:00 PT** (17 Dec 2026, 03:30 IST).
>   Hosting, App Check and quota must stay live until then.

**Project name:** Square Deal

**Platform:** Web (Chrome): a Chrome MV3 extension plus a web app (fictional store, web preview and
policy studio). The extension is built to use Gemini Nano through Firebase AI Logic; the Gemini Nano
model version is recorded only after the G0b run. **[OWNER: select "Web (Chrome)" on the Devpost
form.]**

**Tagline:** Crash-test a subscription checkout before you pay. The page is read on your device
(rules today; on-device AI designed in, not yet run), and an exact engine shows the case that breaks
your plan and how to exit.

**[OWNER: decide whether the tagline may mention on-device AI before the G0b run has happened.]**

---

## Value proposition

- **Who it is for:** someone at a subscription checkout (a free trial, an intro price or an
  auto-renewing plan) who wants to know what they are committing to before they pay.
- **The problem:** whether a trial ends at $0 or with a full renewal charge is often decided by a
  processing-time, cutoff or effective-time clause, such as "cancellation takes effect when processing
  is complete" next to "requests are processed within 72 hours". Each sentence is easy to miss, and
  combining them against your own dates and budget is hard.
- **The outcome:** before you pay, a concrete counter-example (the modeled case that goes against the
  requirements you confirmed, with its total) and an exit plan (the latest cancellation request that
  works in every modeled case), each with the exact quote from the page it rests on. Where the page is
  missing something, it says what is missing instead of guessing. Today these results come from
  deterministic rules and a pure engine. The extension is built to use on-device Gemini Nano to
  propose facts as well, but no on-device run has happened yet (G0b NOT RUN).
- **Privacy:** on the extension's private path, the checkout text, your requirements and your records
  are not uploaded. The extension pages run under a CSP with `connect-src 'none'`, which the
  real-Chromium egress tests check. The separate public policy studio is built to send only
  allowlisted synthetic or public policy text to the cloud.

## Inspiration

Free trials and intro prices are easy to start and hard to understand. The important details are in
sentences like "cancellation takes effect when processing is complete" and "requests are processed
within 72 hours". Together, they can decide whether you pay $0 or $119.88. We wanted a tool that tests
those sentences against what *you* want before you pay. It had to work without sending your checkout
anywhere.

## What it does

Square Deal is a Chrome extension with a side panel. On a checkout page you choose:

1. **Check page.** On your click, it reads the visible text and control state of that tab. It never keeps or sends what you type into fields, and it skips fields that look like personal data (email, phone, address, card) entirely. Hidden text is set aside as suspicious, and email addresses, phone numbers and
   card-like numbers are redacted.
2. **Your requirements.** You confirm what you want: a budget, a date range to check, whether renewal
   charges are acceptable, and how long you need access.
3. **Crash test.** A deterministic engine models the offer and searches for the case that goes against
   your requirements. It shows the modeled total, the condition that causes it, the point where the
   result flips, and the exact quote behind each fact. **Show on page** selects and scrolls to a quote
   on the page when it matches exactly once (read-only; the page can observe the selection). FutureLab
   lets you move the cancellation time and see the exact total recomputed.
4. **Exit plan.** Where the page gives enough information, it shows the latest cancellation request that
   works in every modeled case. Where it doesn't, it says what is missing.
5. **Fill the gap.** If the result is unresolved, it asks the one question that would change it most.
6. **Keep a record.** You can save a record of what you saw (kept in this panel's memory only; encrypted on-device storage is off in this build), log what happened later ("I requested
   cancellation", "I saw a charge"), get a local draft to send to the merchant, and download a calendar
   reminder.

Further pieces, each PARTIAL in STATUS and CI-tested in rules-only mode:

- **Evidence Hunter (F08):** when a fact is missing, you select the answering sentence on the same site,
  preview it and confirm. It is used only if it is clearly in scope for the checkout plan; every
  refusal says why.
- **Drift Watch (F34):** re-check a saved record's page; a different renewal amount or billing period
  for the same plan is shown as a change, with both quotes. Page text only.
- **Disarm (F32):** on the fictional demo store only, untick one optional add-on after a preview and
  your confirmation, with the new total verified and Undo. It never clicks Buy.
- **Promise Tests (F03):** test exact "cancel anytime" wording against the page's own processing,
  deadline and fee terms at three cancellation times, in the web preview and the extension panel.
  A small reviewed set of rewordings (for example "Cancel whenever you like") counts as the same
  promise; other paraphrases are skipped on purpose.
- **Escape Hatch (F36):** on the store's fictional cancellation flow, the panel says what each screen
  appears to be, with the quote, and never acts on the page. It adds a record event only when you
  click, as your own report. English allowlist only: most real merchants' wording reads as unknown,
  and the panel asks you.
- **My Subscriptions (F38, with the F46 portfolio):** saved records listed in the panel with the next
  known charge and observed totals per currency. In memory only.
- **Option search (F13):** suggests switching options only when it has a complete option list, which
  real captures never claim, so on real pages it suggests no switch.
- **Honest View (F30):** a plain-language restatement only when every word of the quote is accounted
  for; otherwise the quote as written.
- **Consent Replay (F14, web preview and extension panel):** choose the options and add-ons yourself with nothing
  preselected, and see neutrally whether your choice matches what the page had selected.
- **Compare offers (F45):** in the public studio, rank fixed fictional offers within one comparable
  class and list the rest as not comparable, with reasons.
- **Case File (F37, synthetic):** in the public studio, the exact C3 payload for a fictional case,
  frozen by approval; drafts are fixed templates filled with approved facts. The real cloud adapter
  refuses C3 sends, so no C3 payload goes to the cloud (a lead decision; owner approval needed).
- **Bundled test pack (F01, F23):** the test build runs one bundled pack's candidate tests against your
  confirmed intent, on the device. That pack is a developer-authored synthetic test fixture written
  with an AI coding assistant, test build only, not cloud output and not owner-reviewed, so none of
  its results is definite.

The result is one of: supported in the model, conflict found, no supported plan, unresolved, stale or
unavailable. It is never "safe to buy". Unknown values are never treated as zero. Results are a model
of the page under stated assumptions, not legal advice or a merchant guarantee.

A separate **policy studio** is designed to use cloud Gemini on public, synthetic policy text (no real model response has been received yet; the only real request, sent without an App Check token, was rejected with HTTP 401 and never reached the model). It proposes
facts and test scenarios, validates them, and packages the accepted ones as a reusable, data-only
**test pack**.

A **fictional test store** with 15 scenarios and a mutation lab lets anyone edit a clause and watch the
extension notice the change. A no-install **web preview** runs the same capture, rules, engine and panel
UI on that store in one page, rules-only.

## How we built it

- **TypeScript monorepo** (pnpm, exact pins): domain contracts, a pure engine, rules extraction, local
  and cloud AI adapters, a React UI package, records, an MV3 extension, and a web app (store + studio)
  for Firebase Hosting.
- **Exact arithmetic.** Money is integer minor units (BigInt) with explicit currency. Times carry
  precision and zone, and calendar months are real calendar months.
- **Pure engine.** It has no network, DOM, storage, clock or randomness, enforced by lint and
  dependency rules. It enumerates modeled worlds, finds witnesses and breakpoints, and plans exits. The
  engine's hackathon-scope core is recorded as PASS in CI (G1): exact reference cases, 19 property
  invariants at that gate, three adversarial review rounds, and a cross-check against an independent
  brute-force reference. Later review fixes made every cancelling plan account for the exit fee (an
  unknown fee is unresolved, never $0) and report an unknown cutoff inclusivity as unknown.
- **Evidence first.** A model or rule may only propose a fact that cites an exact quote from the page.
  Numbers are re-parsed from the quote. The engine, not the model, computes every outcome.
- **Privacy by construction, then tested.** A guard runs before the Firebase model is created. A strict
  extension CSP blocks network requests. Runtime hardening disables navigation and WebRTC. A real-Chromium
  egress harness with a control build proves the tests can detect leaks.
- **Built with Claude Code.** The owner wrote the specification kit. Claude Code worked in parallel
  agent lanes (extraction, capture, store, UI, studio, records) with strict path ownership. An
  integration lead merged the lanes after independent review rounds. Claude is a development tool only;
  all runtime AI goes through Firebase AI Logic.

## Hybrid AI design

- **On device, private:** the extension is built to use Gemini Nano through Firebase AI Logic in
  `ONLY_ON_DEVICE` mode, for reading the user's checkout. Firebase SDK issue #10635 can send `ONLY_ON_DEVICE` prompts to the cloud when the
  on-device API is missing. We reproduced it, so Square Deal checks capability *before* creating the
  model, rejects any non-on-device result, and also blocks the extension's pages from the network with
  CSP. If the on-device model is not usable, the extension uses **rules only**. It never falls back to
  the cloud.
- **In the cloud, public:** the policy studio is built to use cloud Gemini through Firebase AI Logic
  with App Check, only on allowlisted synthetic or public policy text.
- **App Check:** the rules say "Firebase AI Logic requires App Check; debug tokens are accepted in
  submissions." By design, the extension's `ONLY_ON_DEVICE` path makes no Firebase backend request:
  inference is meant to stay inside Chrome, and the extension pages run under `connect-src 'none'`,
  which the real-Chromium egress tests check. App Check therefore applies to the cloud studio, which
  initializes reCAPTCHA Enterprise App Check before any model call
  (`apps/web/studio/src/firebase.ts`). This is a design claim backed by the CSP and the egress tests,
  not something observed with a real on-device model (G0b NOT RUN).
- **The bridge:** test packs are data, not code. Each has a canonical digest, and a pack without an
  owner review entry is always a candidate. A pack can add test scenarios to the private engine without
  the private side uploading anything. Today the panel runs only the bundled synthetic fixture pack
  (test build, not owner-reviewed); a studio pack cannot be imported into the panel yet.
- **One surface with both sources (built, awaiting owner config):** the hosted `/hybrid/` route
  calls Firebase AI Logic with `InferenceMode.PREFER_ON_DEVICE`. The SDK uses Gemini Nano when Chrome
  has it ready and cloud Gemini otherwise. An `ONLY_IN_CLOUD` button gives a side-by-side comparison.
  The route sends only four fixed, fictional checkout fixtures bundled with the page, each checked
  against a build-time SHA-256 allowlist before any model call. It has no text input, and dependency and
  lint rules keep it apart from the extension and the private on-device adapter. Each response is
  labelled with the SDK's own `inferenceSource`, which is shown for transparency and is not a privacy
  safeguard. The model's proposal is validated against exact quotes, then shown next to the rules-only
  result and the engine outcome with and without it. Cloud calls are gated by App Check (reCAPTCHA
  Enterprise). Without the owner's config the page shows "Not configured" and makes no call. Real
  `on_device` and `in_cloud` runs on this route are **NOT RUN**.

**Honest status of the hybrid path:** real on-device inference (G0b) and real Firebase AI Logic cloud
inference with App Check (G0c) are **NOT RUN** at the time of writing. Both need owner steps: a run on supported hardware (G0b, BLOCKED), and, for G0c (IN_PROGRESS: the Firebase project exists and AI Logic already rejected a request with no App Check token with HTTP 401), confirming the studio's App Check registration, the hosted deploy and a first real `in_cloud` response. The release extension build passed once in the owner's checkout (8f990b8) and is BLOCKED in clean
worktrees, which lack the owner's gitignored config; the hosted deploy is NOT RUN. Everything demonstrated so far is the
**rules-only** path. The studio does not send Case File (C3) payloads to the cloud (the real adapter
refuses them; lead decision, owner approval needed). The only pack the panel runs is the bundled
synthetic fixture, developer-authored with an AI coding assistant, test build only and not
owner-reviewed; studio packs cannot be imported into the panel yet.
**[OWNER: replace this paragraph with the measured results from the G0b/G0c runs, as k/N with failures
included, or keep it if they did not happen.]**

## Challenges we ran into

- **An SDK fallback that would have leaked private text.** We confirmed in the shipped SDK, and inside
  a real extension page, that `ONLY_ON_DEVICE` can reach the cloud. The answer was a capability guard plus
  independent network isolation, not trust in one setting.
- **Proving a negative.** Blocked requests are invisible to normal browser request events. Our harness
  routes all hostnames to a local sink and also records CSP violations. A control build without the CSP
  must leak, or the suite fails.
- **CSP does not cover everything.** Window opening, tab creation, link clicks and WebRTC are not covered
  by `connect-src`, so they are disabled at runtime and banned by lint.
- **"Unknown is not zero."** Getting the engine to never return "supported" on missing, conflicting or
  stale data took three adversarial review rounds.
- **Time.** We had a few days and 50 planned features, so we cut scope honestly rather than faking it.
  STATUS records 6 PASS (H scope, CI only), 39 PARTIAL, 0 IN_PROGRESS, 0 NOT_STARTED and 5 BLOCKED.
- **Reporting honestly.** One test run was reported as clean when it had one failure; STATUS records
  the correction and the re-verified run.

## Accomplishments that we're proud of

- A pure engine whose hackathon-scope core passes exact reference cases and property tests, with
  thousands of fuzz cases against an independent reference and 0 unexplained disagreements (STATUS, G1).
- A real-Chromium privacy suite with a control build that proves it can see leaks.
- An end-to-end panel flow in real Chromium, in rules-only mode: check page → confirmed requirements →
  engine decision → page change marked stale → re-check. Zero canary egress and zero serious axe
  accessibility violations.
- Result copy that is tested against banned assurance words.
- Real-Chromium evidence for keyboard-operated what-ifs (F02), the next clarification question (F06),
  two intents on one capture with zero storage writes (F11), and the meal-kit conflict rows (F12).
- A listener audit in real Chromium showing the capture registers no click, submit, key or pointer
  listeners on the page (F35), and a privacy meter that counts blocked network attempts in this panel
  (F39).
- Latest full clean-worktree run at the evaluated merge `0d814e8` (CI with fake adapters / mocked SDK only, NOT real inference): vitest 2830 passed + 3 expected fail (declared F28 KNOWN GAP `it.fails`), property 69/69, Playwright 663 passed / 0 failed / 0 flaky (the only ✘ are the 2 declared F28 KNOWN GAP `test.fail` tests: the $5.00 free-edit amount is not modelled yet), security 21/21; the release build is BLOCKED in a clean worktree because the owner's gitignored Firebase config is absent. An earlier intermittent browser failure was traced to three tests, each root-caused and fixed.

## What's next

- **[OWNER]** Real Gemini Nano run on supported hardware (G0b), and real cloud run with App Check (G0c).
- Import studio packs into the extension panel, and an owner review of a bundled pack, so the
  cloud-to-device bridge works end to end.
- Record outcome changes for every clause-mutation preset; the image-based Disclosure Score check (F41
  has only the declared-style measured slice).
- Turn on encrypted on-device records after a real Chrome restart test.
- The rest of the 50-feature plan: more languages, currencies and time zones; more offer types; and,
  only with explicit approvals, integrations such as email renewal watch and Android.

## Built with

TypeScript, React, Vite, Firebase AI Logic (`firebase@13.4.0`), Gemini Nano (Chrome built-in AI) — *real
run pending*, Gemini via Firebase AI Logic (cloud) — *real run pending*, Firebase App Check — *real run pending*,
Firebase Hosting — *deploy pending*, Chrome Extensions Manifest V3, Zod, temporal-polyfill, Vitest, fast-check,
Playwright, axe-core, dependency-cruiser, ESLint, secretlint, pnpm, Claude Code (development).

## Links and required items

- Public repository: **[OWNER]**. Licence: Apache License 2.0 (`LICENSE`, with `NOTICE`). The rules
  say "Although Apache is preferred, any open source license can be used." Each built output also
  ships `THIRD_PARTY_NOTICES.txt` for the bundled open-source packages. **[OWNER: confirm GitHub's
  About sidebar shows Apache-2.0 once the repository is public.]**
- Video (public YouTube link, 3:00 or under, English narration or English subtitles): **[OWNER]**
- Hosted store, web preview and studio: **[OWNER: URL after deploy; hosted deploy NOT RUN]**
- Extension ZIP + SHA-256 + load-unpacked steps: **[OWNER: after the release build]**, see
  [`judge-instructions.md`](judge-instructions.md)
- Chrome version, Nano model version, hardware: **[OWNER: from the G0b run]**
- App Check / project access through judging: **[OWNER]**
- What existed before the submission period: **[OWNER: confirm; the repository history starts on
  26 Nov 2026 with the specification kit]**
- Official rules re-verified on submission day, and compliance confirmed: **[OWNER]**

## Submission checklist

Each required item in the official rules, where this repository meets it, and what only the owner
can still do. Quotes are from the official rules page.

| Rule item | Where it is met | Remaining owner action |
|---|---|---|
| "Include a Project built with the required developer tools": Firebase AI Logic "imported and actually called" | `packages/ai-local/src/guarded-adapter.ts`, `packages/ai-cloud/src/cloud-adapter.ts`, `apps/extension/src/panel/main.tsx`, `apps/web/studio/src/firebase.ts` | Real on-device run (G0b, [`owner-runbook-g0b.md`](owner-runbook-g0b.md)) and real cloud run (G0c, [`owner-runbook-g0c.md`](owner-runbook-g0c.md)): both NOT RUN |
| "Select at least one platform" | **Platform** line above: Web (Chrome) | Select "Web (Chrome)" on the Devpost form |
| "Web (Chrome): Integrating with Gemini Nano 4 via Firebase AI Logic; The build must support Web applications or Chrome extensions" | Chrome MV3 extension built to use Gemini Nano through Firebase AI Logic in `ONLY_ON_DEVICE` mode (`packages/ai-local/src/guarded-adapter.ts`); web app in `apps/web` | Run G0b and record the model version exactly as `chrome://on-device-internals` shows it. Do not write "Nano 4" anywhere unless that run shows it |
| "The Project must be capable of being successfully installed and run consistently on the platform for which it is intended, and must function as depicted in the video and/or expressed in the text description that you submit with the Project." | Load-unpacked steps in `README.md` and [`judge-instructions.md`](judge-instructions.md); the text marks every real-model part NOT RUN and every rules-only part as such | Install and run the release build in desktop Chrome (side panel NOT RUN), and keep the description and the video limited to what that run shows |
| Text description: "how you used Firebase AI Logic" | [Hybrid AI design](#hybrid-ai-design) | Replace the honest-status paragraph with measured G0b/G0c results, or keep it |
| Text description: "a summary of the Project’s features and functionality" | [What it does](#what-it-does) | Re-check against `STATUS.md` on submission day |
| Text description: "a value proposition"; repository must "detail the value proposition" | [Value proposition](#value-proposition) here and in `README.md` | None |
| Repository URL, "public", with "all necessary source code, assets, and instructions" | Source, assets and `README.md` (Quick start), [`judge-instructions.md`](judge-instructions.md) | Make the repository public and fill in the URL above |
| "Must have an open source license", visible in the About section | `LICENSE` (Apache-2.0), `NOTICE`, `THIRD_PARTY_NOTICES.txt` in each build output | Confirm the About sidebar shows Apache-2.0 |
| "Firebase AI Logic requires App Check; debug tokens are accepted in submissions." | Studio: `apps/web/studio/src/firebase.ts` (reCAPTCHA Enterprise). Extension: no Firebase backend request by design (App Check bullet above) | G0c: confirm the studio's App Check registration and record one real `in_cloud` response (a request without an App Check token was already rejected with HTTP 401 on 27 Nov) |
| Video: "publicly visible on YouTube", not "longer than 3 minutes", "in English or include English subtitles" | [`video-shot-list.md`](video-shot-list.md) (2:50 plan) | Record, upload as a public YouTube video, add the link |
| Video: "Should include footage that shows the Project functioning on the platform(s) for which it was built." | [`video-shot-list.md`](video-shot-list.md): every beat is recorded in desktop Chrome, and beats that did not run are cut | Film the extension in the desktop Chrome side panel and the web app in Chrome; film the real-model beats only from real G0b and G0c runs |
| Testing access: "a link to a website, functioning demo, or a test build", available "until the Judging Period ends" | [`judge-instructions.md`](judge-instructions.md) | Deploy Hosting (NOT RUN), attach the release ZIP with its SHA-256 (release build BLOCKED), keep both live until 16 Dec 2026, 14:00 PT |
| "If Entrant’s website is private, Entrant must include login credentials in its testing instructions." | No login is needed: the app has no Firebase Auth or other sign-in, so there are no credentials to give | Keep the hosted pages public (no Auth) through judging |
| "disclose any other pre-existing code or work" and "a summary of what you built during the submission period" | [How we built it](#how-we-built-it), `README.md` (AI-assisted development) | Confirm the pre-existing-work line in the links list above |
| Third-party tools used "in accordance with any terms and conditions or licensing requirements" | `THIRD_PARTY_NOTICES.txt` (generated by the build, checked by `pnpm verify:release`) | Accept the terms listed in the runbooks' terms step and record it in `STATUS.md` |
| No "production API keys, live Google Cloud project secrets, confidential commercial data, or personally identifiable information" | `pnpm check:secrets`, `.gitignore` (local config, `.env*`, `dist/`); fictional data only | Use a judging-only, restricted web app config; never commit `firebase.web-config.local.json`; never put a debug token in the form or the testing instructions |
| Materials "in English" | All docs and UI text are English | None |
| "Make sure to complete and enter all of the required fields on the “Enter a Submission” or similar worded page of the Contest Site" | The links list above and this draft hold the text for each field | Fill in every required Devpost field and resolve every **[OWNER]** marker in this draft |
| Commit freeze after the Submission Period | **Deadlines** box above | Push and tag the evaluated commit before 30 Nov 2026, 14:00 PST |
