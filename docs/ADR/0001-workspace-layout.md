# ADR-0001 — Lean workspace layout

**Status:** Accepted (G0a, 26 Nov 2026) · Supersedes the 18-package layout proposed in IMPLEMENTATION_PLAN §3.3.

**Decision.** pnpm workspace (pnpm 10.28.0, Node 22.23.5, exact pins, lockfile committed):

| Package | Role | May depend on |
|---|---|---|
| `packages/domain` | contracts: money, time, evidence, Fact, Offer, Intent, Decision, inference types, versions | zod, temporal-polyfill |
| `packages/engine` | pure commitment solver (F24) | domain |
| `packages/ai-local` | guarded on-device adapter (firebase/app + firebase/ai only) | domain, firebase |
| `packages/ai-cloud` | public cloud adapter (studio only; G0c/G3) | domain, firebase |
| `packages/testkit` | fakes, canaries — never shipped | domain |
| `apps/extension` | MV3 private extension | domain, engine, ai-local |
| `apps/web` | hosted fictional store + policy studio (G0c/G3) | domain, engine, ai-cloud |

Later: `packages/ui` (G2), `packages/records` (lifecycle/storage/ICS, G4), `apps/android` (P).

**Mapping from the spec layout:** evidence/policy/capture → domain (+ extension capture in G2); inference-contract → domain/inference.ts; inference-local/-cloud → ai-local/ai-cloud; lifecycle/storage/privacy → records (G4); fixtures/evaluation → testkit + package `test/` dirs.

**Why:** a 4-day H build; every spec boundary is preserved and machine-enforced (ADR-0002).
