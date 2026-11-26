# Square Deal — Claude Code implementation kit

Prepared 26 November 2026. This kit is a technical plan, not an implemented application. It preserves all 50 features and separates the hackathon vertical slice from extension-complete and production milestones.

1. Copy the kit contents to your Square Deal repository. Merge `CLAUDE.md` with any existing project instructions instead of overwriting your work. `docs/` contains the full implementation plan, feature registry, execution prompts and a blank status ledger. Do not replace an existing README with this file.
2. From the repository root, install the official Firebase Claude Code plugin if needed (instructions in `docs/BUILD_PROMPTS.md`), restart Claude Code and begin with Prompt A (read-only audit). Approve each gate separately. Start Prompt B for G0 only after reviewing the plan.
3. Keep STATUS updated from actual code/tests. Do not mark feature PASS because an agent says it is implemented. Run the four-eyes review after every critical gate. Owner handles hardware setup, Firebase login, billing approvals and deployment/submission.

## Files

- `CLAUDE.md` — persistent instructions Claude Code reads at repository start.
- `docs/IMPLEMENTATION_PLAN.md` — architecture, typed contracts, algorithms, inference design, threat model, storage, UI, evaluation, phased delivery, submission and sources.
- `docs/FEATURES.md` — all 50 feature IDs, dependencies, build method and acceptance criteria.
- `docs/BUILD_PROMPTS.md` — setup commands, phase prompts, continuation and independent review.
- `docs/STATUS.md` — initially all NOT_STARTED, gate and feature tracking.

**Critical first gate:** prove real Nano + cloud Firebase calls and independently block private egress in the missing-local-API failure case. A reported SDK bug prevents relying solely on ONLY_ON_DEVICE. Do not implement broad features until this is resolved, though pure engine work can proceed in parallel with a clearly blocked runtime gate.

**Delivery scope:** all 50 are planned. Four-day hackathon release cannot credibly include full implementation and external validation of all 50 from zero. H is a targeted working slice; E and P finish the product. Do not present planned or partial features as complete. No repository or Firebase configuration has been changed by producing this kit.
