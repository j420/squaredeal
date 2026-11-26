# Video shot list (draft, ≤ 2:50)

Based on the storyboard in [`REVIEW_AND_PLAN.md`](REVIEW_AND_PLAN.md) §4 (Product) and
[`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) §12.1. **Rule for every beat:** show only what has
actually run. Never show a fake model response. Never imply that a merchant enforces anything. Never use
the words "safe", "guaranteed" or "verified" about an offer. If a beat's gate is not met at recording
time, cut or replace the beat rather than staging it. Record in a clean Chrome profile with fictional
data only, and disclose any preparation, such as a preloaded model.

**Runtime state at the time of writing:** real Gemini Nano NOT RUN (G0b), real Firebase AI Logic cloud
+ App Check NOT RUN (G0c), release build BLOCKED (owner config), hosted deploy NOT RUN. Every beat
marked READY (CI) shows the **rules-only** path; say so on screen or in narration.

**[OWNER: video link (public, < 3 min, English captions) once recorded.]**

Judging criteria (from search snippets; **the rules were not verified verbatim**, so the owner checks
them before recording): Technological Implementation (effective use of hybrid Firebase AI Logic), Design,
Potential Impact, Quality of the Idea.

Legend:
- **READY (CI)**: the behaviour is covered by automated tests (rules-only path, Playwright Chromium).
  The owner must still record it in desktop Chrome.
- **OWNER**: needs an owner step that has not happened yet.
- **PARTIAL**: the feature is not complete. Show only the tested part, or cut the beat.

| # | Time | Beat | On screen | Narration (draft) | Criterion | Readiness |
|---|---|---|---|---|---|---|
| 1 | 0:00–0:10 | Hook | Fictional store: 7-day free trial, then $119.88/year. | "You need this for six days and want to pay nothing. Does the checkout let you?" | Potential Impact, Quality of the Idea | READY (store, F43 PARTIAL: hosted deploy NOT RUN) |
| 2 | 0:10–0:25 | Intent | Panel: budget $0.00, horizon, *No renewal charge*, **Review → Confirm requirements**. | "Square Deal only checks requirements you have confirmed." | Design | READY (CI) |
| 3 | 0:25–0:45 | Private extraction | **Check this page**. Provenance strip shows the *actual* source. | "Gemini Nano reads the checkout on this device. Firebase AI Logic, on-device only." | Technological Implementation | **OWNER**: real Nano NOT RUN (G0b). If it is unavailable on the recording device, show **Rules only** honestly and say so. **[OWNER: the real source label and k/N result from the G0b run]** |
| 4 | 0:45–1:10 | Crash test: conditional witness + breakpoint | Crash Test card with the two readings ("$119.88 if cancelling only counts once processed and processing takes 24 h or longer" / "$0.00 if it counts on request"), quotes, breakpoint, latest robust request time. | "Here's the case that breaks your plan, the exact sentence behind it, and the point where it flips." | Quality of the Idea, Technological Implementation | READY (CI) for the engine and UI. **[OWNER: confirm the exact headline on the store scenario chosen; the $119.88 wording above is from the UI lane's real engine output on a synthetic fixture]** |
| 5 | 1:10–1:35 | Cloud pack | Studio: Public terms → Cloud proposed → Validator (✓/✗ with reasons) → Pack id, version and digest. | "Public policy text, never yours, goes to Gemini in the cloud. The validator rejects what the text doesn't support. What's left becomes a data-only test pack." | Technological Implementation (hybrid) | **OWNER**: real cloud NOT RUN (G0c), hosting not deployed. Importing the pack into the panel is **not wired** (F23 PARTIAL): show the studio only, or cut. **[OWNER: real run screenshot with `in_cloud`, model id, accepted/rejected counts]** |
| 6 | 1:35–1:55 | Exit plan | Exit plan with the latest request time in UTC and your local time, plus the assumptions. FutureLab slider moved across the boundary. | "Cancel before this moment and every modeled case stays at $0. This is a model, not a promise from the merchant." | Design, Potential Impact | READY (CI) |
| 7 | 1:55–2:20 | Clause mutation (climax) | Judge edits a clause in the store's mutation lab → panel shows **Page changed — check again** → re-check → new result. | "Change one sentence. Square Deal notices, and recomputes from the new text." | Quality of the Idea, Technological Implementation | **PARTIAL** (F28): STALE plus re-check is tested. STATUS's real-store table records an outcome change on trial A for the *effective-time* and *access-clause* presets (paraphrase holds); use one of those. **[OWNER: confirm on the recording device]** |
| 8 | 2:20–2:35 | Record + reminder | **Save a record on this device** → **I requested cancellation** (status stays open) → **Download calendar reminder (.ics)**. Demo clock labelled. | "A request isn't a cancellation until you see it confirmed. Your record stays on your device." | Potential Impact, Design | READY (CI). Records are in memory only; say so. |
| 9 | 2:35–2:50 | Privacy proof + honest limits | Terminal: `pnpm test:security` output, then the control build leaking to the sink. Closing card with the measured figures and limits. | "Square Deal's extension pages are blocked from making network requests, and the control build shows our tests catch leaks. Here's what we measured, and what we haven't yet." | Technological Implementation | READY (CI) for the security run. **[OWNER: real Nano/cloud figures as measured, including failures]** |

Total: 2:50.

## Alternate beats (swap in only if time allows; same rules)

| Beat | On screen | Readiness |
|---|---|---|
| Promise Tests (F03) | Web preview, `stream-monthly-c`: "cancel anytime" → **Holds, Holds, Fails**, the fail citing "up to 72 hours to process". | READY (CI), **web preview only**; not in the extension panel. Label it as the web preview, rules-only. |
| Drift Watch (F34) | Saved record → price edited in the mutation lab → **Check this page again for changes** → *Price change detected* with both quotes. | READY (CI, panel as a tab on a fixture origin). Page text only. **[OWNER: confirm in the desktop side panel]** |
| Disarm (F32) | Trial G: **Preview untick** → **Confirm: untick it** → verified total → **Undo**. | **OWNER**: works only on the fictional demo store origin fixed at build time; needs a build for the hosted store origin. Say it only works on the fictional store. |
| Evidence Hunter (F08) | Open question → select the answering sentence on the same site → **Use selected text** → confirm → result changes. | READY (CI, fixture help page). **[OWNER: confirm on the store in the desktop side panel]** |
| Compare offers (F45) | Studio **Compare offers**: two annual offers ranked, two listed as not comparable with reasons. | READY (CI); public studio on fictional offers only, no cloud call. |

Do not show the subscriptions ledger or portfolio (F38/F46): they are not mounted in the panel.

## Checklist before recording

- [ ] STATUS re-read on the recording day. Any beat whose feature regressed is cut.
- [ ] Clean Chrome profile. Only fictional store tabs open. No personal bookmarks, accounts or
      notifications visible.
- [ ] Demo clock visible and labelled whenever dates matter.
- [ ] No App Check debug token, API key or console with secrets on screen.
- [ ] Captions in English.
- [ ] Narration avoids "safe", "guaranteed", "verified offer", "zero bytes" and any claim of Chrome Web
      Store availability.
- [ ] Any cut beat is noted in the submission text.
