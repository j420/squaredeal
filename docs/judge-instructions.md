# Judge instructions (draft)

> **Draft for the hackathon submission.** Items in **[OWNER: …]** brackets are filled in by the
> project owner after their own runs. Until they are filled in, nothing in those places has been
> verified. Current state of every feature: [`STATUS.md`](STATUS.md). Known gaps:
> [`known-limitations.md`](known-limitations.md).

Everything you see uses **fictional merchants and synthetic text**. Square Deal never places an order,
never submits a form and never cancels anything. Its results describe a model of the page under stated
assumptions. They are not legal advice and not a merchant guarantee.

There are two ways to look at Square Deal:

1. **With the extension in desktop Chrome** (the full product: private, on your device).
2. **Without installing anything** (the hosted web preview, the fictional store and the public policy
   studio).

The private, on-device analysis of your own pages runs only inside the extension. Path 2's web preview
runs the same rules, engine and panel on the fictional store only, with no AI.

---

## Path 1: Chrome extension (+ on-device model if your hardware supports it)

### 1a. Device and Chrome set-up

**[OWNER: to be completed after the owner's real-Nano run (G0b)]**
- Chrome version used: **[OWNER]**
- OS and hardware (GPU/VRAM or RAM/CPU) used: **[OWNER]**
- `chrome://on-device-internals` model version observed: **[OWNER]**
- Flags or settings needed, if any: **[OWNER]**
- Time and disk space the first model download took: **[OWNER]**

If your device cannot run the on-device model, the extension still works in **rules-only** mode
(see 1e). It will never send your page to the cloud instead.

### 1b. Install the extension

1. Get the extension:
   - **[OWNER: link to the release ZIP + its SHA-256, once the release build exists]**, unzip it; or
   - build it from source: `pnpm install --frozen-lockfile && pnpm build`. Then use
     `apps/extension/dist/test` (named "Square Deal (TEST BUILD — not for release)"). This build has the
     same code and CSP as a release, plus developer test pages.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the folder.
3. Pin Square Deal to the toolbar.

Do **not** load `apps/extension/dist/control`. It has its privacy CSP removed on purpose, for leak tests.

### 1c. Open the fictional store

Open **[OWNER: hosted store URL, to be filled after deploy]**`/store/`. To run the store locally instead,
run `pnpm --filter @sd/web dev` and open `/store/` at the address Vite prints. The local store's
demo-control panel is then read along with the page; see known limitations.

To reproduce the dates used in our walkthrough, add this to the store URL:
`#s=trial-annual-a&t=2026-11-26T12:00Z&m=none`. With this demo clock the trial ends on Thu 3 Dec 2026
at 12:00 UTC. Otherwise the demo clock starts at your current time. All store times are UTC.

### 1d. The story, click by click

**[OWNER: confirm each step in desktop Chrome with the side panel. The automated tests run the same
panel as a full tab with a simulated `activeTab` grant, because Playwright cannot open side panels.]**

1. In the store, pick a scenario from **Checkout scenario** (for example the first annual trial).
2. Click the **Square Deal** toolbar icon. The side panel opens. *(If the panel is opened as a normal
   tab instead, choose the store tab under **Tab to check**.)*
3. **On-device AI status.** If the panel offers **Set up on-device AI**, click it. Chrome downloads its
   built-in model. Chrome, not Square Deal, contacts Google for this. If the panel says the device cannot
   run the model, continue: you are in rules-only mode.
4. **1 Check page.** Click **Check this page**. The panel shows "Read: <page title>" and which source
   proposed the facts. The provenance strip says **Rules only** or Gemini Nano on this device, depending
   on what actually ran.
5. **Your requirements.** Fill in, for example:
   - *Most you want to pay in total (US dollars, optional)*: `0.00`
   - *Check charges up to (UTC)*: a date after the first renewal, e.g. `2027-12-01T00:00`
   - *I need access until (UTC, optional)*: leave empty, or set it to try the exit plan
   - *Renewals*: **No renewal charge**

   Then click **Review requirements** and **Confirm requirements**. The engine only runs on
   requirements you have confirmed.
6. **2 Crash test.** Read the card. It shows the state in words (for example "Conflicts with what you
   asked for"), the case that causes it, the modeled total and the exact quotes it relies on. In
   **FutureLab**, move the *Cancellation request, hours after purchase* slider (or type an exact UTC
   time). The modeled total is recomputed by the deterministic engine. No AI runs at this step.
7. **Exit plan.** If the page gives enough information, the panel shows the latest cancellation request
   that works in every modeled case. If it doesn't, the panel says what is missing.
8. **3 Fill the gap.** If the result is unresolved, the panel asks the question that would change the
   outcome most, for example whether cancellation counts on request or once processed. Answer it to see
   the result update.
9. **Change the page (judge challenge).** In the store's demo controls, apply a preset (for example
   *change effective-time wording*) or edit a clause freely. The panel marks the result
   **Page changed — check again**. Click **Check this page** again to analyse the new text. Your edits
   stay on the page: the store's CSP (`connect-src 'none'`, set in `firebase.json`) blocks it from
   sending anything.
   *Status: F28 is PARTIAL. STALE-on-change is tested end to end. That each preset changes the outcome
   is not yet recorded in STATUS.*
10. **4 Keep a record.** Click **Save a record on this device**. Then try **I requested cancellation**,
    **I saw a cancellation confirmation** or **I saw a charge**. A request is not treated as an
    effective cancellation. Try **Ask the merchant** for a local draft you can copy, and **Download
    calendar reminder (.ics)**. Records live in the panel's memory only.

Scenarios worth trying: the ambiguous effective-time variant (expect an unresolved result with both
readings shown); the missing-price variant (expect "unknown", never $0); the hidden-text variant
(hidden text is marked suspicious and cannot support a result); the preselected add-on variant.

### 1e. What to expect in rules-only mode

- The provenance strip says **Rules only**, and the privacy meter counts runs the guard refused before
  the model started.
- Facts come from fixed English patterns checked against exact quotes. Wording the rules don't
  recognise stays **unknown**, so results are more often *unresolved*. Unknown is never treated as zero.
- The engine, crash test, FutureLab, exit plan and records work the same way. They do not use AI.

### 1f. Reset

- Store: click **Reset this scenario and the demo clock**. This restores the original page, removes
  edits, and sets the clock to your current time.
- Extension: close the side panel. Records are kept in memory only, so they are gone. To remove
  everything, remove the extension in `chrome://extensions`.

---

## Path 2: no install (web preview + hosted store + policy studio)

**[OWNER: hosted URLs, to be filled after deploy]**
- Web preview: **[OWNER]**`/preview/`
- Store: **[OWNER]**`/store/`
- Studio: **[OWNER]**`/studio/`
- Access verified through the end of judging: **[OWNER]**

### Web preview (`/preview/`): the Crash Test without installing anything

One page: the fictional store (left; above on narrow screens) and a **Square Deal — web preview**
panel (right; below on narrow screens, use **Go to the Square Deal panel**). The panel's banner reads
*"Web preview on a fictional store · rules only (no AI) · nothing leaves this page — install the
extension to use on-device AI on your own pages"*.

What it is: the extension's own page-reading code, its fixed English rules, the deterministic engine
and the same panel UI, running in this page. What it is not: there is **no AI model** here (the
provenance strip always says **Rules only**), it reads only the fictional store on the same page,
and it keeps no records. It also does not demonstrate the extension's isolation: store and panel share
one ordinary web page. The page is served with `connect-src 'none'` (in `firebase.json`), so neither
the store nor the panel can send anything; your edits never leave the page.

1. Optional: to reproduce our dates, open `/preview/#s=trial-annual-a&t=2026-11-26T12:00Z&m=none`.
   The panel uses the store's **demo clock** as "now", so page dates and result dates agree.
2. Click **Check this page**. The panel shows "Read: Fictional demo store — Square Deal web preview"
   and **Rules only**. It reads the visible checkout text, not the demo controls or the panel itself.
3. Confirm requirements as in Path 1 step 5 (`0.00`, `2027-12-01T00:00`, **No renewal charge**).
4. **Crash test**: for version A it shows **Conflicts**, naming the $119.88 renewal on the trial end
   date. Try **FutureLab** (cancellation time what-ifs; engine only).
5. Pick *version C* (unclear effective time) and check again: the exit plan says **Depends**. Pick
   *version D* (no renewal price): the crash test says **Depends** and never treats the price as $0.
6. **Judge challenge**: apply a preset or a free edit in the mutation lab. The panel marks the result
   **Page changed — check again**; click **Check this page** to analyse your text.
7. **Reset this scenario and the demo clock** restores the page (the panel then shows *Page changed*).

*Current limits (see STATUS):* on the store's multi-plan page the rules do not yet bind "Due today
$0.00" to the selected plan (finding SP-1), so **Due now** shows *unknown* and no exit-plan latest
time is found. The fix belongs in the shared capture code, which the preview imports rather than
copies, so the preview gets it too. **[OWNER: re-check after the SP-1 fix lands.]** Clarification answers only appear when the top open question has fixed answers.

### Store

Pick scenarios and use the mutation lab as in steps 1 and 9 above. Without the extension or the web
preview, the store is only a fictional checkout page. It contains no analysis and no answer key; a test
checks that the store bundle carries no decision states.

### Policy studio (cloud half)

**[OWNER: real cloud runs are BLOCKED until the Firebase project, App Check and billing decision exist
(G0c). Confirm these steps on the deployed studio.]**

1. Check the status line. It should read "Cloud configured · Firebase AI Logic · model …". If it reads
   "Cloud not configured", no cloud request can be made and no AI output is shown.
2. Choose a public document (for example "Fictional Fitness Plus").
3. Click **Ask cloud: interpret policy (C1)**. The *Cloud proposed* column fills with candidate facts,
   and the *Validator* column accepts or rejects each one with a reason. Rejections are expected and
   shown on purpose.
4. Click **Ask cloud: generate tests (C2) …**, then **Build pack from accepted items**, then
   **Export pack JSON**. The pack shows its id, version and digest.

The studio sends only the listed synthetic/public documents and fixed options. It cannot send your own
text. Each card shows the inference source reported by the SDK. Runs vary.

*Current limitation:* the extension panel does not import packs yet, so the bridge from a studio pack
into the private analysis cannot be shown end to end.
