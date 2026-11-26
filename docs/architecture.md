# Square Deal — architecture

This page summarises the architecture as it exists in the repository. The normative design is
[`IMPLEMENTATION_PLAN.md`](IMPLEMENTATION_PLAN.md) as amended by [`REVIEW_AND_PLAN.md`](REVIEW_AND_PLAN.md);
the decisions are recorded in [`ADR/`](ADR/). What is actually proven, and at what scope, is only in
[`STATUS.md`](STATUS.md).

## Two separate products, one shared core

Square Deal is split into two builds that never share an AI runtime:

1. **The private extension** (`apps/extension`). It reads the checkout page the user chooses, on a
   user click. It may use Chrome's on-device Gemini Nano through Firebase AI Logic in `ONLY_ON_DEVICE`
   mode, behind a guard. If the guard refuses, it uses deterministic rules only. It has no cloud
   adapter, and its pages run under a CSP that blocks network requests (`connect-src 'none'`, from
   `apps/extension/csp.mjs`). **Real Nano has not run (G0b NOT RUN)**; every result so far is rules-only.
   The release build is BLOCKED until the owner supplies the public Firebase web config.
2. **The public policy studio** (`apps/web/studio`). It sends only allowlisted, synthetic or public
   policy text to a cloud Gemini model through Firebase AI Logic, protected by App Check. It turns
   validated model output into a data-only *test pack*. **No real cloud call has been made (G0c NOT
   RUN)**; the cloud steps are tested with labelled fake generators only. The studio also has a
   **Compare offers** view (F45) that runs the deterministic engine in the page on fixed fictional
   offers, with no cloud call.

The **fictional test store** (`apps/web/store`) is a third, static page, and the **web preview**
(`apps/web/preview`) puts the store and the extension's own capture, rules, engine and panel UI on one
page, rules-only. Neither has AI, and both have `connect-src 'none'` in their hosting CSP
(`firebase.json`, [ADR-0006](ADR/0006-hosting-headers.md)). Hosting is **not deployed** (NOT RUN).

The bridge between the two halves is the **pack**: a JSON data file (no code) with a SHA-256 digest
over its canonical (JCS) form. A pack can only add tests and scenarios to the private engine. It
cannot make a result stronger by itself, and an imported pack is always treated as an unreviewed
candidate ([`packages/extract/src/pack`](../packages/extract/src/pack)). Current state: the pack
builder, validator and importer are merged with CI tests, but the extension panel and the web preview do
**not** yet load packs, and no reviewed pack exists (F23 is PARTIAL in STATUS).

```mermaid
flowchart LR
  subgraph Device["User's device (private)"]
    Page["Checkout tab<br/>(user-chosen)"]
    CS["content scripts (on click)<br/>capture, selection,<br/>visibility filter, PII redaction;<br/>one demo-store untick (F32)"]
    subgraph Ext["Extension pages: CSP default-src 'none', connect-src 'none'"]
      Panel["Side panel / panel tab"]
      Guard["ai-local guard<br/>(refuses before model creation)"]
      Nano["Gemini Nano via<br/>Firebase AI Logic<br/>ONLY_ON_DEVICE"]
      Rules["extract: rules +<br/>exact-quote validator"]
      Engine["engine: pure<br/>commitment solver"]
      Records["records: receipts,<br/>reconciliation, ICS, drift re-check<br/>(in memory in the panel)"]
    end
    Page -- "user click: inject + capture" --> CS
    CS -- "CaptureResult (validated)" --> Panel
    Panel --> Guard
    Guard -- "only if capability check passes" --> Nano
    Guard -- "refused / unavailable" --> Rules
    Nano -- "proposal (validated)" --> Rules
    Rules --> Engine
    Engine --> Panel
    Panel --> Records
  end

  subgraph Hosted["Firebase Hosting (public; not deployed yet)"]
    Store["Fictional test store<br/>(no AI, connect-src 'none')"]
    Preview["Web preview<br/>(rules-only, connect-src 'none')"]
    Studio["Policy studio<br/>+ Compare offers (engine only)"]
  end
  Cloud["Gemini (cloud) via<br/>Firebase AI Logic + App Check<br/>(real run: NOT RUN)"]
  Studio -- "allowlisted synthetic/public text only" --> Cloud
  Cloud -- "candidate facts / tests" --> Studio
  Studio -- "validated pack (JSON data)" --> PackFile["Pack file"]
  PackFile -. "planned: import as candidate<br/>(not wired into panel yet)" .-> Engine
  Store -. "opened by the user in a tab" .-> Page
```

## Packages

| Package | Role | Enforced boundary |
|---|---|---|
| `packages/domain` | Contracts: money (integer minor units, BigInt), time points with precision and zone, evidence, `Fact<T>`, offer, intent, decision, inference, capture, pack, receipt | Leaf; no IO |
| `packages/engine` | Pure commitment solver: enumerates modeled worlds, finds witnesses and breakpoints, plans exits, computes totals, ranks clarifications, tests "cancel anytime" promises (F03), compares offers (F45) | Imports only `domain`; no network, DOM, storage, clock or randomness (ESLint + dependency-cruiser) |
| `packages/extract` | Deterministic rules extractor, proposal validator (exact quotes; numbers re-parsed from the quote), compiler to an `Offer` + evidence registry, N1 prompt spec, and pack build/validate/import | Pure (`extract-pure` rule) |
| `packages/ai-local` | Guarded on-device adapter (`firebase/app` + `firebase/ai` only) | Never imports `ai-cloud` |
| `packages/ai-cloud` | Studio-only cloud adapter and C1/C2 prompt specs | Never imported by the extension |
| `packages/ui` | Presentational React components and view-models | No AI, network or storage |
| `packages/records` | Event-sourced receipts, reconciliation, AES-GCM envelope store (not enabled in the panel), ICS builder, request draft, subscriptions ledger and portfolio (F38/F46, not mounted in the panel) | No `ai-local`, `ai-cloud`, `ui`, apps or Firebase imports |
| `packages/testkit` | Fakes, canaries, egress sink helpers | Never shipped (`testkit-never-shipped` rule + bundle scan) |
| `apps/extension` | MV3 extension: panel, service worker (side-panel wiring only), on-click content scripts for capture, text selection (Evidence Hunter, F08) and one guarded demo-store action (Disarm, F32) | Permissions exactly `sidePanel`, `scripting`, `activeTab`; no host permissions; `externally_connectable` empty; never imports `ai-cloud` (`extension-no-cloud` rule) |
| `apps/web` | Fictional store, web preview and policy studio | Separate CSPs per path (`firebase.json`); never imports `ai-local` |

Boundaries are enforced by `.dependency-cruiser.cjs`, `eslint.config.js` and the post-build audit
`scripts/verify-release.mjs` ([ADR-0002](ADR/0002-boundaries.md)).

## Why the guard and the CSP are both needed

Firebase JS SDK issue #10635 (fix PR #10643 not in a release at the time of writing): with
`ONLY_ON_DEVICE` and no `LanguageModel` global, `@firebase/ai@3.1.0` sends the prompt to the cloud. The
project reproduced this in Node and inside a real extension page (control build)
([ADR-0003](ADR/0003-firebase-sdk-pin-and-local-guard.md)). Square Deal therefore:

- runs its own capability check **before** creating the model and refuses unless `LanguageModel` exists
  and reports a usable availability;
- rejects any result whose `inferenceSource` is not `on_device`;
- never calls `countTokens` on private text (lint ban);
- blocks network requests from extension pages and the service worker with a strict CSP, and disables
  navigation and WebRTC channels that the CSP does not cover ([ADR-0004](ADR/0004-csp-and-egress-harness.md));
- keeps the content scripts free of network code (static bans, bundle scan, runtime canaries).

None of this has been exercised against a real on-device model yet: in the build container
`LanguageModel.availability()` reports `unavailable`, so the guard refuses and the rules path runs.
The real-Chrome canary run with real Nano is part of G0b (NOT RUN).

## The one page action (Disarm, F32)

The extension is read-only with one exception. On the fictional demo store only (origins fixed at
build time plus the `/store/` path), Disarm can untick one optional add-on checkbox. It requires a
preview, a single-use token, a current-revision check, and a page diff showing that only the order
total changed by exactly the add-on amount. Undo is offered only from a clean verified state. It never
clicks Buy, never submits a form and never navigates. On any other origin the panel shows guidance
text only. Residuals are listed in [`known-limitations.md`](known-limitations.md).

## Decision states

The engine's results use the vocabulary from IMPLEMENTATION_PLAN §1.3: `SUPPORTED_IN_MODEL`,
`VIOLATION_FOUND`, `NO_SUPPORTED_PLAN`, `UNRESOLVED`, `STALE`, `UNAVAILABLE`. A result is about the
modeled worlds only. It is not a merchant guarantee or legal advice. Unknown values are never treated
as zero, and incomplete, conflicting or stale data cannot produce `SUPPORTED_IN_MODEL`.
