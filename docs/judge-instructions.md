# Judge instructions (draft)

> **Draft for the hackathon submission.** Items in **[OWNER: …]** brackets are filled in by the
> project owner after their own runs. Until they are filled in, nothing in those places has been
> verified. Current state of every feature: [`STATUS.md`](STATUS.md). Known gaps:
> [`known-limitations.md`](known-limitations.md).

**What has not been run yet.** Read this first, so nothing below is mistaken for more than it is:

- **Real Gemini Nano: NOT RUN** (G0b, the owner's hardware run). No extension result in our tests
  came from a real model. In browser tests, the panel's results came from the deterministic **rules-only**
  path, because the CI fake adapter only returns results the panel must discard. The model path was
  tested only with labelled CI fake adapters, which test logic and are not inference.
- **Real Firebase AI Logic cloud + App Check: NOT RUN** (G0c, the owner's Firebase project). The
  studio's cloud steps have been tested only with labelled fake generators.
- **The studio does not send Case File (C3) payloads to the cloud.** The real cloud adapter refuses
  them before any request. This is a lead decision; changing it needs owner approval.
- **Release extension build: BLOCKED** (owner config). You can build and load the **test build** instead.
- **Hosted deploy: NOT RUN.** Until the owner deploys, run the pages locally (below).
- **The bundled policy pack** in the test build is a **developer-authored synthetic test fixture**,
  written with an AI coding assistant. It is in the test build and the web preview only (release builds
  ship no pack), it is not cloud output, and it is **not owner-reviewed**, so none of its results is
  definite.

Everything you see uses **fictional merchants and synthetic text**. Square Deal never places an order,
never submits a form and never cancels anything. Its results describe a model of the page under stated
assumptions. They are not legal advice and not a merchant guarantee.

The steps in Parts 1–3 work today from a checkout of the repository, without any owner action. They
are covered by automated tests on the built pages. Part 4 (the extension) is covered by automated
tests with the panel opened as a tab on a fixture origin; steps that depend on the desktop side panel
or on the owner are marked **[OWNER: …]**.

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
- Hybrid route: **[OWNER]**`/hybrid/`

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
ordinary web page). It does show the same bundled synthetic test pack (the **Synthetic demo pack**
card, "not reviewed"): after step 3 the crash test lists **Extra tests from a pack: Bundled, not yet reviewed**, whose quotes are labelled "From the pack’s own source text, not from this page (its wording may name a different merchant)". These rows are candidates only and never change the main result.

**The core story (annual trial).**

1. Open `/preview/#s=trial-annual-a&t=2026-11-26T12:00Z&m=none`.
2. Click **Check this page**. The panel shows "Read: Fictional demo store — Square Deal web preview"
   and **Rules only**.
3. Fill in *Most you want to pay in total (US dollars, optional)* `0.00` and *Check charges up to
   (UTC)* `2027-12-01T00:00`, keep **No renewal charge**, then click **Review requirements** and
   **Confirm requirements**.
4. **Crash test**: for version A it shows **Conflicts**, naming the $119.88 renewal on the trial end
   date.
5. **Show on page (F25).** Under a quoted sentence, click **Show on page**. The store text that the
   quote came from is highlighted and scrolled into view (CSS Custom Highlight; the page is not
   rewritten). It works only when the quote matches exactly once in the visible store text; otherwise
   the panel says why. After you edit the page in the mutation lab, the button goes away and the result
   is marked stale.
6. **FutureLab** (*Try a different cancellation time*): type an exact UTC time and press Enter, or use
   the hour/day buttons. The total is recomputed by the engine (no AI): $0.00 before the cutoff,
   $119.88 after the renewal, and a range inside the 72-hour processing window. A time outside the
   horizon gives an inline error.
7. Pick *version C* (unclear effective time) from **Checkout scenario** and check again: the exit plan
   says **Depends**. Pick *version D* (no renewal price): the crash test says **Depends** and never
   treats the price as $0, and *Fill the gap* asks the top open question.
8. **Judge challenge**: apply a preset or a free edit in the mutation lab. The panel marks the result
   **Page changed — check again**. Click **Check this page** to analyse your text. In our real-store
   measurement on version A (STATUS), the *effective-time* preset changed the outcome (the exit plan's
   latest working request moves from 30 Nov to 3 Dec 2026, 11:59:59 UTC) and the *paraphrase* preset
   did not. The *access-clause* preset changes the outcome only when you have also set *I need access
   until (UTC, optional)*, for example `2026-12-02T12:00` (the exit plan then says **Depends**); with
   the step 3 requirements alone it does not. *Remove the price* turns the result into **Depends**. *Change the total (add a service fee)* also changes the outcome: today's charge and the minimum become unknown (never $0.00) and the exit plan says **Depends**. A free edit that changes the renewal clause to
   $5.00 is a known gap (see known-limitations): the $5.00 is not read as the renewal; the projected
   total becomes unknown (the page now has an amount we did not check), and with *Remove the price* as
   well the renewal stays unknown (**Depends**).
9. **Reset this scenario and the demo clock** restores the page (the panel then shows *Page changed*).

**Plain-language view (F30).** After step 3, open **Plain-language view of the terms**. A restatement
appears only where every word of the cited quote is accounted for; otherwise you see the quote alone
with a short doubt line such as "Shown as written.".

**Consent Replay (F14, web preview and extension panel).**

1. With trial A (or `/preview/#s=mealkit-intro-a&t=2026-11-26T12:00Z&m=none`) checked and requirements
   confirmed, open **Choose for yourself, with nothing preselected**.
2. The options and add-ons are listed with nothing ticked, each with the page's own quote. Choose an
   option (and add-ons if you want) and click **Confirm my choice**.
3. The panel says neutrally whether your choice is the same as what the page had selected, or names
   both. There is no score. The store page, its price and its terms do not change. **Skip this** records
   nothing. Your choice is kept in the panel only; it is not saved or sent.

**Promise Tests (F03).** These test exact "You can cancel at any time." wording against the page's own
processing, deadline and fee terms at three cancellation times.

1. Open `/preview/#s=stream-monthly-b&t=2026-11-26T12:00Z&m=none`, check the page and confirm
   requirements as in steps 2–3. The **Promise tests: "cancel anytime"** card shows **Holds, Holds,
   Holds**, each with its own quotes. (On this page cancellation takes effect when the request is
   received.)
2. Open `/preview/#s=stream-monthly-c&t=2026-11-26T12:00Z&m=none` and repeat. The card shows **Holds,
   Holds, Fails**. The last case (a request at 3 Dec 2026, 11:59:59 UTC) fails because a $7.99 renewal on
   3 Dec 2026 at 12:00 UTC can still be taken, citing the "up to 72 hours to process" sentence.
3. A small reviewed set of English rewordings of "cancel anytime" (for example "Cancel whenever you
   like") is tested as the same promise. Other paraphrases are not tested, on purpose.

Promise Tests are a model-based check of the page's terms against each other, not a statement by the
merchant. The same card is in the extension panel (Part 4).

## Part 2: the store alone (`/store/`)

Without the extension or the web preview, the store is only a fictional checkout page. It contains no
analysis and no answer key; a test checks that the store bundle carries no decision states. Use
**Checkout scenario** to see the 15 scenarios (annual trial A–I, meal box A–B, Stream Box A–C, and a Fitness Plus monthly membership with a minimum term and early cancellation fee) and the
mutation lab to edit clauses. **Start free trial** and similar buttons only show a notice.

The store also has a **fictional account page with a cancellation flow** (5 screens), used by the
Escape Hatch in Part 4: click **Open the fictional account page (cancellation flow)** in the demo
controls, or open `/store/#v=account&c=c1&t=2026-11-26T12:00Z`. Its own buttons (**Cancel plan**,
**Continue to cancel**, **Confirm cancellation**) only move between screens; nothing is submitted,
cancelled or sent. **Back to the fictional checkout** returns to the checkout.

## Part 3: policy studio (`/studio/`)

The studio has three views: **Policy pipeline**, **Compare offers** and **Case File (synthetic)**.

**Compare offers (F45), works without any cloud set-up.** Click **Compare offers**. The view ranks
fixed, fictional synthetic offers with the deterministic engine running in the page (no cloud call,
no free-text input). At first nothing is ranked: the two annual memberships are held back until you tick **I checked: the selected offers give me the same thing (same plan features and included extras)**. Then they are ranked by worst-case total ($49.00, then $119.88), and two offers are listed as *Not comparable* with a reason. Choose the intent *One
box, at most $25* and the billing structure *one-time* to rank the $26.99 one-time box. Each figure
links to the quote it rests on. Saved private offers in the extension are not part of this.

**Case File (synthetic) (F37), works without any cloud set-up, up to the send step.**

1. Click **Case File (synthetic)**. Choose one of the two fictional cases. The page shows the typed
   fields that would be sent (dates, amounts, a renewal-terms enum and two fixed fictional labels; no
   page text, quotes or free text) and *exactly* the canonical JSON payload.
2. Click **Approve this payload**. Then edit a fact field, for example move the purchase date one day earlier: the approval no longer matches, and the page asks you to approve again. An edit that contradicts the case, such as changing only the charge amount on the matching-charge case, is refused and cannot be approved.
3. **Send approved payload (C3)** is disabled with "Disabled: cloud not configured." That is the
   expected state. Even with the owner's cloud config, the real cloud adapter **refuses** C3 payloads
   before any request (lead decision; owner approval needed to change it). Drafts shown in our tests
   come from a generator labelled "Test generator (not a real model)", reachable only in tests.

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
text. The extension panel and the web preview (**Use a policy pack file (optional)** in both) can load a pack file you choose, always as a candidate only. Without the owner's cloud
config the studio cannot build a pack, so the bridge from a real cloud-built pack into the private
analysis cannot be shown end to end.

### Part 3b: hybrid route (`/hybrid/`) — built, awaiting owner config

`/hybrid/` runs Firebase AI Logic in `PREFER_ON_DEVICE` mode (Gemini Nano in Chrome when the on-device
model is ready, otherwise cloud Gemini), plus an `ONLY_IN_CLOUD` comparison button. It sends only one of
four fixed, fictional checkout fixtures bundled with the page, chosen by radio button and checked against
a build-time SHA-256 allowlist before any model call. There is no text input, and nothing from the
extension can reach this page. Each response shows the `inferenceSource` the SDK reported (`on_device`
or `in_cloud`). It sits next to the rules-only result, and the engine outcome is computed with the
validated model facts and without them, so you can see where they agree or differ. The source label is
for transparency, not a privacy safeguard. **Today it shows "Not configured" and makes no model call:**
real on-device and cloud runs on this page are **NOT RUN** (owner steps G0b/G0c). Our tests use
labelled fake generators, the real SDK with a fake `LanguageModel`, and a browser run with every
external request aborted.

---

## Part 4: the Chrome extension (test build, loaded unpacked)

### 4a. Load it

1. After `pnpm build` (Part 0), open `chrome://extensions`, turn on **Developer mode**, click **Load
   unpacked** and choose `apps/extension/dist/test`. Its name is "Square Deal (TEST BUILD — not for
   release)". It has the same CSP as a release. It also includes developer test pages, the bundled synthetic fixture pack, a synthetic Firebase config that does not work, and test-only switches (such as the CI fake model adapter) that stay off unless a test URL turns them on.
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
sends your page to the cloud instead. No real on-device model has run in our tests (G0b NOT RUN): extension results came from rules-only, and the model path has been exercised only with labelled CI fake adapters (unit tests and test-build e2e), never real inference.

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
7. **Show on page (F25).** Click **Show on page** under a quote. Square Deal asks the page to select
   that sentence and scroll to it. It does nothing if your cursor is in a form field on the page, if the
   page changed since the check, or if the quote is not exactly once in the visible text; the panel says
   which. It does not change the page's content, but the page can see the selection and the scroll.
8. **Promise Tests (F03).** Switch the store to `/store/#s=stream-monthly-b&t=2026-11-26T12:00Z&m=none`,
   check the page again and confirm requirements: **Holds, Holds, Holds**. With
   `stream-monthly-c`: **Holds, Holds, Fails**. With `stream-monthly-a` there is nothing to test.
9. **Keep a record.** Click **Save a record on this device**, then **Save the selected fields**. Then try **I requested cancellation**,
   **I saw a cancellation confirmation** or **I saw a charge**. A request is not treated as an
   effective cancellation. A charge you record shows **Ask the merchant about this charge**. It gives a local draft: for a charge that matches the saved terms it only asks for confirmation, and for one that can't be matched (for example $5.00) it asks about the charge. You can copy it only after you click **Approve this text**, and Square Deal does not send it. Also try **Download
   calendar reminder (.ics)**. Records live in the panel's memory only and are gone when it closes.
10. **My Subscriptions (F38, with F46).** The **My subscriptions** card lists the saved record, with
    the next known charge only when every saved scenario agrees, and observed totals per currency.
    **Delete this record** asks for a second click (**Delete permanently** or **Keep**). Memory only.
11. **Escape Hatch (F36).** With a record saved, click **Open the fictional account page
    (cancellation flow)** in the store's demo controls. In the panel, open **Cancelling? See what this
    screen appears to be** and click **Read this screen**. The panel names what the screen appears to be
    (for example *An offer to keep your plan*), with the page's quote. It shows no link, no step count
    and never presses anything on the page. Move through the flow with the page's own buttons and read
    each screen. On *Request received* the panel offers **Add to my record: I requested cancellation**;
    on *Cancellation complete*, **Add to my record: I saw a cancellation confirmation**. Nothing is added
    unless you click, and it is recorded as your report. On a screen it cannot classify (such as the
    checkout) it asks **I can't tell — which screen is this?**.

On a local dev server the store's own demo-control panel is read along with the page, because the
content script skips it only on the store origins fixed at build time. Our automated tests ran on a
fixture origin where it is skipped. Its effect on results on `localhost` (including steps 8 and 11) is
untested. **[OWNER: confirm steps 7, 8, 10 and 11 on the local or hosted store in desktop Chrome.]**

**Bundled test-pack tests (F01, F23): not visible on the local store.** The bundled fixture pack is
scoped to the test harness's fictional shop origin, so on `localhost` the panel shows no pack tests.
In our automated tests on that origin, the crash test shows **Extra tests from a pack: Bundled, not yet reviewed**, says no result from it is definite, and the main result is the same
with or without it.

### 4d. Optional: features tested only in the automated harness

These are CI-tested in real Chromium (rules-only) on a fixture origin. They have not been run in a
desktop Chrome side panel.

- **Evidence Hunter (F08).** When the panel asks a question, the *Find it in the merchant's terms*
  card asks you to select the answering sentence on the same site and press **Use selected text**,
  then confirm. Text is used only if it is clearly in scope for the checkout plan; otherwise the panel
  says why it refused. Text from another host is refused, and so is a selection Square Deal made itself
  with Show on page.
- **Drift Watch (F34).** After saving a record, click **Check this page again for changes**: before any change it says the page is consistent with your saved terms. In our automated test the test itself then changes the plan price on the page, because the mutation lab can edit only clauses and the plan price is not a clause. The record then says *Price change detected* and shows the saved and current quotes. You cannot make this price change with the store's own controls.
- **Disarm (F32): [OWNER: works only on the fictional demo store's origin fixed at build time
  (`SD_DEMO_STORE_ORIGINS`, an exact `https` origin, plus the `/store/` path). A locally built test
  build on `localhost` shows guidance text only. Fill in once a build for the hosted store origin
  exists.]** On that origin, choose the preselected add-on scenario (version G), **Preview untick**,
  then **Confirm: untick it**; the panel verifies the new total and offers **Undo (tick it again)**.

Disclosure Score (F41) is a measured-only slice: declared-style size and contrast, labelled as such, with no score or verdict; the image-based check is not built.

### 4e. Reset

- Store: click **Reset this scenario and the demo clock**.
- Extension: close the side panel (records are in memory only). To remove everything, remove the
  extension in `chrome://extensions`.
