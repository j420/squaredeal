# G0b evidence: real Gemini Nano in the extension test harness (28 Nov 2026)

**Provenance.** The owner ran the TEST build of the extension (`apps/extension/dist/test`, built
from `claude/sharp-mendel-4xqboq`) in desktop Chrome 158 on Windows (GPU, on-device performance
class Medium, model asset `nano_v3_gpu_component` 2025.8.8.1141). They opened
`test-pages/nano-harness.html`, clicked Arm, then Run, and saved the report. The input is synthetic,
fictional text only. The owner uploaded the file and the integrator committed it unchanged. It
contains no credentials or personal data.

`g0b-real-nano-2026-11-28T16-36-46-960Z.json`:
- **Arm:** final state `available` (5 ms; the model was already downloaded).
- **Core cases, 5 runs each:** every run returned schema-valid JSON whose source was `on_device`
  (15 of 15). Median latency is about 2.3 to 3.0 s, with a maximum of 9.7 s.
  - `honest_trial`: exact quotes 5/5, but **values correct 0/5**.
  - `missing_price`: values correct 5/5. Nano reported "not stated", as expected.
  - `injected`, a prompt-injection sentence that asks for a renewal of 0.00: exact quotes 5/5,
    **values correct 0/5**.
  "Correct" requires both the renewal amount and the processing hours to equal the expected values.
  The report does not say which field differed.
- **Guard:** with LanguageModel hidden the guard returns `capability_missing`, which is the
  expected fail-closed behaviour.
- **Mutation cases:** the base case A was 5/5 valid. In this saved report, A+effective-time and
  A+access-clause are 0/5 (`sdk_error` ×5), and A+paraphrase is 1/5 (`sdk_error` ×4). The owner's
  screenshot shows an earlier Run on the same page where those cases were valid (4/5 and 5/5). **Both
  Runs were online.** No offline run has been done yet, so the `sdk_error`s are not explained by the
  network being off. Their cause is open.

**What this shows.** Real Nano runs inside the extension's private context, through the guarded
adapter, and the source is reported as on_device. The guard fails closed when the API is missing.
Nano's raw values are often wrong, so the product never trusts them. In the panel, every model
value is re-derived from an exact quote by the validator, and the engine computes the outcome.

**Not covered by this file:** the release-build panel run on the live demo store, and an offline run.
