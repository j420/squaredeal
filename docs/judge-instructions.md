# Judge instructions (draft)

> **Draft for the hackathon submission.** Items in **[OWNER: …]** brackets are filled in by the
> project owner after their own runs. Until they are filled in, nothing in those places has been
> verified. Current state of every feature: [`STATUS.md`](STATUS.md). Known gaps:
> [`known-limitations.md`](known-limitations.md).

**What has not been run yet.** Read this first, so nothing below is mistaken for more than it is:

- **Real Gemini Nano: NOT RUN** (G0b, the owner's hardware run). Every extension result in our tests
  came from the deterministic **rules-only** path.
- **Real Firebase AI Logic cloud + App Check: NOT RUN** (G0c, the owner's Firebase project). The
  studio's cloud steps have been tested only with labelled fake generators.
- **Release extension build: BLOCKED** (owner config). You can build and load the **test build** instead.
- **Hosted deploy: NOT RUN.** Until the owner deploys, run the pages locally (below).

Everything you see uses **fictional merchants and synthetic text**. Square Deal never places an order,
never submits a form and never cancels anything. Its results describe a model of the page under stated
assumptions. They are not legal advice and not a merchant guarantee.

The steps in Parts 1–3 work today from a checkout of the repository, without any owner action. Steps
marked **[OWNER: …]** need something only the owner can provide.

---

## Part 0: set-up (once)

Requirements: Node 22 (`>=22.12 <23`) and pnpm 10.28.0 (`corepack enable`).

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm --filter @sd/web dev
```

`pnpm build` prints "release BLOCKED"; that is expected (see above). The last command starts a local
Vite server for the store, the web preview and the studio. Open the paths below at the address it
prints. The Vite dev server does not send the hosting headers in `firebase.json` (such as
`connect-src 'none'`); our automated tests serve the built pages with those headers.

**[OWNER: hosted URLs, to be filled after deploy, with access verified through the end of judging]**
- Web preview: **[OWNER]**`/preview/`
- Store: **[OWNER]**`/store/`
- Studio: **[OWNER]**`/studio/`

All store times are UTC. Every URL below includes a demo clock (`t=2026-11-26T12:00Z`) so that the
dates match ours. Without it, the demo clock starts at your current time. If the page is already open
when you change the `#…` part of the URL, reload it.

---

## Part 1: web preview (`/preview/`), no extension needed

One page holds the fictional store (left; above on narrow screens) and a **Square Deal — web
preview** panel (right; below on narrow screens, use **Go to the Square Deal panel**). The banner reads
*"Web preview on a fictional store · rules only (no AI) · nothing leaves this page — install the
extension to use on-device AI on your own pages"*.

What it is: the extension's own page-reading code, its fixed English rules, the deterministic engine
and the same panel UI, running in this page. What it is not: there is **no AI model** here (the
provenance strip always says **Rules only**), it reads only the fictional store on the same page, it
keeps no records, and it does not demonstrate the extension's isolation (store and panel share one
ordinary web page).

**The core story (annual trial).**

1. Open `/preview/#s=trial-annual-a&t=2026-11-26T12:00Z&m=none`.
2. Click **Check this page**. The panel shows "Read: Fictional demo store — Square Deal web preview"
   and **Rules only**.
3. Fill in *Most you want to pay in total (US dollars, optional)* `0.00` and *Check charges up to
   (UTC)* `2027-12-01T00:00`, keep **No renewal charge**, then click **Review requirements** and
   **Confirm requirements**.
4. **Crash test**: for version A it shows **Conflicts**, naming the $119.88 renewal on the trial end
   date.
5. **FutureLab** (*Try a different cancellation time*): type an exact UTC time and press Enter, or use
   the hour/day buttons. The total is recomputed by the engine (no AI): $0.00 before the cutoff,
   $119.88 after the renewal, and a range inside the 72-hour processing window. A time outside the
   horizon gives an inline error.
6. Pick *version C* (unclear effective time) from **Checkout scenario** and check again: the exit plan
   says **Depends**. Pick *version D* (no renewal price): the crash test says **Depends** and never
   treats the price as $0, and *Fill the gap* asks the top open question.
7. **Judge challenge**: apply a preset or a free edit in the mutation lab. The panel marks the result
   **Page changed — check again**. Click **Check this page** to analyse your text. In our real-store
   measurement on version A (STATUS), the *effective-time* and *access-clause* presets changed the
   outcome and the *paraphrase* preset did not. The other presets are not recorded as outcome changes.
8. **Reset this scenario and the demo clock** restores the page (the panel then shows *Page changed*).

**Promise Tests (F03, web preview only).** These test exact "You can cancel at any time." wording
against the page's own processing, deadline and fee terms at three cancellation times.

1. Open `/preview/#s=stream-monthly-b&t=2026-11-26T12:00Z&m=none`, check the page and confirm
   requirements as in steps 2–3. The **Promise tests: "cancel anytime"** card shows **Holds, Holds,
   Holds**, each with its own quotes. (On this page cancellation takes effect when the request is
   received.)
2. Open `/preview/#s=stream-monthly-c&t=2026-11-26T12:00Z&m=none` and repeat. The card shows **Holds,
   Holds, Fails**. The last case (a request at 3 Dec 2026, 11:59:59 UTC) fails because a $7.99 renewal on
   3 Dec 2026 at 12:00 UTC can still be taken, citing the "up to 72 hours to process" sentence.
3. Paraphrased wording (for example "Cancel whenever you like") is not tested, on purpose.

Promise Tests are not in the extension panel yet. They are a model-based check of the page's terms
against each other, not a statement by the merchant.

## Part 2: the store alone (`/store/`)

Without the extension or the web preview, the store is only a fictional checkout page. It contains no
analysis and no answer key; a test checks that the store bundle carries no decision states. Use
**Checkout scenario** to see the 14 scenarios (annual trial A–I, meal box A–B, Stream Box A–C) and the
mutation lab to edit clauses. **Start free trial** and similar buttons only show a notice.

## Part 3: policy studio (`/studio/`)

**Compare offers (F45), works without any cloud set-up.** Click **Compare offers**. The view ranks
fixed, fictional synthetic offers with the deterministic engine running in the page (no cloud call,
no free-text input). By default the two annual memberships are ranked by worst-case total ($49.00,
then $119.88), and two offers are listed as *Not comparable* with a reason. Choose the intent *One
box, at most $25* and the billing structure *one-time* to rank the $26.99 one-time box. Each figure
links to the quote it rests on. Saved private offers in the extension are not part of this.

**Cloud pipeline (C1/C2 → pack).** Without the owner's Firebase config the status line reads **"Cloud
not configured"**: no cloud request can be made and no AI output is shown. That is the expected state
today.

**[OWNER: real cloud runs are BLOCKED until the Firebase project, App Check and billing decision exist
(G0c). Confirm these steps on the deployed studio before keeping them in this document.]**

1. The status line should read "Cloud configured · Firebase AI Logic · model …".
2. Choose a public document (for example "Fictional Fitness Plus").
3. Click **Ask cloud: interpret policy (C1)**. The *Cloud proposed* column fills with candidate facts,
   and the *Validator* column accepts or rejects each one with a reason.
4. Click **Ask cloud: generate tests (C2) …**, then **Build pack from accepted items**, then
   **Export pack JSON**. The pack shows its id, version and digest.

The studio sends only its listed synthetic/public documents and fixed options. It cannot send your own
text. The extension panel does not import packs yet, so the bridge from a studio pack into the private
analysis cannot be shown end to end.

---

## Part 4: the Chrome extension (test build, loaded unpacked)

### 4a. Load it

1. After `pnpm build` (Part 0), open `chrome://extensions`, turn on **Developer mode**, click **Load
   unpacked** and choose `apps/extension/dist/test`. Its name is "Square Deal (TEST BUILD — not for
   release)". It has the same code and CSP as a release, plus developer test pages.
2. Pin Square Deal to the toolbar.

Do **not** load `apps/extension/dist/control`. It has its privacy CSP removed on purpose, for leak tests.

**[OWNER: link to the release ZIP + its SHA-256, once the release build exists (currently BLOCKED)]**

### 4b. Device and on-device model

**[OWNER: to be completed after the owner's real-Nano run (G0b, NOT RUN)]**
- Chrome version used: **[OWNER]**
- OS and hardware (GPU/VRAM or RAM/CPU) used: **[OWNER]**
- `chrome://on-device-internals` model version observed: **[OWNER]**
- Flags or settings needed, if any: **[OWNER]**
- Time and disk space the first model download took: **[OWNER]**

If your device cannot run the on-device model, the extension works in **rules-only** mode. It never
sends your page to the cloud instead. Rules-only is the only mode our tests have exercised.

### 4c. The story, click by click

Our automated tests open the panel as a full tab with a simulated `activeTab` grant, on a fixture
origin, because Playwright cannot open side panels. **The real toolbar → side panel flow in desktop
Chrome has not been verified (NOT RUN). [OWNER: confirm each step below in desktop Chrome.]**

1. Open the local store, e.g. `/store/#s=trial-annual-a&t=2026-11-26T12:00Z&m=none`.
2. Click the **Square Deal** toolbar icon to open the side panel. *(If the panel is opened as a normal
   tab instead, choose the store tab under **Tab to check**.)*
3. If the panel offers **Set up on-device AI**, that asks Chrome to download its built-in model;
   Chrome, not Square Deal, contacts Google for this. If the panel says the device cannot run the
   model, continue in rules-only mode.
4. Click **Check this page**. The provenance strip says **Rules only** or Gemini Nano on this device,
   depending on what actually ran.
5. Enter requirements as in Part 1 step 3, then **Review requirements** and **Confirm requirements**.
6. Read the crash test, FutureLab and exit plan as in Part 1. If a question is shown under *Fill the
   gap*, answer it; the next question changes.
7. **Keep a record.** Click **Save a record on this device**. Then try **I requested cancellation**,
   **I saw a cancellation confirmation** or **I saw a charge**. A request is not treated as an
   effective cancellation. Try **Ask the merchant** for a local draft you can copy, and **Download
   calendar reminder (.ics)**. Records live in the panel's memory only and are gone when it closes.

On a local dev server the store's own demo-control panel is read along with the page, because the
content script skips it only on the store origins fixed at build time. Its effect on results there is
untested.

### 4d. Optional: features tested only in the automated harness

These are CI-tested in real Chromium (rules-only) on a fixture origin. They have not been run in a
desktop Chrome side panel.

- **Evidence Hunter (F08).** When the panel asks a question, the *Find it in the merchant's terms*
  card asks you to select the answering sentence on the same site and press **Use selected text**,
  then confirm. Text is used only if it is clearly in scope for the checkout plan; otherwise the panel
  says why it refused. Text from another host is refused.
- **Drift Watch (F34).** After saving a record, edit the plan price with the mutation lab's free edit,
  then click **Check this page again for changes**. The record says *Price change detected* and shows
  the saved and current quotes. Before any edit it says the page is consistent with your saved terms.
- **Disarm (F32): [OWNER: works only on the fictional demo store's origin fixed at build time
  (`SD_DEMO_STORE_ORIGINS`, an exact `https` origin, plus the `/store/` path). A locally built test
  build on `localhost` shows guidance text only. Fill in once a build for the hosted store origin
  exists.]** On that origin, choose the preselected add-on scenario (version G), **Preview untick**,
  then **Confirm: untick it**; the panel verifies the new total and offers **Undo (tick it again)**.

### 4e. Reset

- Store: click **Reset this scenario and the demo clock**.
- Extension: close the side panel (records are in memory only). To remove everything, remove the
  extension in `chrome://extensions`.
