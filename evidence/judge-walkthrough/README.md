# Judge walkthrough (27 Nov 2026, base 60a38f7)

A literal walk through `docs/judge-instructions.md` and the README "how to try it", run in a build
container. Everything shown is fictional: the repository's fictional store, synthetic fixture pages
and synthetic studio/hybrid fixtures. No real merchant, no personal data, no tokens.

**What ran, and how**

- `pnpm install --frozen-lockfile --offline`, `pnpm build` (prints "release BLOCKED", as documented).
- `pnpm --filter @sd/web dev` started and served `/preview/`, `/store/`, `/studio/` and `/hybrid/`
  (HTTP 200, correct titles). The clicked walkthrough itself used the **built** `apps/web/dist`
  served by the repo's strict-CSP test server (`tests/e2e/store-server.ts`).
- The extension is the unpacked **TEST build** in real Chromium (Playwright 1.63), loaded with the
  repo's fixture env (`tests/fixtures/pages/_support/env.ts`): the built store is served on the
  fictional origin `http://shop.sd-fixture.test`, every other host maps to a local sink, and the
  panel is opened as a tab at 400 px (Playwright cannot open the side panel). **Rules only**: no
  on-device model exists in the container ("This device cannot run the on-device model").
- Not run: the real desktop Chrome side panel, real Gemini Nano (G0b), real cloud + App Check (G0c),
  hosted URLs. The studio and `/hybrid/` were seen only in their "Not configured" state.
- Screenshots at `deviceScaleFactor` 2, quantised to 256-colour PNG to keep the repo small.

Re-run (after `pnpm build`): `pnpm exec playwright test -c evidence/judge-walkthrough/playwright.config.ts`.
The specs only record observations (`observations.jsonl`, one JSON line per step); they assert no
expected answers and are not part of CI.

## Screenshots

| File | Doc step | What it shows |
|---|---|---|
| `p1-04b-preview-overview-1280.png` | Part 1 steps 1–4 | Web preview at 1280 px: store and demo controls left, panel right, crash test **Conflicts** |
| `p1-04-preview-crash-test-trial-a.png` | Part 1 step 4 | Preview crash test card, version A: **Conflicts**, $119.88 renewal on 3 Dec 2026, quotes, pack rows |
| `p1-05-preview-show-on-page.png` | Part 1 step 5 | After **Show on page** on "Annual: $0.00 today": the matching store text highlighted (CSS Custom Highlight) |
| `p1-06-preview-futurelab.png` | Part 1 step 6 | FutureLab after the hour/day buttons: range "$0.00 to $119.88, depending on the case" |
| `p1-06b-preview-exit-plan-trial-a.png` | Part 1 step 6 | Exit plan, version A: "Matches for the option shown", latest request 30 Nov 2026, 11:59:59 UTC |
| `p1-07-preview-exit-plan-depends-trial-c.png` | Part 1 step 7 | Exit plan, version C: **Depends** |
| `p1-07b-preview-trial-d-fill-the-gap.png` | Part 1 step 7 | Version D: *Fill the gap* "Next question to check" |
| `p1-08-preview-page-changed-stale.png` | Part 1 step 8 | After the effective-time preset: the panel's cards turn stale ("The page changed since it was read. Check it again…"); also shows the **Synthetic demo pack** card with raw `trust: bundled-unreviewed` |
| `p1-plain-language-view.png` | Plain-language view (F30) | Plain-language view with quotes and doubt lines |
| `p1-pack-rows-not-from-this-page.png` | Part 1 (pack) | "Extra tests from a bundled test pack (not yet reviewed by the owner)", quotes labelled "From the pack's public terms (not from this page)" |
| `p1-f14-preview-consent-replay-open.png` | Consent Replay step 1–2 | Meal box A: options and add-ons, nothing ticked, each with quotes |
| `p1-f14-preview-consent-replay-result.png`, `p1-f14-preview-consent-replay-outcome.png` | Consent Replay step 3 | "You chose "One-time box"; the page had "Intro plan" selected." and "Price and terms are unchanged." |
| `p1-f03-preview-promise-tests-stream-c.png` | Promise Tests step 2 | Stream Box C: **Holds, Holds, Fails**, with the 72-hour quote |
| `p1-narrow-390-crash-test.png` | Part 1 intro | Preview at 390 px after **Go to the Square Deal panel**: panel below the store, no horizontal scroll |
| `p2-store-checkout-trial-a.png` | Part 2 | The store alone, version A, with demo controls and mutation lab |
| `p2-store-account-flow-screen.png` | Part 2 | Fictional account/cancellation flow, screen "Request received" |
| `p3-studio-not-configured.png`, `p3-studio-not-configured-full.png` | Part 3 | Studio pipeline: "Cloud not configured …", C1 button disabled, no AI output |
| `p3-studio-compare-offers.png` | Part 3 Compare offers | Default ranking $49.00 then $119.88, two offers *Not comparable* with reasons |
| `p3-studio-case-file-approve-again.png` | Part 3 Case File step 2–3 | After approve + edit: "The payload changed since approval. Approve it again before sending."; Send disabled "Disabled: cloud not configured." |
| `p3-studio-case-file-invalid-date.png` | UX finding | An ISO date typed into *Purchase date*: raw reason code `bad_format:purchase_date` |
| `p3b-hybrid-not-configured.png`, `p3b-hybrid-not-configured-full.png` | Part 3b | `/hybrid/` "Not configured …", four fixed fixtures, both run buttons disabled, rules-only result shown |
| `p4-00-panel-initial-400.png` | Part 4c steps 2–3 | Extension panel at 400 px before a check: "This device cannot run the on-device model…", **Tab to check** |
| `p4-06-panel-crash-test-trial-a.png` | Part 4c step 6 | Panel crash test on the store (fixture origin): **Conflicts**, quotes, bundled pack rows |
| `p4-06b-panel-pack-rows-not-from-this-page.png` | Part 4c (pack tests) | Panel pack rows labelled "not from this page" |
| `p4-panel-before-you-pay.png` | F35 | **Before you pay** card (three statements and total) |
| `p4-panel-privacy-meter.png` | F39 | **Private mode — this session** meter (0 on-device runs, 1 refused before the model started, 0 blocked network attempts) |
| `p4-panel-prominence-card.png` | F41 (4d note) | Prominence card on a synthetic "buried renewal" fixture: 11 px vs 32 px, 2.84:1 vs 21:1, "a measurement, not a judgement" |
| `p4-panel-hidden-qualifier-cant-rely-on.png`, `…-viewport.png` | ADR-0010 | Synthetic hidden-qualifier fixture: **Depends**, "Can't rely on …: text that may be hidden sits next to it on the page" |
| `p4-panel-full-trial-a.png` | Part 4c | Whole panel, version A, after requirements and Consent Replay (very long page) |
| `p4-09-panel-record.png` | Part 4c step 9 | Saved record with reported events and charges |
| `p4-10-panel-my-subscriptions.png` | Part 4c step 10 | **My subscriptions** card (shows the cramped value column at panel width) |
| `p4-11-panel-escape-hatch-c1.png` | Part 4c step 11 | Escape Hatch on screen 1: "An account page with a way to start cancelling" |
| `p4-11b-panel-escape-hatch-request-received.png` | Part 4c step 11 | "A message that your cancellation request was received", after **Add to my record: I requested cancellation** |
| `p4d-panel-drift-watch.png` | Part 4d Drift Watch | "Price change detected" after a free edit of the renewal price |
| `p4d-panel-disarm.png` | Part 4d Disarm | After **Confirm: untick it** on version G: verified new total, **Undo (tick it again)**; *Find it in the merchant's terms* card below |
