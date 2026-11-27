# Square Deal: submission-readiness report

Audit date: 27 Nov 2026. Read-only audit; nothing was edited or pushed.

**Deadlines**
- Official: Submission Period ends **30 Nov 2026, 14:00 PST** (22:00 UTC, 1 Dec 03:30 IST). Rule: "Commits pushed to the code repository after the Submission Period ends will not be evaluated."
- Internal cutoff: 30 Nov 20:00 IST (06:30 PST).
- Judges need access until **16 Dec 2026, 14:00 PT** (17 Dec 03:30 IST).

**Bottom line.** The code imports and calls Firebase AI Logic. No AI inference, on-device or cloud, has run at runtime yet (G0b and G0c are both BLOCKED). There is no hosted deploy and no release build. The G5 docs (db614cd) exist only on this machine. These are release blockers, not polish.

**Branch state.**
- db614cd is not on any remote (`git branch -r --contains db614cd` returned nothing).
- The remote default branch is `claude/sharp-mendel-4xqboq` at c0c17cb (`git ls-remote --symref origin HEAD`).
- The two branches have diverged from fffb697. Origin has 66f5e0a (F14/F26 in the panel), b118306 and c0c17cb.
- `git merge-tree` shows a clean merge. Resetting or force-pushing to db614cd would instead delete `apps/extension/test/panel-pack-age.test.tsx` and `tests/e2e/panel-consent-replay.spec.ts`.

---

## (A) Repo-fixable now (the owner approves the merge and push)

1. **Merge the G5 docs into the default branch, then reconcile them.**
   - Rule: "The repository must contain all necessary source code, assets, and instructions…", together with the commit-freeze rule.
   - Do a true merge of db614cd into `claude/sharp-mendel-4xqboq`. Do not reset or force-push.
   - After merging, update the F14/F26 lines to match origin STATUS (F14 PARTIAL, F26 IN_PROGRESS, with open review findings):
     - `docs/submission-draft.md:68`
     - `docs/submission-draft.md:183` (the "What's next" line)
     - `docs/judge-instructions.md:104` and `:282`
     - `README.md:113` and `:124`
   - Keep the conservative "web preview only" wording, or claim "in the panel" only after the 66f5e0a findings are fixed and re-verified. Under-claiming is compliant; over-claiming breaks "must function as … expressed in the text description".

2. **Add a value proposition.**
   - Rule: "…include … a value proposition" and "detail the value proposition".
   - Evidence: `git grep -i "value prop"` returns nothing at db614cd or on origin.
   - Change: add a `## Value proposition` paragraph to `README.md` and `docs/submission-draft.md`. It should say who it is for (a user at a subscription checkout), the problem (trial and renewal traps decided by processing or cutoff clauses) and the outcome (a counter-example and an exit plan with exact quotes, from rules and a deterministic engine).
   - Do not imply that on-device AI produces the result today (G0b is NOT RUN). Scope "no checkout data uploaded" to the extension's private path only.

3. **Make the hybrid claims conditional.**
   - Rule: "must function as … expressed in the text description".
   - `docs/submission-draft.md:118-125` describes Nano and cloud use in the present tense, which conflicts with `:131-138` (NOT RUN).
   - Until G0b and G0c pass, reword to "is built to use…".

4. **Explain App Check on the on-device path.**
   - Rule: "Firebase AI Logic requires App Check; debug tokens are accepted in submissions."
   - The extension calls `getAI` and uses `ONLY_ON_DEVICE` with no App Check (`packages/ai-local/src/guarded-adapter.ts:94-96`). App Check is banned in the extension by `eslint.config.js:103` and `.dependency-cruiser.cjs:12`, and the CSP sets `connect-src 'none'` (`apps/extension/csp.mjs:12`).
   - Add one sentence to submission-draft "Hybrid AI design" (`:116`) and README "Why hybrid AI" (`:34`). It should say that the ONLY_ON_DEVICE path makes no Firebase backend request, so App Check applies to the cloud studio. Present this as a design claim backed by the CSP and egress tests, not as something observed on a real model.

5. **Name the platform.**
   - Rule: "Web (Chrome): Integrating with Gemini Nano 4 via Firebase AI Logic…".
   - Add `Platform: Web (Chrome) — Chrome MV3 extension + web app` to `docs/submission-draft.md`. This is a prep aid; selecting the platform on the Devpost form is item B5.
   - Do not write "Nano 4" until G0b observes it.

6. **Fix the video wording.**
   - Rule: "made publicly visible on YouTube", "not … longer than 3 minutes", "in English or include English subtitles".
   - Change `docs/submission-draft.md:200` and `docs/video-shot-list.md:18` to "public YouTube link, ≤ 3:00, English narration or subtitles". Choosing Public rather than Unlisted is a cautious reading, not a rule quote.
   - Replace the stale "rules not verified verbatim" text in `docs/video-shot-list.md:20-22`, `docs/STATUS.md:90` and `docs/known-limitations.md:214` with the verbatim judging criteria.

7. **Add a Deadlines box.**
   - Put it in `docs/submission-draft.md`, `docs/owner-runbook-g0b.md` and `docs/owner-runbook-g0c.md`.
   - Copy `docs/IMPLEMENTATION_PLAN.md:23` and add the commit-freeze quote and the access-through date (16 Dec 14:00 PT). None of the owner-facing docs state these today.

8. **Close the licence placeholders.**
   - Rule: "Although Apache is preferred, any open source license can be used."
   - `LICENSE` is the canonical Apache-2.0 text (md5 3b83ef96…) on both branches.
   - Replace "[OWNER: confirm the licence…]" in `README.md:247` (it is `:221` on origin) and `docs/submission-draft.md:198-199` with a line that cites the rule.

9. **Add third-party licence notices.**
   - Rule: "…provided the Entrant complies with applicable open source licenses."
   - The bundles inline React (MIT) and Firebase (Apache-2.0) code. `grep -rlE '@license|Copyright|SPDX|MIT License' apps/extension/dist apps/web/dist` matches nothing, and `firebase.json` serves `apps/web/dist`.
   - Generate `THIRD_PARTY_NOTICES` for the production dependencies, from `pnpm licenses list --prod --json` plus the licence texts. Ship it in `apps/extension/dist/*` and `apps/web/dist`, reference it from `NOTICE`, and add a check to `scripts/verify-release.mjs`.
   - Severity is low for judging, but this is a real compliance gap.

10. **Fix the App Check runbook.**
    - `docs/owner-runbook-g0c.md:23` gives reCAPTCHA key steps only "Under option B". The code supports only `ReCaptchaEnterpriseProvider` (`apps/web/studio/src/firebase.ts:12,64`).
    - Either document the Enterprise key steps for option A (Spark) or add an env provider switch.
    - Runbook `:27` tells the owner to pre-create a debug token and pass it through env, but `firebase.ts:63` only sets the global to `true`, which makes the SDK generate a token. Make the runbook match the code.
    - Add a step to delete the dev debug token after G0c.

11. **Add a terms step.**
    - Rule: "Entrants must be authorized to use these third-party tools … in accordance with any terms."
    - Add a checklist step to both runbooks: accept the Chrome built-in AI / Gemini Nano terms, Google's Generative AI Prohibited Use Policy, and the Firebase / Gemini API terms. Record the acceptance in STATUS with no personal data.
    - `docs/owner-runbook-g0b.md` has no such step (`grep -iE 'terms|policy|accept'` returns nothing).

12. **Optional: build the planned hybrid route.**
    - Criterion: "how effectively does it use Firebase AI Logic hybrid inference".
    - No `PREFER_*` mode exists in the code; the only mode used is `ONLY_ON_DEVICE`.
    - Either build the planned D1 `PREFER_ON_DEVICE` route on fixed synthetic fixtures (`docs/IMPLEMENTATION_PLAN.md:61`, `docs/REVIEW_AND_PLAN.md:72`), or add a limitation explaining why the switching modes are not used for private data.

## (B) Owner actions, due before 30 Nov 14:00 PST (internal cutoff 30 Nov 20:00 IST)

1. **Decide ADR-0005 now** (billing and App Check provider). The rules say "All required tools … can be used at no cost through the free tier", so paid quota is not needed. Confirm in the console that reCAPTCHA Enterprise works on the chosen plan. G0c and the deploy depend on this decision.
2. **Run G0b** (`docs/owner-runbook-g0b.md`) on desktop Chrome.
   - Record the Chrome version, hardware, flags and the model version exactly as `chrome://on-device-internals` shows it.
   - Record k/N, `inferenceSource=on_device` and any failures.
   - Fill in judge-instructions 4b (`:199-206`).
   - The runbook uses `dist/test`, which has the synthetic config (`apps/extension/build.mjs:29,41`). Verify the release build separately, or say in the judge docs that the test build may not show AI output.
3. **Run G0c** (`docs/owner-runbook-g0c.md`).
   - Create the Firebase project and register the studio with reCAPTCHA Enterprise.
   - Record one real `in_cloud` C1 response and one request rejected without App Check (403, runbook `:49`).
   - Replace the `[OWNER]` placeholder at `submission-draft.md:139-140` with the results. If a run did not happen, keep the NOT RUN text.
4. **Deploy Firebase Hosting and attach a test build.**
   - Rule: "Access should be provided … by providing a link to a website, functioning demo, or a test build" and "available … until the Judging Period ends".
   - Deploy Hosting (runbook §5). Attach a release ZIP with its SHA-256, for example as a GitHub release.
   - Fill in `judge-instructions.md:48-51,197` and `submission-draft.md:201-202,205`.
   - State that access, App Check and quota are kept until 16 Dec 14:00 PT. Option A's quota "may run out during judging" (runbook `:9`).
5. **Fill the Devpost form.** Select the "Web (Chrome)" platform and resolve every `[OWNER]` marker in all five docs:
   - submission-draft `:13`, `:139-140`, `:180`, `:198-208`
   - judge-instructions `:48-51`, `:169`, `:197`, `:201-202`
   - README `:247`
   - video-shot-list `:18`, `:34-40`, `:48-54`
   - known-limitations `:215`

   Draft line 5 says: "Do not submit with placeholders left in." Never invent a URL or a result.
6. **Disclose pre-existing work and summarise the build.**
   - Rule: "must disclose any other pre-existing code or work … Must provide a summary of what you built during the submission period".
   - Confirm whether the specification kit, or anything else, predates 11 Nov. The first commit is cd77ccf, 26 Nov 2026 12:51 UTC.
   - Replace `submission-draft.md:206-207` with a "Pre-existing work: none / list" line and a "Built 26–30 Nov 2026" summary drawn from the 212-commit history.
7. **Check the repository on GitHub.**
   - Rule: "The repository must be public…" and the licence must be "visible … in the About section".
   - Make https://github.com/j420/squaredeal public. Confirm the About sidebar shows "Apache-2.0" on the default branch (`claude/sharp-mendel-4xqboq`, which has `LICENSE` at its root).
   - Fill in the URL at `submission-draft.md:198`. Tag the evaluated commit. Make no substantive pushes after the deadline.
8. **Record the video.**
   - Rules: "Should include footage that shows the Project functioning on the platform(s)" and "must function as depicted in the video".
   - Use the desktop Chrome side panel. Film beats 3 and 5 only from real G0b and G0c runs, with the provenance strip showing the actual source. Cut any beat that did not run and say so on screen.
   - Do not show the studio-to-panel import (F23 PARTIAL, `video-shot-list.md:36`).
   - Upload as a public YouTube video under 3:00 with English narration or subtitles.
9. **Protect keys and tokens.**
   - Rule: "must not include production API keys, live Google Cloud project secrets…".
   - Use a judging-only Firebase web app with a restricted key (AI Logic, App Check and Installations APIs; allowed origins only). Never commit `firebase.web-config.local.json`.
   - Never put a debug token in the testing instructions or the form.
   - Run `pnpm verify:release` on the final ZIP.
10. **Optional: trademark check.** Run a quick clearance check on "Square Deal" for payments and consumer software. Any disclaimer should be generic and should not name a third-party mark. Do not add a square-shaped logo.

## (C) Risks

- **No runtime AI yet (Stage One risk, "reasonably applies the requirements").** Without owner config, the studio returns `not_configured` before `initializeApp` (`apps/web/studio/src/firebase.ts:29-32,59`) and its buttons are disabled (`App.tsx:191`). The extension refuses before a model is created (`guarded-adapter.ts:115-116,133-136`). Container Chromium reports `availability()=unavailable` (STATUS `:14`). A judge would see zero AI output today.
- **Gemini Nano 4 is unproven.** No submission doc names "Nano 4", and the model version is a placeholder. Web/Chrome is the only platform claim (Android F50 is BLOCKED). This is a wording and evidence risk, not an automatic fail.
- **Hybrid scoring.** The split design (extension `ONLY_ON_DEVICE` plus a plain cloud studio) has no `PREFER_*` mode. The two halves are not connected at runtime (F23), so no single surface shows both on-device and cloud sources.
- **Literal App Check reading.** A reviewer may flag that the extension uses Firebase AI Logic without App Check. App Check has run nowhere yet. The hosted studio can only use reCAPTCHA Enterprise, because the debug path is DEV-only (`firebase.ts:46,63`).
- **Install-and-run path unverified.** The desktop Chrome toolbar-to-side-panel flow is NOT RUN (`judge-instructions.md:213-215`). Localhost results are untested (`:252-255`). CI has never been executed (`README.md:197`). The "Parts 1-3 work today" claim rests on fake-adapter tests only.
- **Judging-period availability.** Quota, App Check site-key domains and the project must stay live through 16 Dec. None of this has been verified (STATUS F43, NOT RUN).
- **Local-only docs.** db614cd exists only on this machine and has no remote backup until it is pushed.
- **Web key in the release ZIP.** The release build would embed the owner's web API key, and the ZIP would be linked from the testing instructions. This has not happened yet (release build BLOCKED); mitigate with B9.

## (D) Met

- Firebase AI Logic is imported and actually called in code:
  - `packages/ai-local/src/guarded-adapter.ts:20,94-96,157`
  - `packages/ai-cloud/src/cloud-adapter.ts:9,55-56,82`
  - entry points `apps/extension/src/panel/main.tsx:9,35` and `apps/web/studio/src/firebase.ts:11-13,61-65`
- The text description covers how Firebase AI Logic is used (`submission-draft.md:116-129`), but only as a planned design until G0b and G0c run.
- The features and functionality summary exists (`submission-draft.md:25-91`). It is stale against origin but under-claims, so it is compliant (see A1).
- `LICENSE` is the canonical Apache-2.0 text on both branches. `NOTICE` is present.
- AI-assistant use is disclosed (`submission-draft.md:111-114`, `README.md:233-242`).
- The docs honestly mark real versus NOT RUN and BLOCKED.
- The video length plan (2:50) and English captions are planned.
- No production keys, live secrets or PII are in the repo: `git grep -E "AIza[0-9A-Za-z_-]{20,}"` over all refs found nothing, and `.gitignore` covers `dist/`, `.env*` and the local config.
- All merchant, policy and checkout data is fictional and synthetic.
- No third-party advertising, logo or endorsement appears.
- Materials are in English.
- No login is needed: the app has no Auth, so judges need no credentials.
- The deadline conversion in the spec is correct (`docs/IMPLEMENTATION_PLAN.md:23`).

Sources: rules extract `/tmp/claude-0/-home-user-squaredeal/18903f71-5e01-5075-9910-ec712640da15/scratchpad/hackathon-rules-report.md`; docs worktree `/home/user/squaredeal/.claude/worktrees/agent-acf38dc22f9ece240` (db614cd); code at `origin/claude/sharp-mendel-4xqboq` (c0c17cb).

The last audit result in the input was cut off mid-text (the content-lens "original work" item). It duplicates B6, so it is merged there. Only results that verification confirmed are included. Two items it marked unconfirmed (the stale F14/F26 docs and the App Check debug token) are kept at the lower severity verification assigned them: A1, A10, B9 and C.
