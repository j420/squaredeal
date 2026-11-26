# Owner runbook — Firebase project, App Check and the real cloud call (G0c)

≈ 30–45 min of console work. Unblocks: real cloud policy analysis (F21 cloud half, F22, F23), the hosted studio, and the release build of the extension. **Never paste secrets into chat or commit them.** The Firebase *web config* (apiKey, projectId, appId) is public by design; App Check *debug tokens* are secret.

**Unverified items:** the Firebase console labels and some terms below could not be checked from the build container (firebase.google.com was blocked). Follow the console if it differs and tell me what you saw.

## 0. Decide billing (ADR-0005)
- **Option B (recommended if you can approve a small budget):** Blaze plan + reCAPTCHA Enterprise. Before linking billing, set a budget alert. Note that alerts do not cap spend; the kill switch is Remote Config / disabling the API.
- **Option A:** Spark (no billing) + Gemini Developer API free tier. Only synthetic/public text is ever sent. Quota may run out during judging.

## 1. Project and apps
1. Firebase console → *Add project* → name e.g. `square-deal-hackathon`. Analytics: **off** (we don't use it).
2. *Project settings → Your apps → Add app → Web*, twice:
   - `square-deal-studio`: tick "Also set up Firebase Hosting".
   - `square-deal-extension`: the private extension uses only its public config and never calls the cloud.
3. Copy each app's config object (apiKey, authDomain, projectId, appId).

## 2. AI Logic
1. Console → *AI Logic* → *Get started* → choose **Gemini Developer API**.
2. Note the models listed as available. We pin `gemini-3.5-flash-lite` in `packages/ai-cloud`; tell me if it is not offered.

## 3. App Check (required for AI Logic)
1. Create a reCAPTCHA key. Under option B, in Google Cloud console → *reCAPTCHA* → create a **website (score-based)** key.
2. Add the key's domains: `<project-id>.web.app` and `<project-id>.firebaseapp.com`, plus `localhost` for dev.
3. Firebase console → *App Check* → *Apps* → register `square-deal-studio` with the **reCAPTCHA Enterprise** provider and that site key.
4. *App Check → APIs → Firebase AI Logic* → check enforcement is **on**. It is reportedly auto-enforced since 2 Nov 2026.
5. For the dev studio run: *App Check → Apps → ⋮ → Manage debug tokens → Add* a token. Keep it secret. Provide it to this cloud session through **environment settings / secrets** (I'll request it with a secure form), never in chat.

## 4. Give me the public configs
Create these locally (both gitignored), or share them through the secure credential flow:
- `apps/extension/firebase.web-config.local.json` ← extension app config. This unblocks the **release** extension build.
- `apps/web/.env.local`:
  ```
  VITE_FIREBASE_CONFIG={"apiKey":"…","authDomain":"…","projectId":"…","appId":"…"}
  VITE_APPCHECK_SITE_KEY=<recaptcha site key>
  ```
The web config is public, so pasting it into chat is acceptable. The debug token is not.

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
Then open `https://<project-id>.web.app/studio/` and run one synthetic generation. I will check the result for `inferenceSource: in_cloud`, the model id, and that a request **without** App Check is rejected (403). The results go into STATUS exactly as observed.
