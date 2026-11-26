# ADR-0005 — Billing plan and App Check provider for the public studio

**Status:** PROPOSED — owner decision required (REVIEW_AND_PLAN §8 Q1). Blocks G0c.

Options: (a) Spark + Gemini Developer API free tier + reCAPTCHA, synthetic-only cloud input, risk of quota exhaustion during judging; (b) Blaze + reCAPTCHA Enterprise + budget alert + Remote Config kill switch. Recommendation: (b) if a small budget is approved. Either way: only synthetic/public text reaches the cloud; `useLimitedUseAppCheckTokens:true`; debug tokens only via environment secret in dev builds, scanned out of dist.
