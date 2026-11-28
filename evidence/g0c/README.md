# G0c evidence: first pack built from real Firebase AI Logic output (28 Nov 2026)

**Provenance.** The owner ran the hosted policy studio on the Firebase Hosting preview channel of
project `fb-ailogic26vrt-3214` in desktop Chrome, with App Check (reCAPTCHA Enterprise) on. The
input was the allowlisted synthetic public document `fictional-fitness-plus-terms-v1`. The owner
downloaded both files from the studio. The Firebase guide session relayed them, after checking for
`AIza`, `token`, `Bearer`, `apiKey`, `X-Firebase` and `@` (0 hits), and the integrator committed them.
They contain no credentials, request headers or personal data.

| File | What it is |
|---|---|
| `g0c-runlog-fictional-fitness-plus-terms-v1-20261128T145051z.json` | Studio run log (F22). The C1 and C2 envelopes exactly as the SDK adapter returned them, and the validator's decisions. `inferenceSource` `in_cloud`, requested model `gemini-3.5-flash-lite`, firebase 13.4.0. |
| `pk_fictional-fitness-plus-terms-v1-0.1.0.candidate.json` | The pack built from the validated items. `reviewState` is `candidate`: it is not reviewed and so cannot change a result. |

**Checks run by the integrator on the committed files, with the repository code at the commit that added them:**
- The pack parses with `PolicyPackSchema`, and `packDigest()` recomputes exactly
  `sha256:dc79cbdd06285e92a07e7a91059368575296667286725b2a4f7c69da93c00cf6`, the digest the studio stated.
- Replaying the logged C1/C2 envelopes through today's validators (`validateCloudClauseFacts`,
  `validateScenarioCandidates`) gives C1 5 accepted / 0 rejected and C2 2 accepted / 0 rejected, with
  the same candidate ids as in the pack (`sc_cancel_timing_3638e91b320eb363`,
  `sc_access_retention_ce846f482a42853a`).

**Limits.** The SDK reports only the requested model id, not the model version that served the
request. This is one run on one synthetic document. Pack review and sign-off by the owner are still
pending.
