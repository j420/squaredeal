# Owner runbook — G0b real Gemini Nano evidence (≈ 30 min + model download)

> The harness-report checker (`evidence/schema/validate-harness-report.mjs`) is a consistency check, not proof of a real run: real runs are produced by you, the owner, on your own hardware and account, and their evidence (saved harness JSON, screenshots, logs) is recorded with the report.

> **Deadlines**
>
> - **Official:** the Submission Period ends **30 Nov 2026, 14:00 PST** (22:00 UTC; 1 Dec 2026, 03:30 IST).
> - **Internal cutoff:** 30 Nov 2026, 20:00 IST (06:30 PST). Finish this run well before it.
> - **Commit freeze:** "Commits pushed to the code repository after the Submission Period ends will not be evaluated, except for modifications permitted in writing by the Sponsor or Devpost under this section."
> - **Judge access:** the Project must stay available "until the Judging Period ends": **16 Dec 2026, 14:00 PT** (17 Dec 2026, 03:30 IST).

This proves real on-device inference on your hardware. Claude Code's container has no GPU and its Chromium reports `LanguageModel.availability() = unavailable`, so this step **must** run on your machine. Everything below uses fictional synthetic text; do not paste real checkout content anywhere.

**Unverified items** (the Chrome/Firebase docs hosts were blocked from the build container): exact Chrome version for stable Prompt API in extensions and current hardware/storage figures. Check `chrome://on-device-internals` on your machine — it is authoritative.

0. **Terms (before the first run).** Confirm you have read and accepted each of these, then record it:
   - [ ] the Chrome built-in AI / Gemini Nano terms that Chrome and its built-in AI documentation present;
   - [ ] Google's Generative AI Prohibited Use Policy;
   - [ ] the Firebase terms, and the Gemini API terms for the Gemini Developer API that Firebase AI Logic uses (needed for G0c; record them together if you do both).

   Record it in `docs/STATUS.md` (Environment section, "Third-party terms acceptance" line) as the date and the list of terms accepted. No name, email address or account ID.

1. **Hardware check.** Desktop Chrome (Windows 10/11, macOS 13+, Linux, or Chromebook Plus). GPU with >4 GB VRAM, *or* ≥16 GB RAM and ≥4 CPU cores. ~22 GB free on the Chrome profile drive. Unmetered network for the first download.
2. **Chrome.** Update Chrome (`chrome://settings/help`). Open `chrome://on-device-internals` → note the model status/version. If the model is not present, it downloads when the harness presses *Arm*.
3. **Build the test extension** (on your machine, from the repo root): `pnpm install --frozen-lockfile` then `pnpm build`. Output: `apps/extension/dist/test/` (named "Square Deal (TEST BUILD — not for release)").
4. **Load it.** `chrome://extensions` → Developer mode → *Load unpacked* → select `apps/extension/dist/test`.
5. **Open the harness.** Copy the extension ID from `chrome://extensions`, then open `chrome-extension://<ID>/test-pages/nano-harness.html`.
6. **Arm.** Click *Arm*; wait for "Final state: available". (If it says `unavailable` or `api_missing`, stop and send me that text plus `chrome://on-device-internals` status — real Nano is then BLOCKED on this device.)
7. **Run** → wait for three result lines + the guard line ("Guard with LanguageModel hidden: capability_missing"). **Save JSON.**
8. **Offline.** Disconnect the network (Wi-Fi off), reload the harness page, click *Run* again (no re-arm needed if the model is retained), **Save JSON** again.
9. **Return the evidence:** put both JSON files in `evidence/g0b/` (or share them back in this session). Also tell me: Chrome version, OS, GPU/RAM, and the model version line from `chrome://on-device-internals`.
10. **Optional, after G0c (§5b of `docs/owner-runbook-g0c.md`):** on the same Chrome, open the deployed `/hybrid/` page and run one fixture with **Run: prefer on device**. Expect the badge `on_device · built-in browser model; the SDK does not report which model`. That page sends only bundled synthetic fixtures. Record that result under G0c §5b, not here.

What I will record: per-case k/5 valid schema, on-device source, exact quotes, correct values, p50 latency — exactly as measured, including failures. Nothing is claimed beyond that.
