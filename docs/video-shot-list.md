# Video shot list (draft, ≤ 2:50)

Based on the storyboard in [`REVIEW_AND_PLAN.md`](REVIEW_AND_PLAN.md) §4 (Product) and
[`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) §12.1. **Rule for every beat:** show only what has
actually run. Never show a fake model response. Never imply that a merchant enforces anything. Never use
the words "safe", "guaranteed" or "verified" about an offer. If a beat's gate is not met at recording
time, cut or replace the beat rather than staging it. Record in a clean Chrome profile with fictional
data only, and disclose any preparation, such as a preloaded model.

**Runtime state at the time of writing:** real Gemini Nano NOT RUN (G0b), real Firebase AI Logic cloud
response NOT RUN (G0c IN_PROGRESS: project created, App Check enforcement on, a token-less request was rejected with HTTP 401; no model response yet), release build BLOCKED (owner config), hosted deploy NOT RUN. Every beat
marked READY (CI) shows the **rules-only** path; say so on screen or in narration. The studio does
not send Case File (C3) payloads to the cloud (the real adapter refuses them; lead decision, owner
approval needed to change). The test build's bundled policy pack is a developer-authored synthetic
test fixture written with an AI coding assistant, test build only and not owner-reviewed: never
present it as cloud output.

**[OWNER: video link (public YouTube link, 3:00 or under, English narration or English subtitles)
once recorded.]**

Video rules, quoted from the official rules: "Should include footage that shows the Project
functioning on the platform(s) for which it was built." "It should not be longer than 3 minutes. If
it is longer than 3 minutes, only the first 3 minutes may be evaluated." The video "must be uploaded
to and made publicly visible on YouTube". "It must be in English or include English subtitles."
Choosing Public rather than Unlisted on YouTube is a cautious reading of "publicly visible", not a
rule quote.

Judging criteria, quoted from the official rules (Stage Two, "equally weighted", each scored 1 to 5):

- "Technological Implementation: How well is the project built, and how effectively does it use
  Firebase AI Logic hybrid inference as part of the solution?"
- "Design: Does the project deliver a complete, coherent product experience, not just a technical
  proof of concept?"
- "Potential Impact: Does the project make a credible, specific case for solving a real problem for a
  real audience, and does the solution address it based on what's demonstrated?"
- "Quality of the Idea: Is this a creative, non-obvious use of Firebase AI Logic, and does the team
  show genuine understanding of the problem space?"

Stage One is pass/fail: "whether the Submission meets a baseline level of viability, in that the
Submission includes all Submission requirements, reasonably addresses a Challenge, and reasonably
applies the requirements."

Legend:
- **READY (CI)**: the behaviour is covered by automated tests (rules-only path, Playwright Chromium).
  The owner must still record it in desktop Chrome.
- **OWNER**: needs an owner step that has not happened yet.
- **PARTIAL**: the feature is not complete. Show only the tested part, or cut the beat.

| # | Time | Beat | On screen | Narration (draft) | Criterion | Readiness |
|---|---|---|---|---|---|---|
| 1 | 0:00–0:10 | Hook | Fictional store: 7-day free trial, then $119.88/year. | "You need this for six days and want to pay nothing. Does the checkout let you?" | Potential Impact, Quality of the Idea | READY (store, F43 PARTIAL: hosted deploy NOT RUN) |
| 2 | 0:10–0:25 | Intent | Panel: budget $0.00, horizon, *No renewal charge*, **Review → Confirm requirements**. | "Square Deal only checks requirements you have confirmed." | Design | READY (CI) |
| 3 | 0:25–0:45 | Private extraction | **Check this page**. Provenance strip shows the *actual* source. | Only if G0b ran on the recording device: "Gemini Nano reads the checkout on this device. Firebase AI Logic, on-device only." Otherwise: "Today this reads the page with rules only, on this device." | Technological Implementation | **OWNER**: real Nano NOT RUN (G0b). If it is unavailable on the recording device, show **Rules only** honestly and say so. **[OWNER: the real source label and k/N result from the G0b run]** |
| 4 | 0:45–1:10 | Crash test: conditional witness + breakpoint | Crash Test card with the two readings ("$119.88 if cancelling only counts once processed and processing takes 24 h or longer" / "$0.00 if it counts on request"), quotes, breakpoint, latest robust request time. | "Here's the case that breaks your plan, the exact sentence behind it, and the point where it flips." | Quality of the Idea, Technological Implementation | READY (CI) for the engine and UI. **[OWNER: confirm the exact headline on the store scenario chosen; the $119.88 wording above is from the UI lane's real engine output on a synthetic fixture]** |
| 5 | 1:10–1:35 | Cloud pack | Studio: Public terms → Cloud proposed → Validator (✓/✗ with reasons) → Pack id, version and digest. | Only after a real G0c run: "Public policy text, never yours, goes to Gemini in the cloud. The validator rejects what the text doesn't support. What's left becomes a data-only test pack." | Technological Implementation (hybrid) | **OWNER**: real cloud NOT RUN (G0c), hosting not deployed. A studio export can be imported into the panel (**Use a pack file**), but only as a conditional candidate that never changes the result (F23 PARTIAL). With no real G0c run there is no cloud-made pack to import (the tested export was built from fake-adapter replies), so show the studio only, or cut. Do not use the bundled fixture pack's "Extra tests" card to stand in for this beat. **[OWNER: real run screenshot with `in_cloud`, model id, accepted/rejected counts]** |
| 6 | 1:35–1:55 | Exit plan | Exit plan with the latest request time in UTC and your local time, plus the assumptions. FutureLab slider moved across the boundary. | "Cancel before this moment and every modeled case stays at $0. This is a model, not a promise from the merchant." | Design, Potential Impact | READY (CI) |
| 7 | 1:55–2:20 | Clause mutation (climax) | Judge edits a clause in the store's mutation lab → panel shows **Page changed — check again** → re-check → new result. | "Change one sentence. Square Deal notices, and recomputes from the new text." | Quality of the Idea, Technological Implementation | **PARTIAL** (F28): STALE plus re-check is tested. STATUS's real-store table records an outcome change on trial A for the *effective-time* preset (with beat 2's intent) and for the *access-clause* preset only with a 6-day access requirement; paraphrase holds. Use a preset, not the free edit: a free edit of the renewal amount is an F28 KNOWN GAP (the $5.00 is not modelled). **[OWNER: confirm on the recording device]** |
| 8 | 2:20–2:35 | Record + reminder | **Save a record on this device** → **I requested cancellation** (status stays open) → **Download calendar reminder (.ics)**. Demo clock labelled. | "A request isn't a cancellation until you see it confirmed. Your record stays on your device." | Potential Impact, Design | READY (CI). Records are in memory only; say so. |
| 9 | 2:35–2:50 | Privacy proof + honest limits | Terminal: `pnpm test:security` output, then the control build leaking to the sink. Closing card with the measured figures and limits. | "Square Deal's extension pages are blocked from making network requests, and the control build shows our tests catch leaks. Here's what we measured, and what we haven't yet." | Technological Implementation | READY (CI) for the security run. **[OWNER: real Nano/cloud figures as measured, including failures]** |

Total: 2:50.

## Alternate beats (swap in only if time allows; same rules)

| Beat | On screen | Readiness |
|---|---|---|
| Promise Tests (F03) | Web preview or extension panel, `stream-monthly-c`: "cancel anytime" → **Holds, Holds, Fails**, the fail citing "up to 72 hours to process". | READY (CI), web preview and extension panel (panel as a tab on a fixture origin), rules-only. **[OWNER: confirm in the desktop side panel]** |
| Show on page (F25) | Click **Show on page** under a quote → the sentence is selected (extension) or highlighted (web preview) and scrolled into view. | READY (CI). Read-only; not exercised in the desktop side panel. Do not say the page is unaware: the page can observe the selection. **[OWNER: confirm in the desktop side panel]** |
| Consent Replay (F14) | Web preview: **Choose for yourself, with nothing preselected** → pick → **Confirm my choice** → neutral comparison with what the page had selected. | READY (CI), web preview and extension panel (panel as a tab on a fixture origin), rules-only. No score. **[OWNER: confirm in the desktop side panel]** |
| Escape Hatch (F36) | Store's fictional cancel flow → panel **Read this screen** on each screen → *An offer to keep your plan* … *A message that your cancellation request was received* → **Add to my record: I requested cancellation** (explicit click). | READY (CI, panel as a tab on a fixture origin), rules-only, fictional flow only. Say that most real merchants' wording would read as unknown. **[OWNER: confirm in the desktop side panel]** |
| My Subscriptions (F38) | Saved record listed in **My subscriptions**; two-click delete. | READY (CI). Memory only; say so. |
| Case File (F37) | Studio **Case File (synthetic)**: exact payload → **Approve this payload** → edit a field → approval no longer matches. | READY (CI) up to the send step. Send is disabled without cloud config, and the real adapter refuses C3; never show a test-generator draft as AI output. |
| Drift Watch (F34) | Saved record → plan price changed on the page by a script outside the demo controls (every $119.88 becomes $149.88, as in the test; the Mutation Lab cannot edit plan cards) → **Check this page again for changes** → *Price change detected* with both quotes. Cut unless that scripted edit is shown and disclosed. | READY (CI, panel as a tab on a fixture origin). Page text only. **[OWNER: confirm in the desktop side panel]** |
| Disarm (F32) | Trial G: **Preview untick** → **Confirm: untick it** → verified total → **Undo**. | **OWNER**: works only on the fictional demo store origin fixed at build time; needs a build for the hosted store origin. Say it only works on the fictional store. |
| Evidence Hunter (F08) | Open question → select the answering sentence on the same site → **Use selected text** → confirm → result changes. | READY (CI, fixture help page). **[OWNER: confirm on the store in the desktop side panel]** |
| Compare offers (F45) | Studio **Compare offers** → tick *I checked: the selected offers give me the same thing* → two annual offers ranked by worst-case total, two listed as not comparable with reasons. | READY (CI); public studio on fictional offers only, no cloud call. |

Consent Replay may be shown in the extension panel or the web preview. Show the Disclosure Score (F41)
only as the measured-only Prominence card with its "what the page's styles set" labels; never as a score or verdict.

## Checklist before recording

- [ ] STATUS re-read on the recording day. Any beat whose feature regressed is cut.
- [ ] Clean Chrome profile. Only fictional store tabs open. No personal bookmarks, accounts or
      notifications visible.
- [ ] Demo clock visible and labelled whenever dates matter.
- [ ] No App Check debug token, API key or console with secrets on screen.
- [ ] English narration, or English subtitles.
- [ ] Length 3:00 or under; uploaded to YouTube as a publicly visible video.
- [ ] Narration avoids "safe", "guaranteed", "verified offer", "zero bytes" and any claim of Chrome Web
      Store availability.
- [ ] Any cut beat is noted in the submission text.
