# Parallel build lanes (H release, target: integrated Sat 28 Nov ~09:00 IST)

Owner approved (26 Nov): parallel Claude Code sessions, one per lane, each pushing ONLY to its own
branch `claude/lane-<name>`; the integration lead merges into `claude/sharp-mendel-4xqboq` after
independent review. Base for every lane: `claude/sharp-mendel-4xqboq` at the commit that added this file.

## Rules for every lane (in addition to CLAUDE.md)
1. **Path ownership is strict.** Edit only your lane's paths below. Need a change elsewhere (domain contracts, shared configs, another lane's code)? Do not make it — describe it in your lane report.
2. **No dependency changes.** Do not run `pnpm add`, do not edit any `package.json` or `pnpm-lock.yaml`. Everything planned is pre-installed (`react 19.3.1`, `zod 4.6.7`, `temporal-polyfill 1.0.8`, `idb 8.0.4`, `fake-indexeddb 6.2.8`, `@testing-library/react 16.3.3`, `jsdom 31.0.0`, `@axe-core/playwright 4.14.0`, `firebase 13.4.0`, `vite 8.3.8`, `@vitejs/plugin-react 6.3.0`). If you truly need another, stop and report.
3. **Frozen contracts:** `packages/domain/src/*` (money, time, evidence, fact, offer, intent, decision, inference, capture, extraction, pack, receipt). Engine API: `packages/engine/README.md`. Do not edit; propose changes in your report.
4. **Honesty:** no fake AI results, no hidden answer keys in `src`, fake adapters only in tests and labelled. Mark anything not run as NOT RUN. Never weaken a test to pass. Synthetic/fictional data only.
5. **Privacy:** nothing in your lane may add network egress to the extension (see ADR-0003/0004, `docs/privacy-threat-model.md`). ESLint bans are intentional; do not disable them.
6. **Checks before each push:** `pnpm install --frozen-lockfile`, `npx tsc -p tsconfig.json --noEmit`, `npx eslint .`, `npx depcruise packages apps --config .dependency-cruiser.cjs`, `pnpm test:unit`, plus your lane's own tests. All must pass.
7. **Commits:** small, coherent, with the repo's commit trailer convention. Push to your lane branch only (`git push -u origin claude/lane-<name>`). Never push to any other branch, never force-push.
8. **Report:** write `docs/lanes/<name>-report.md` (files, exact commands + real output tails, feature IDs and the acceptance criteria met / not met, limitations, contract-change requests). Do NOT edit `docs/STATUS.md` (integration lead owns it).
9. **Time box:** push working increments at least every ~3 hours; final push by **Fri 27 Nov 22:00 IST** (16:30 UTC).

## Lanes

| Lane | Branch | Owns | Delivers |
|---|---|---|---|
| A — integration (lead session) | `claude/sharp-mendel-4xqboq` | `packages/domain`, `packages/engine`, `apps/extension/src/panel/**`, `apps/extension/{build.mjs,manifest.base.json,csp.mjs,panel.html}` (except where a lane is granted a hook below), `docs/STATUS.md`, `docs/ADR/**`, root configs | G1 review fixes, contract changes, panel wiring, merges, STATUS |
| B — extract | `claude/lane-extract` | `packages/extract/src/**` except `src/pack/**`; `packages/extract/test/**` except `test/pack*` | F21 local half, F25 compile: deterministic rules extractor (CaptureResult → OfferProposal), proposal validator (exact quotes, numbers re-parsed from the quote), compiler (proposal + capture → Offer + Evidence registry), N1 PromptSpec for `@sd/ai-local` |
| C — capture | `claude/lane-capture` | `apps/extension/src/content/**`, `apps/extension/src/capture/**`, `apps/extension/content.build.mjs` (new; IIFE content-script build invoked by lead), `tests/security/content-*.spec.ts`, `tests/e2e/capture-*.spec.ts`, `tests/fixtures/pages/**` | F19, F27 content-script half: user-initiated injection via `chrome.scripting.executeScript`, visibility verdict, PII redaction, revision digest, MutationObserver → `sd.revisionChanged`, strict message validation, content-script egress canaries |
| D — store | `claude/lane-store` | `apps/web/store/**`, `tests/e2e/store-*.spec.ts` | F43 fictional test store (honest / ambiguous / missing / mutated cases, visible demo clock, reset, no real payment), F28 clause-mutation controls on the store page (arbitrary edits stay on the page; extension recaptures) |
| E — ui | `claude/lane-ui` | `packages/ui/**` | React components + view-model from the engine's decision: hero Crash Test card, True Total, FutureLab timeline, exit plan, clarification, evidence quote, two-lane provenance strip, privacy meter, plain-language view, result copy map + banned-assurance-words test, accessibility (jsdom + axe-ready markup) |
| F — studio | `claude/lane-studio` | `apps/web/studio/**`, `packages/ai-cloud/src/prompts/**`, `packages/ai-cloud/test/prompts*`, `packages/extract/src/pack/**`, `packages/extract/test/pack*` | F22/F23 + G3: C1/C2 prompt specs, pack builder from validated cloud output, pack validator + importer (trust from provenance), studio UI (Public terms → Cloud proposed → Validator → Pack), fake-adapter tests; real cloud only when owner config exists |
| G — records | `claude/lane-records` | `packages/records/**`, `apps/extension/test-pages/records-*` | F17/F18/F33/F34/F42 thin: event store + derived status, reconciliation (oracle D) over engine worlds, encrypted IndexedDB (AES-GCM, AAD, hash chain, wrong-key/tamper/restart), ICS generator (RFC 5545 escaping/folding, deterministic UID), deletion/export |
