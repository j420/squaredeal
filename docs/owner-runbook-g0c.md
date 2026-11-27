# Owner runbook — Firebase project, App Check and the real cloud call (G0c)

> The harness-report checker (`evidence/schema/validate-harness-report.mjs`) is a consistency check, not proof of a real run: real runs are produced by you, the owner, on your own hardware and account, and their evidence (saved harness JSON, screenshots, logs) is recorded with the report.

> **Deadlines**
>
> - **Official:** the Submission Period ends **30 Nov 2026, 14:00 PST** (22:00 UTC; 1 Dec 2026, 03:30 IST).
> - **Internal cutoff:** 30 Nov 2026, 20:00 IST (06:30 PST). Finish this run well before it.
> - **Commit freeze:** "Commits pushed to the code repository after the Submission Period ends will not be evaluated, except for modifications permitted in writing by the Sponsor or Devpost under this section."
> - **Judge access:** the Project must stay available "until the Judging Period ends": **16 Dec 2026, 14:00 PT** (17 Dec 2026, 03:30 IST).

≈ 30–45 min of console work. Unblocks: real cloud policy analysis (F21 cloud half, F22, F23), the hosted studio, and the release build of the extension. **Never paste secrets into chat or commit them.** The Firebase *web config* (apiKey, projectId, appId) is public by design; App Check *debug tokens* are secret.

**Unverified items:** the Firebase console labels and some terms below could not be checked from the build container (firebase.google.com was blocked). Follow the console if it differs and tell me what you saw.

## 0. Decide billing (ADR-0005)
- **Option B (recommended if you can approve a small budget):** Blaze plan + reCAPTCHA Enterprise. Before linking billing, set a budget alert. Note that alerts do not cap spend; the kill switch is Remote Config / disabling the API.
  - *Observed in the G0c run, 27 Nov 2026:* the project showed "Blaze plan". The owner reported that the console would not let them create a budget alert because the billing account is funded by granted credits. So no budget alert exists for this run. Limit spend by hand: check the credit balance on the Cloud billing page, and if usage looks wrong, turn off the AI Logic API (the kill switch).
- **Option A:** Spark (no billing) + Gemini Developer API free tier. Only synthetic/public text is ever sent. Quota may run out during judging.

**App Check provider (both options).** The studio code supports only reCAPTCHA Enterprise: `apps/web/studio/src/firebase.ts` always calls `initializeAppCheck` with `ReCaptchaEnterpriseProvider` and the site key from `VITE_APPCHECK_SITE_KEY`. There is no reCAPTCHA v3 switch. So option A and option B both need a reCAPTCHA Enterprise key (§3). Whether reCAPTCHA Enterprise can be enabled on your project under option A without a billing account is not verified from here; check it in the console first. If it cannot, G0c cannot run on option A with the current code: record G0c as BLOCKED, or choose option B.

## 0a. Terms
1. **Terms (before the first run).** Confirm you have read and accepted each of these, then record it:
   - [ ] the Chrome built-in AI / Gemini Nano terms that Chrome and its built-in AI documentation present;
   - [ ] Google's Generative AI Prohibited Use Policy;
   - [ ] the Firebase terms, and the Gemini API terms for the Gemini Developer API that Firebase AI Logic uses.

   Record it in `docs/STATUS.md` (Environment section, "Third-party terms acceptance" line) as the date and the list of terms accepted. No name, email address or account ID.

## 1. Project and apps
1. Firebase console → *Add project* → name e.g. `square-deal-hackathon`. Analytics: **off** (we don't use it).
2. *Project settings → Your apps → Add app → Web*, twice:
   - `square-deal-studio`: tick "Also set up Firebase Hosting".
   - `square-deal-extension`: the private extension uses only its public config and never calls the cloud.
3. Copy each app's config object (apiKey, authDomain, projectId, appId).

## 2. AI Logic
1. Console → *AI Logic* → *Get started* → choose **Gemini Developer API**.
2. Note the models listed as available. We pin `gemini-3.5-flash-lite` in `packages/ai-cloud`; tell me if it is not offered.
   - *Observed in the G0c run, 27 Nov 2026:* the owner enabled AI Logic, and the console listed no models. Model availability is therefore unverified until the first studio generation. A "model not found"-style error at that point means the pinned id has to change.

## 3. App Check (required for AI Logic)
These steps are the same under option A and option B, because the code supports only reCAPTCHA Enterprise.

1. Create a **reCAPTCHA Enterprise** key: Google Cloud console, in the same Google Cloud project as the Firebase project → *reCAPTCHA* (enable the reCAPTCHA Enterprise API if asked) → create a **website (score-based)** key. Do not create a classic reCAPTCHA v3 key; the studio cannot use one.
2. Add the key's domains: `<project-id>.web.app` and `<project-id>.firebaseapp.com`, plus `localhost` for dev.
3. Firebase console → *App Check* → *Apps* → register `square-deal-studio` with the **reCAPTCHA Enterprise** provider and that site key.
   - *Observed in the G0c run, 27 Nov 2026:* the console lists the Enterprise provider as **"Fraud Defense (formerly known as reCAPTCHA Enterprise)"**. A separate **"reCAPTCHA"** entry asks for a *reCAPTCHA secret key* and shows "reCAPTCHA Classic is deprecated, please use Google Cloud Fraud Defense instead." Choose **Fraud Defense**. The classic entry does not match `ReCaptchaEnterpriseProvider`. At first the owner could not find "reCAPTCHA" in the Cloud console, but later created a key there (the exact path is not recorded).
4. *App Check → APIs → Firebase AI Logic* → check enforcement is **on**. It is reportedly auto-enforced since 2 Nov 2026.
5. **Debug token for the dev studio run (optional; dev server only).** You do not create the token in advance. This is what the code does:
   - Put `VITE_APPCHECK_DEBUG=true` in `apps/web/.env.local` (next to the two values in §4; the site key is still required) and start the dev server with `pnpm --filter @sd/web dev`.
   - Only on the dev server (`import.meta.env.DEV`) and only with that flag, `firebase.ts` sets `self.FIREBASE_APPCHECK_DEBUG_TOKEN = true` before `initializeAppCheck`. With the value `true`, the App Check SDK generates a debug token itself and prints it in the browser's developer console.
   - Copy that token from the console and register it: Firebase console → *App Check* → *Apps* → `square-deal-studio` → ⋮ → *Manage debug tokens* → *Add*.
   - The token is a secret. Never paste it into chat, a doc, a commit, a screenshot, the Devpost form or the testing instructions. Nothing in the repository reads it from the environment.
   - Production builds (`vite build`, and so the hosted studio) drop that line entirely, so the hosted studio always uses reCAPTCHA Enterprise.

## 4. Give me the public configs
Create these locally (both gitignored), or share them through the secure credential flow:
- `apps/extension/firebase.web-config.local.json` ← extension app config. This unblocks the **release** extension build.
- `apps/web/.env.local`:
  ```
  VITE_FIREBASE_CONFIG={"apiKey":"…","authDomain":"…","projectId":"…","appId":"…"}
  VITE_APPCHECK_SITE_KEY=<recaptcha site key>
  ```
The web config is public, so pasting it into chat is acceptable. The debug token is not. Add `VITE_APPCHECK_DEBUG=true` to `apps/web/.env.local` only for a dev-server debug run (§3 step 5), and remove it afterwards.

## 5. First deploy (O4, by Sat 28 Nov 18:00 IST at the latest — earlier is better)
Run these on your machine:
```
npm i -g firebase-tools@<pinned version I give you>
firebase login
cp .firebaserc.example .firebaserc   # set your project id
pnpm install --frozen-lockfile && pnpm --filter @sd/web build
firebase hosting:channel:deploy preview   # check it, then:
firebase deploy --only hosting
```
Then open `https://<project-id>.web.app/studio/` and run one synthetic generation. I will check the result for `inferenceSource: in_cloud`, the model id, and that a request **without** App Check is rejected (401 or 403).
   - *Observed on 27 Nov 2026, from the guide's container, before deploy:* a synthetic `generateContent` POST to `firebasevertexai.googleapis.com/v1beta/projects/<project-id>/models/gemini-3.5-flash-lite:generateContent` with only the public `x-goog-api-key` and no `X-Firebase-AppCheck` header returned **HTTP 401**, `"status": "UNAUTHENTICATED"`, `"message": "Firebase App Check token is invalid."`. So App Check enforcement rejects the request, with 401 rather than 403. Model availability is still unverified, because the request was rejected before reaching the model. The results go into STATUS exactly as observed.

## 5a. After G0c: remove the debug token
1. Firebase console → *App Check* → *Apps* → `square-deal-studio` → ⋮ → *Manage debug tokens* → **delete** the token you registered in §3 step 5.
2. Remove `VITE_APPCHECK_DEBUG=true` from `apps/web/.env.local`.
3. Optionally clear the site data for the dev-server origin in the browser profile you used, so no generated token is left behind there.
4. Tell me it is done; I record "debug token deleted" in STATUS with the date only.

## 5b. Hybrid route: observe `on_device` and `in_cloud` (D1, ADR-0008; after §3–§5)
The same `apps/web/.env.local` config enables `/hybrid/`. Register nothing extra: it uses the studio's web app and App Check key. If App Check reports an unknown domain, add the hosting domain to the reCAPTCHA key.
1. **`in_cloud`:** open `https://<project-id>.web.app/hybrid/` in a browser **without** a ready on-device model (for example a browser with no `LanguageModel` global, or Chrome where `chrome://on-device-internals` shows no model). The status line must read "Configured". Pick a fixture → **Run: prefer on device (PREFER_ON_DEVICE)**. Expect the badge `in_cloud · Gemini via Firebase AI Logic`. Then click **Run in the cloud for comparison (ONLY_IN_CLOUD)**; expect `in_cloud` again.
2. **`on_device`:** open the same URL in desktop Chrome where G0b showed the model as available (`docs/owner-runbook-g0b.md`). The page line "On-device: This browser reports the on-device model is available" should show. If it says "can be downloaded", click **Download the on-device model** and wait. Then click **Run: prefer on device**; expect `on_device · built-in browser model; the SDK does not report which model`. Click **Run in the cloud for comparison**; the "Sources seen on this page" line should now count both `on_device` and `in_cloud`.
3. For each run record: fixture id, mode, the badge text, the validator line (accepted/rejected counts), the "Same/Different engine outcome" line and the duration. Do this N = 5 times per source (ADR-018), and report k/N with failures. An SDK error or "No model result" is a result too; record it, do not retry it away.
4. In DevTools → Network, check that the only non-origin hosts are `firebasevertexai.googleapis.com`, `content-firebaseappcheck.googleapis.com` and the reCAPTCHA hosts. Tell me about any other host (the `/hybrid/**` CSP in `firebase.json` would block it; ADR-0008).
5. Optional negative check: block `content-firebaseappcheck.googleapis.com` in DevTools (Network → Block request domain). Then use **Run in the cloud for comparison (ONLY_IN_CLOUD)**, or a browser with no `LanguageModel` global. That run must show "No model result" with no badge. A **Run: prefer on device** on a browser whose on-device model is available is expected to *succeed* with an `on_device` badge, because the on-device path needs no App Check token. In every case, no request may reach `firebasevertexai.googleapis.com` while App Check is blocked.

## 6. Bundled policy packs: owner review sign-off (F23; no cloud needed; ADR-0007)
The extension's TEST build bundles one fixture pack, `apps/extension/src/panel/packs/pk_sd-fixture-shop-brightline.json`. Release and control builds bundle none, and `node scripts/verify-release.mjs` checks this.

What the pack is:
- **Developer-authored** (may use coding assistants): `createdWith.provider: "developer-authored"`, `author: "square-deal-integration-lane"`, `tooling: "Claude Code (AI coding assistant)"`. An AI coding agent wrote it in a development session. It is **not runtime-model output**: neither Square Deal's on-device model nor a Firebase AI Logic cloud call produced it.
- It holds candidate tests only, with no clause facts and no expected answers.
- It is scoped to the fictional fixture shop `shop.sd-fixture.test`.

`BUNDLED_PACK_MANIFEST` in `packages/extract/src/pack/bundledPacks.ts` is **empty**. Until you sign off:
- the panel loads the pack as `bundled-unreviewed`;
- the panel shows "Bundled test pack (synthetic; not yet reviewed by the owner)";
- no pack result is ever definite and no pack fact is merged.

Nothing inside the file can change this; `reviewState` in the JSON is ignored.

To sign it off (only after you have read it yourself):
1. Read every scenario candidate in the JSON against the `sourceDocs[0].text` it quotes.
2. Run `npx vitest run --project unit apps/extension/test/controller-pack.test.ts`. This re-checks the file, so the importer's recomputed digest equals the file's `"digest"` line at the end of the JSON. Use that value.
3. Add ONE entry to `BUNDLED_PACK_MANIFEST`:
   ```ts
   { packId: 'pk_sd-fixture-shop-brightline', version: '1.2.0', digest: 'sha256:<the 64 hex from step 2>',
     reviewedBy: '<your handle or role — not personal data>', reviewedAt: '<ISO date of your review, e.g. 2026-11-28T00:00:00Z>',
     note: 'Owner review of the developer-authored synthetic fixture-shop pack.' }
   ```
4. Update the tests that pin the unreviewed state. The `shipped manifest` test is in `apps/extension/test/controller-pack.test.ts`, and the `bundled-unreviewed` expectations live in `apps/extension/test/panel-pack.test.tsx` and `tests/e2e/panel-ledger-pack.spec.ts`. Then run `pnpm test:unit` and `pnpm build && npx playwright test`.

Any edit to the pack JSON changes its digest, so the old entry stops matching and the pack falls back to `bundled-unreviewed`. That means it fails closed and needs a fresh review.
