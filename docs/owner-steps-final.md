# Owner steps: deploy, one real cloud run, real Gemini Nano

Checked against commit `5410769` on `claude/sharp-mendel-4xqboq`. Every command, button label and file path below was read from the code at that commit. `firebase-tools@15.36.0` command syntax was checked with `--help`.

**Not verifiable from the build container:** Firebase and Google Cloud console labels, and Chrome's hardware and version requirements. The container cannot reach firebase.google.com or developer.chrome.com. Where a console screen differs from this guide, follow the console and note what you saw.

**Never paste secrets** (passwords, App Check debug tokens, sign-in codes, billing details) into chat, the repo, screenshots or Devpost. The Firebase web config (apiKey, projectId, appId) and the reCAPTCHA site key are public. They still stay in gitignored files only.

**Copy config values straight from the Firebase console**, never from a chat message: chat surfaces mask API keys (e.g. `AIzaSyBM••••…`), and a masked or invisible character breaks every cloud request. Since `65da719` the build and the pages reject any config value that is not printable ASCII and name the field (never the value).

> **Hosting site changed (28 Nov 2026).** Google Safe Browsing flagged both `fb-ailogic26vrt-3214` hosts
> (review requests submitted). The public site is now `square-deal-demo-kqvt` in the same project. Deploy as
> before to the default site's `preview` channel, then copy it across:
> `npx -y firebase-tools@15.36.0 hosting:clone fb-ailogic26vrt-3214:preview square-deal-demo-kqvt:preview --project fb-ailogic26vrt-3214`,
> check it, then `... hosting:clone square-deal-demo-kqvt:preview square-deal-demo-kqvt:live --project fb-ailogic26vrt-3214`.
> Add every new hostname to the reCAPTCHA key before testing. Build the extension with
> `SD_DEMO_STORE_ORIGINS=https://square-deal-demo-kqvt.web.app`.

**Already done:** project `fb-ailogic26vrt-3214` on Blaze (credits), AI Logic enabled, App Check registered for `square-deal-studio` with Fraud Defense (formerly reCAPTCHA Enterprise), enforcement observed (a request without a token got HTTP 401).

Commands are written for macOS/Linux Terminal, or **Git Bash** on Windows.

---

## Step 1: Deploy, preview channel first (about 20 min)

### 1.1 Check the tools

```bash
node --version
```
**Expect** `v22.x`, at least `v22.12`. Not 23 or 24.
*If you see another version:* install Node 22 LTS from nodejs.org, or run `nvm install 22 && nvm use 22`, then run the check again.

```bash
corepack enable && pnpm --version
```
**Expect** `10.28.0`. The repo pins this version through `packageManager`.
*If you see "permission denied":* run `sudo corepack enable` on macOS/Linux, or use an administrator terminal on Windows. *If it still fails:* replace every `pnpm` below with `npx -y pnpm@10.28.0`.

```bash
npx -y firebase-tools@15.36.0 --version
```
**Expect** `15.36.0`. Every `firebase` command below runs through `npx`, so nothing is installed globally.

### 1.2 Get the code

**Fresh copy:**
```bash
git clone -b claude/sharp-mendel-4xqboq https://github.com/j420/squaredeal.git
cd squaredeal
```
**Or update an existing copy:**
```bash
cd squaredeal && git checkout claude/sharp-mendel-4xqboq && git pull
```
**Expect** `git log --oneline -1` to show `5410769` or a later commit.

### 1.3 The two config files (skip any that already exist)

Both files are gitignored. Take the values from the Firebase console → **Settings → General → Your apps**.

`apps/web/.env.local` takes the **square-deal-studio** app's config, on **one line**, plus the site key:
```bash
cat > apps/web/.env.local <<'EOF'
VITE_FIREBASE_CONFIG={"apiKey":"<apiKey>","authDomain":"fb-ailogic26vrt-3214.firebaseapp.com","projectId":"fb-ailogic26vrt-3214","appId":"<studio appId>"}
VITE_APPCHECK_SITE_KEY=<Fraud Defense / reCAPTCHA Enterprise site key>
EOF
```

`apps/extension/firebase.web-config.local.json` takes the **square-deal-extension** app's config. You need it in Step 3:
```bash
cat > apps/extension/firebase.web-config.local.json <<'EOF'
{ "apiKey": "<apiKey>", "authDomain": "fb-ailogic26vrt-3214.firebaseapp.com", "projectId": "fb-ailogic26vrt-3214", "appId": "<extension appId>" }
EOF
```

The project file:
```bash
echo '{ "projects": { "default": "fb-ailogic26vrt-3214" } }' > .firebaserc
```

Check that git ignores both config files:
```bash
git check-ignore -v apps/web/.env.local apps/extension/firebase.web-config.local.json
```
**Expect** two lines, each naming `.gitignore`. *If a line is missing:* stop, and do not commit anything.

Never add `VITE_APPCHECK_DEBUG=true` for this deploy. It is only for a local dev server.

### 1.4 Build the web app

```bash
pnpm install --frozen-lockfile
```
```bash
pnpm --filter @sd/web build
```
**Expect** the build to finish without errors, and `apps/web/dist/` to contain `store/`, `studio/`, `hybrid/` and `preview/`.
*If the install fails with "lockfile":* you are on the wrong commit; go back to 1.2.

### 1.5 Sign in to Firebase (your own browser)

```bash
npx -y firebase-tools@15.36.0 login
```
A browser window opens. Sign in with the Google account that owns the project and approve. **Expect** `Success! Logged in as …`. Do not copy anything from this page into chat.

### 1.6 Deploy to a preview channel

```bash
npx -y firebase-tools@15.36.0 hosting:channel:deploy preview --expires 7d --project fb-ailogic26vrt-3214
```
**Expect** the output to end with a channel URL such as `https://fb-ailogic26vrt-3214--preview-xxxxxxxx.web.app`. (The exact wording of that line is not verified here.) Copy that hostname.
*If you see "Hosting not set up" or "site not found":* open the Firebase console → **Hosting** → **Get started**, click through the setup (no commands needed), then run the deploy again.

### 1.7 Allow the preview domain in the reCAPTCHA key

App Check only works on domains that are listed on the key. The preview hostname is new.

Google Cloud console → project `fb-ailogic26vrt-3214` → **Security → Fraud Defense / reCAPTCHA** → open the key → **Edit** the domain list. Make sure it contains:
- `square-deal-demo-kqvt.web.app`
- `fb-ailogic26vrt-3214.firebaseapp.com`
- `localhost`
- the preview hostname from 1.6, for example `fb-ailogic26vrt-3214--preview-xxxxxxxx.web.app`

Save, and wait a few minutes.

**Firebase Auth "authorised domains" are not needed.** The site does not use Firebase Authentication (no `firebase/auth` import anywhere in the code).

### 1.8 Check every page on the preview

Open each one at `https://<preview-host>`:

| Page | Expected |
|---|---|
| `/` | redirects to `/store/` |
| `/store/#s=trial-annual-a&t=2026-11-26T12:00Z&m=none` | the fictional checkout page |
| `/preview/#s=trial-annual-a&t=2026-11-26T12:00Z&m=none` | store plus the "Square Deal — web preview" panel; **Check this page** works (rules only) |
| `/studio/` | top line: **"● Cloud configured · Firebase AI Logic · model `gemini-3.5-flash-lite` (pinned; to be verified) · App Check: reCAPTCHA Enterprise"** |
| `/hybrid/` | top line: **"● Configured · Firebase AI Logic · cloud model `gemini-3.5-flash-lite` …"** |

*If you see "○ Cloud not configured (missing …)":* `apps/web/.env.local` was missing or wrong when you built. Fix it, then repeat 1.4 and 1.6.

*Quick cloud test on the preview:* in `/studio/`, click **Ask cloud: interpret policy (C1)** once.
- *If you get an App Check / reCAPTCHA error:* the preview domain is not yet on the key (1.7). Wait 5 minutes and retry. If it still fails, skip to 1.9 and test on the live site instead.
- *If you see "model not found" (or similar):* the pinned model is not offered. Stop and send the exact error text. The model id needs changing in code.

### 1.9 Production deploy (only after 1.8 looks right)

```bash
npx -y firebase-tools@15.36.0 deploy --only hosting --project fb-ailogic26vrt-3214
```
**Expect** `Deploy complete!` and `Hosting URL: https://square-deal-demo-kqvt.web.app`. Repeat the table in 1.8 on `https://square-deal-demo-kqvt.web.app`.

### 1.10 Rollback and kill switch (read now, use if needed)

- **Stop all AI spend immediately:** Google Cloud console → **APIs & Services** → **Firebase AI Logic API** (`firebasevertexai.googleapis.com`) → **Disable**. The studio and hybrid pages then show errors, but the store and preview pages still work. Re-enable the API to undo.
- **Watch the credits:** Google Cloud console → **Billing** → **Credits** / **Reports**. Budget alerts were not available on this credit-funded account, so check this by hand, daily until judging ends (16 Dec 2026).
- **Undo a bad deploy:** Firebase console → **Hosting** → release history → **Rollback** on the previous release.
- **Take the whole site offline:**
  ```bash
  npx -y firebase-tools@15.36.0 hosting:disable --project fb-ailogic26vrt-3214
  ```
- **Delete the preview channel when done:**
  ```bash
  npx -y firebase-tools@15.36.0 hosting:channel:delete preview --project fb-ailogic26vrt-3214
  ```

---

## Step 2: One real Studio generation on the live site (about 10 min)

Open `https://square-deal-demo-kqvt.web.app/studio/` in a normal browser window, and keep the **Policy pipeline** view.

1. **Check the top line.** It must read **"● Cloud configured …"** (see 1.8).
2. **1. Public terms:** choose **"Fictional Fitness Plus — membership terms (synthetic)"**. Only fixed, fictional documents can be chosen; there is no text box.
3. Click **Ask cloud: interpret policy (C1)**. The button shows "Asking cloud…".
   **Expect** that **2. Cloud proposed** shows a meta line with a **Cloud** badge:
   `<promptId> · prompt <version> · model gemini-3.5-flash-lite (requested, pinned) · <time UTC> · <N> ms · source in_cloud`
   *If you see an error instead:* copy the exact error text. An error is a result; do not keep retrying it away.
4. **3. Validator:** read the cards. Each one says **✓ accepted** or **✗ rejected**, with a reason. Count both kinds for "C1 clause facts" and "C1 ambiguities". *If you see "✗ C1 output rejected as a whole":* record that; it is a valid result.
5. Back in column 2, click **Ask cloud: generate tests (C2) from N validated facts**. **Expect** a second Cloud meta line with `source in_cloud`, and **C2 scenario candidates** verdicts in column 3.
6. In column 3, click **Build pack from accepted items**.
7. **4. Pack:** note the **Trust** line and the **Contents** line (`N clause facts · M scenario candidates`). Open **Details** and note the **Pack** (`packId@version`) and **Fingerprint** values. *If you see "✗ No proposed term passed the validator" or "✗ Not relevant":* record it as the result.
8. *Optional:* click **Export pack JSON (candidate)** and **Download run log (synthetic only)**. Both save to your computer and contain only synthetic text, with no keys or tokens. Keep them for the evidence folder.

**Do not capture:** other browser tabs, your account avatar or email, DevTools request headers (they carry App Check tokens), or anything from the sign-in page. The studio has no personal data in it.

**Send back** (paste the text into the integrator session):
```
Studio run, live site, <date/time UTC>
Document: Fictional Fitness Plus — membership terms (synthetic)
C1 meta line: <paste>
C1 validator: facts accepted X / rejected Y; ambiguities accepted X / rejected Y
C2 meta line: <paste>
C2 validator: accepted X / rejected Y
Pack: <packId@version>  Fingerprint: <value>  Contents: <line>  Trust: <line>
Errors (exact text), if any:
```

---

## Step 3: Real Gemini Nano in desktop Chrome (about 30 min, plus the model download)

### 3.1 Device and Chrome

From `docs/owner-runbook-g0b.md` (not re-verified here; `chrome://on-device-internals` is authoritative):
- desktop Chrome on Windows 10/11, macOS 13+, Linux or Chromebook Plus;
- a GPU with more than 4 GB VRAM, **or** at least 16 GB RAM and 4 CPU cores;
- about 22 GB free on the drive that holds the Chrome profile;
- an unmetered network for the first download;
- the extension needs **Chrome 138 or later** (`minimum_chrome_version` in the manifest).

Update Chrome (`chrome://settings/help`), then open `chrome://on-device-internals` and note the model status and version. No flags are set by this repo. If the page or the model needs a flag on your Chrome version, note which one.

### 3.2 Read the terms first

Accept the Chrome built-in AI terms and Google's Generative AI Prohibited Use Policy. Record only the date and the list of terms.

### 3.3 Harness run with the TEST build (G0b)

The real-Nano harness exists only in the test build; release builds contain no test pages.

```bash
pnpm build
```
`pnpm build` builds all three extension variants plus the web app. **Expect** it to finish; `apps/extension/dist/test/` must exist.

1. `chrome://extensions` → turn on **Developer mode** → **Load unpacked** → choose `apps/extension/dist/test`. The extension's name is "Square Deal (TEST BUILD — not for release)". Never load `dist/control`.
2. Copy the extension ID and open `chrome-extension://<ID>/test-pages/nano-harness.html`.
3. Click **Arm** (step 1 on the page) and wait. **Expect** "Final state: available".
   - *If you see "downloadable" or a progress bar:* keep the tab open until it reaches available. It can take a long time.
   - *If you see "unavailable" or "api_missing":* stop. Real Nano is **BLOCKED** on this device. Send that exact text plus the `chrome://on-device-internals` status.
4. Click **Run**. **Expect** three result lines plus "Guard with LanguageModel hidden: capability_missing". Click **Save JSON**.
5. Turn Wi-Fi off, reload the harness page, click **Run** again, and **Save JSON** again. Then turn Wi-Fi back on.
6. Remove the test extension in `chrome://extensions` before 3.4, so the two builds don't get mixed up.

### 3.4 Build and load the RELEASE extension

Rebuild with the hosted store origin set, so the panel recognises the fictional store's demo controls. You need `apps/extension/firebase.web-config.local.json` from 1.3.
```bash
SD_DEMO_STORE_ORIGINS=https://square-deal-demo-kqvt.web.app pnpm build:release
```
```bash
pnpm verify:release
```
**Expect** the build to finish and `verify:release` to exit without errors. *If the build prints "release: BLOCKED — … firebase.web-config.local.json not present":* create that file (1.3).

`chrome://extensions` → **Load unpacked** → `apps/extension/dist/release`. Pin it to the toolbar.

### 3.5 Check a store page in the side panel

1. Open `https://square-deal-demo-kqvt.web.app/store/#s=trial-annual-a&t=2026-11-26T12:00Z&m=none`.
2. Click the **Square Deal** toolbar icon. The side panel opens.
3. The **On-device AI status** card shows one of:
   - "On-device AI is ready. …": continue.
   - "The on-device model can be downloaded by Chrome. …": click **Set up on-device AI** and wait for "Download: 100%".
   - "This device cannot run the on-device model. …": record it. The panel will run rules only. That is correct behaviour, but it is not Nano evidence.
4. *Optional egress check:* right-click inside the panel → **Inspect** → **Network** tab → tick **Preserve log**.
5. Click **Check this page**.
6. **Expect** the provenance strip to read **"Gemini Nano on this device"** (or **"Rules only"** if the model was not used), and the **Private mode — this session** card to list **"AI check(s) ran on this device"** with sizes only.
7. Enter requirements: *Most you want to pay in total* `0.00`, *Check charges up to (UTC)* `2027-12-01T00:00`, keep **No renewal charge** → **Review requirements** → **Confirm requirements**. **Expect** the crash test to show **Conflicts**, naming the $119.88 renewal.
8. **Egress check:** in the panel's DevTools Network tab, every request should be `chrome-extension://…`. Any `http(s)://` request from the panel is a defect: write down the host. Chrome's own model download is not made by the panel and does not appear there.
9. *If the strip says "A result reported a cloud source … discarded":* record that exact line. It is the privacy guard working, and it must be reported.

### 3.6 `/hybrid/` with the on-device model

In the same Chrome, open `https://square-deal-demo-kqvt.web.app/hybrid/`.
1. The status line must read **"● Configured …"**. Note the **On-device** line, for example "This browser reports the on-device model is available". If it says "can be downloaded", click **Download the on-device model** and wait.
2. Pick the fixture **Fictional Fitness Plus — Annual trial**, variant **Original page wording** (id `fitness-annual-original`).
3. Click **Run: prefer on device (PREFER_ON_DEVICE)**. **Expect** the badge **"On this device (on_device) · built-in browser model; the SDK does not report which model"**. If the model was not ready, you get "In the cloud (in_cloud) · Gemini via Firebase AI Logic"; record whichever appears.
4. Click **Run in the cloud for comparison (ONLY_IN_CLOUD)**. **Expect** "In the cloud (in_cloud) …".
5. Note the line "Where responses on this page came from: on this device × N, in the cloud × M", the validator line, and the "Same/Different engine outcome" line for each run.
6. The full protocol is 5 runs per source; see `docs/owner-runbook-g0c.md` §5b. An SDK error or "No model result" is also a result; record it.

---

## What to send back (checklist)

Paste text, not secrets. Screenshots must show only the page.

- [ ] **Deploy:** preview URL and status of each page (1.8); live URL `https://square-deal-demo-kqvt.web.app` and status of each page (1.9).
- [ ] **reCAPTCHA domains:** the list on the key (domain names only).
- [ ] **Studio run:** the block from Step 2, including any error text.
- [ ] **Chrome:** version, OS, GPU/VRAM or RAM/CPU, and the model status/version line from `chrome://on-device-internals`; flags used (or "none").
- [ ] **G0b harness:** the two saved JSON files (online and offline). Put them in `evidence/g0b/` or attach them.
- [ ] **Extension panel:** the provenance strip text, the Private-mode card lines, the crash-test result, and the egress check result (`none` or the hosts seen).
- [ ] **/hybrid/:** for each run, the fixture, mode, badge text, validator line, engine-outcome line and duration; the "Where responses … came from" counts.
- [ ] **Terms accepted:** date and list.
- [ ] **Anything that differed from this guide:** the exact text you saw.
