# Owner runbook — G0b real Gemini Nano evidence (≈ 30 min + model download)

This proves real on-device inference on your hardware. Claude Code's container has no GPU and its Chromium reports `LanguageModel.availability() = unavailable`, so this step **must** run on your machine. Everything below uses fictional synthetic text; do not paste real checkout content anywhere.

**Unverified items** (the Chrome/Firebase docs hosts were blocked from the build container): exact Chrome version for stable Prompt API in extensions and current hardware/storage figures. Check `chrome://on-device-internals` on your machine — it is authoritative.

1. **Hardware check.** Desktop Chrome (Windows 10/11, macOS 13+, Linux, or Chromebook Plus). GPU with >4 GB VRAM, *or* ≥16 GB RAM and ≥4 CPU cores. ~22 GB free on the Chrome profile drive. Unmetered network for the first download.
2. **Chrome.** Update Chrome (`chrome://settings/help`). Open `chrome://on-device-internals` → note the model status/version. If the model is not present, it downloads when the harness presses *Arm*.
3. **Build the test extension** (on your machine, from the repo root): `pnpm install --frozen-lockfile` then `pnpm build`. Output: `apps/extension/dist/test/` (named "Square Deal (TEST BUILD — not for release)").
4. **Load it.** `chrome://extensions` → Developer mode → *Load unpacked* → select `apps/extension/dist/test`.
5. **Open the harness.** Copy the extension ID from `chrome://extensions`, then open `chrome-extension://<ID>/test-pages/nano-harness.html`.
6. **Arm.** Click *Arm*; wait for "Final state: available". (If it says `unavailable` or `api_missing`, stop and send me that text plus `chrome://on-device-internals` status — real Nano is then BLOCKED on this device.)
7. **Run** → wait for three result lines + the guard line ("Guard with LanguageModel hidden: capability_missing"). **Save JSON.**
8. **Offline.** Disconnect the network (Wi-Fi off), reload the harness page, click *Run* again (no re-arm needed if the model is retained), **Save JSON** again.
9. **Return the evidence:** put both JSON files in `evidence/g0b/` (or share them back in this session). Also tell me: Chrome version, OS, GPU/RAM, and the model version line from `chrome://on-device-internals`.

What I will record: per-case k/5 valid schema, on-device source, exact quotes, correct values, p50 latency — exactly as measured, including failures. Nothing is claimed beyond that.
