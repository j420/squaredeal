# Devpost submission (draft)

> Draft. Every claim was checked against [`STATUS.md`](STATUS.md) as of commit `fffb697`. Re-check
> against STATUS on submission day, and update or remove anything that changed. **[OWNER: …]** marks
> items only the owner can supply. Do not submit with placeholders left in.

**Project name:** Square Deal

**Tagline:** Crash-test a subscription checkout before you pay. The page is read on your device
(rules today; on-device AI designed in, not yet run), and an exact engine shows the case that breaks
your plan and how to exit.

**[OWNER: decide whether the tagline may mention on-device AI before the G0b run has happened.]**

---

## Inspiration

Free trials and intro prices are easy to start and hard to understand. The important details are in
sentences like "cancellation takes effect when processing is complete" and "requests are processed
within 72 hours". Together, they can decide whether you pay $0 or $119.88. We wanted a tool that tests
those sentences against what *you* want before you pay. It had to work without sending your checkout
anywhere.

## What it does

Square Deal is a Chrome extension with a side panel. On a checkout page you choose:

1. **Check page.** On your click, it reads the visible text and control state of that tab. It never
   reads input values. Hidden text is set aside as suspicious, and email addresses, phone numbers and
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
6. **Keep a record.** You can save a record of what you saw, log what happened later ("I requested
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
  Paraphrases are skipped on purpose.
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
- **Consent Replay (F14, web preview only):** choose the options and add-ons yourself with nothing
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

A separate **policy studio** is designed to use cloud Gemini on public, synthetic policy text (no real
cloud call has been made yet). It proposes
facts and test scenarios, validates them, and packages the accepted ones as a reusable, data-only
**test pack**.

A **fictional test store** with 14 scenarios and a mutation lab lets anyone edit a clause and watch the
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

- **On device, private:** Gemini Nano through Firebase AI Logic in `ONLY_ON_DEVICE` mode, for reading
  the user's checkout. Firebase SDK issue #10635 can send `ONLY_ON_DEVICE` prompts to the cloud when the
  on-device API is missing. We reproduced it, so Square Deal checks capability *before* creating the
  model, rejects any non-on-device result, and also blocks the extension's pages from the network with
  CSP. If the on-device model is not usable, the extension uses **rules only**. It never falls back to
  the cloud.
- **In the cloud, public:** the policy studio uses cloud Gemini through Firebase AI Logic with App Check,
  only on allowlisted synthetic or public policy text.
- **The bridge:** test packs are data, not code. Each has a canonical digest, and a pack without an
  owner review entry is always a candidate. A pack can add test scenarios to the private engine without
  the private side uploading anything. Today the panel runs only the bundled synthetic fixture pack
  (test build, not owner-reviewed); a studio pack cannot be imported into the panel yet.

**Honest status of the hybrid path:** real on-device inference (G0b) and real Firebase AI Logic cloud
inference with App Check (G0c) are **NOT RUN** at the time of writing. Both need owner steps: a run on
supported hardware, and a Firebase project with App Check. The release extension build is BLOCKED on
the owner's config, and the hosted deploy is NOT RUN. Everything demonstrated so far is the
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
  STATUS records 6 PASS (H scope, CI only), 35 PARTIAL, 3 IN_PROGRESS, 1 NOT_STARTED and 5 BLOCKED.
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
- Latest full run in STATUS (F25 row, commit `d4e9205`): unit 1597 passed + 1 skipped (the
  built-bundle check, run separately after the build: 7/7), property 38/38, Playwright 412 passed /
  0 failed. An earlier intermittent browser failure was traced to three tests, each root-caused and
  fixed.

## What's next

- **[OWNER]** Real Gemini Nano run on supported hardware (G0b), and real cloud run with App Check (G0c).
- Import studio packs into the extension panel, and an owner review of a bundled pack, so the
  cloud-to-device bridge works end to end.
- Mount Consent Replay in the extension panel; show pack age in the panel (F26); record outcome changes
  for every clause-mutation preset; a Disclosure Score (F41, not started).
- Turn on encrypted on-device records after a real Chrome restart test.
- The rest of the 50-feature plan: more languages, currencies and time zones; more offer types; and,
  only with explicit approvals, integrations such as email renewal watch and Android.

## Built with

TypeScript, React, Vite, Firebase AI Logic (`firebase@13.4.0`), Gemini Nano (Chrome built-in AI) — *real
run pending*, Gemini via Firebase AI Logic (cloud) — *real run pending*, Firebase App Check — *real run pending*,
Firebase Hosting — *deploy pending*, Chrome Extensions Manifest V3, Zod, temporal-polyfill, Vitest, fast-check,
Playwright, axe-core, dependency-cruiser, ESLint, secretlint, pnpm, Claude Code (development).

## Links and required items

- Public repository: **[OWNER]** (licence: Apache-2.0 in `LICENSE`; **[OWNER: confirm the licence
  meets the hackathon rules]**)
- Video (< 3 min, public, English captions): **[OWNER]**
- Hosted store, web preview and studio: **[OWNER: URL after deploy; hosted deploy NOT RUN]**
- Extension ZIP + SHA-256 + load-unpacked steps: **[OWNER: after the release build]**, see
  [`judge-instructions.md`](judge-instructions.md)
- Chrome version, Nano model version, hardware: **[OWNER: from the G0b run]**
- App Check / project access through judging: **[OWNER]**
- What existed before the submission period: **[OWNER: confirm; the repository history starts on
  26 Nov 2026 with the specification kit]**
- Official rules re-verified on submission day, and compliance confirmed: **[OWNER]**
