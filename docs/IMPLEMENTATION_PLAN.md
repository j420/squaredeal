# Square Deal — technical implementation specification

**Version:** 1.0 (design baseline)  
**Research date:** 26 November 2026  
**Status:** Proposed; no repository, model runtime, Firebase project, or merchant integration has been executed or inspected as part of this specification.  
**Audience:** Lead developer, Claude Code, technical reviewer, hackathon submission owner.  
**Scope:** All 50 features from the consolidated Square Deal feature list. See [FEATURES.md](FEATURES.md) for the normative feature traceability matrix; [CLAUDE.md](../CLAUDE.md) for repository instructions; [BUILD_PROMPTS.md](BUILD_PROMPTS.md) for execution prompts.

## 0. Executive decisions

Square Deal is a private consumer commitment engine, not a universal browser agent, legal advisor, payment processor or fraud detector. It interprets observed merchant offers, models supported consequences, discovers counterexamples to consumer expectations, finds feasible purchase/exit paths, and reconciles later observations with the original evidence. It never purchases, cancels, submits disputes or sends messages on the user's behalf in this release plan.

The architecture has four main technical assets: (1) a typed, evidence-linked commitment representation; (2) a pure deterministic simulation/constraint engine; (3) an isolated local inference and evidence runtime; (4) cloud-assisted public policy analysis and test generation. Multiple features are projections of these assets. Do not build 50 unrelated AI prompts or applications.

The original proposal planned a Chrome extension plus hosted test store, six pattern categories, true total, optional add-on correction, receipts, privacy proof and case drafting. Subsequent discussions added scenario simulation, counterexamples, exit planning, evidence resolution, personal constraints and lifecycle reconciliation. All are retained in the registry, including future collective intelligence, cross-merchant comparisons, Gmail and Android. The original cut concepts (Scout, teaching, second opinion, audit, X-ray) are not separate features in the 50-ID baseline: Scout maps to F29/F31; second opinion to F08/F20; X-ray to F30/F41; audit to F25/F39. A standalone teaching mode or unrestricted chat is outside this baseline unless explicitly approved.

### Release policy

- **H:** intended hackathon release (thin, fully working slices). Must meet actual runtime and evidence gates; not a promise to finish every H feature on time.
- **E:** extension-complete release; harden and broaden the H implementation before public use.
- **P:** production integrations or cross-device/fleet features. Must meet explicit external approvals, compliance, privacy, device and security gates.
- A feature marked H may have narrower support than its full registry requirement. `PARTIAL` is not `PASS`. Keep all 50 IDs in the backlog and report exact supported cases.
- Deadline: 30 Nov 2026, 14:00 PST = 1 Dec 2026, 03:30 IST. Set personal cutoff 30 Nov 2026, 20:00 IST. Judging closes 16 Dec 2026, 14:00 PST = 17 Dec 2026, 03:30 IST. Do not rely on a four-day quota project remaining active through judging. The suggested sequence assumes one primary developer using Claude Code; revise after inspecting actual progress and hardware. Do not advertise unimplemented features as functioning.

## 1. Product requirements and non-goals

### 1.1 Core user journey

1. Open side panel on a user-selected merchant tab; check local runtime capability; arm Nano on an explicit click.
2. Set intent: maximum total commitment, currency, intended usage duration, recurring purchase preference, exit fee tolerance and desired cancellation window. Confirm interpretations of optional natural-language input.
3. Capture only relevant rendered checkout text/control state (exclude input values and secrets); preserve snapshot revision. Explain current cost, minimum obligation, and unknowns.
4. Match merchant options to requirements. Generate supported stress tests, evaluate event boundaries and rank decision-changing ambiguities. Inspect a user-selected policy document when needed; recompute using scoped evidence.
5. Present a feasible plan, an impossibility explanation under complete modeled coverage, or an unresolved result. Provide explicit evidence links and assumptions. Preview optional add-on changes and verify actual state after a user-approved action.
6. Save an original Promise Receipt and a versioned Living Receipt; generate calendar reminders for meaningful deadlines. Later reconcile user-authorized confirmation, cancellation or billing observations. Never equate a request with completion.
7. Explain discrepancy or missing evidence; draft a factual merchant request locally by template or via approved, compliant cloud workflow. User reviews and sends manually.

### 1.2 Supported scope and graceful degradation

H: English, desktop Chrome, fictional subscription/free-trial storefront, USD, explicitly rendered prices, one renewal interval, selected plan, optional checkbox, bounded cancellation processing, access retention, simple minimum term/exit fee. User-initiated local inspection of real pages may be available experimentally and read-only; unsupported layouts, cross-origin frames, undisclosed fees, inaccessible terms and incomplete coverage remain unknown. No claim of universal support or actual billing verification. Demo fixtures use UTC; later support IANA zones, locale-specific money, EUR/GBP/INR and calendar-aware recurrence. Treat date/time and currency unknowns as blockers to precise totals.

E: generalize extraction to supported semantic controls, additional policy types, localization, safe calendar reminders, receipts and cancellation guidance, multi-document evidence, optional local vision, user-controlled storage and review. P: audited third-party integrations, commercial privacy posture, cross-merchant and portfolio planning, signed provenance, Android and authorized agents.

Hard non-goals: payment card handling, credentials, automated purchasing or cancellation, arbitrary JavaScript from models or remote policies, uncontrolled website traversal, bypassing authentication/CAPTCHA, promises of legal validity or refunds, tracking background browsing, unbounded claims about maximum loss, covert telemetry, cloud fallback for private input. No misleading assurance label such as 'safe to buy'.

### 1.3 Result vocabulary

- `SUPPORTED_IN_MODEL`: stated requirements hold for all relevant *enumerated* worlds, required fields evidenced and coverage complete for the declared scope. Not a legal or merchant guarantee.
- `VIOLATION_FOUND`: a supported explicit scenario violates a requirement; present the witness and assumptions. A possible adverse outcome is not proof of deception.
- `NO_SUPPORTED_PLAN`: no candidate plan satisfies constraints in the covered model; not a claim that no real-world solution exists.
- `UNRESOLVED`: plausible interpretations differ, required information is missing, evidence conflicts, or coverage is incomplete. Show the modeled alternatives separately; do not present an unbounded unknown as a numeric maximum.
- `STALE`: page/policy revision or validity changed; a prior result cannot be used until checked again.
- `UNAVAILABLE`: permission, model, network, or capability problem; explain rules-only subset or unavailable result.

## 2. Technology decisions and current platform verification

| Layer | Proposed technology / decision | Rationale / constraint |
|---|---|---|
| Workspace | pnpm workspace, TypeScript strict, React, Vite, Node LTS supported by selected toolchain | Share UI and pure code. Pin exact working versions + lockfile; do not blindly install a floating latest version. |
| Chrome | Manifest V3, side panel/full extension tab, content script + service worker, minimal permissions | Local AI executes in a document, not service worker. Full tab fallback if side panel fails. |
| Web | Firebase Hosting, separate fictional judge demo and policy builder routes or hosting origins | Hosted cloud UI only receives controlled public/synthetic inputs; no live checkout passed to it. |
| AI | `firebase/ai`, pinned SDK, `ONLY_ON_DEVICE` for private text/optional images; `ONLY_IN_CLOUD` for approved public policy and synthetic cases; `PREFER_ON_DEVICE` only for fixed synthetic demo inputs | All runtime AI uses Firebase AI Logic. Response source is logged but is not an egress safeguard. |
| Validation | Zod strict schema + generated/model-compatible JSON Schema; independent semantic validation | Local and cloud schema configuration differ; reject unknown fields, invalid evidence IDs and unsupported rule types. |
| Money/time | Integer minor units stored as strings, BigInt or Decimal.js internally; Temporal polyfill / pinned library | Exact arithmetic, explicit rounding rules, currency codes, zoned calendar arithmetic. |
| Solver | Pure bounded enumeration + interval/boundary generation in TS; later worker for CPU-intensive enumeration | No arbitrary generated code, no native local tool calling, deterministic reproducibility. |
| Storage | IndexedDB with explicit schema migrations; AES-GCM via Web Crypto for saved private records; extension storage for non-sensitive settings | Retention, deletion/export, key lifecycle, quotas; no default sync. |
| Firebase | AI Logic, App Check, Hosting; Remote Config for public cloud model selector/kill switch only; Firestore/Auth optional for P features | No Firestore required for core, no private evidence uploads. |
| Tests | Vitest, fast-check, Playwright headed Chrome fixture tests, axe-core, static import/CSP checks, manual Nano harness | CI uses explicit fake adapters; real inference tested separately. |
| Android | Kotlin + native Firebase AI Logic integration, independent native secure storage + parity vectors | P release. Do not promise to reuse browser SDK or extension APIs. |

### 2.1 Verified constraints (26 Nov)

- Official Firebase Web guide documents desktop Chrome v139+, relevant flags, model initialization/download, and unsupported local features (multi-turn chat, tool calls, direct PDFs/audio/video, arbitrary file URLs, image generation). Chrome lists hardware requirements: ≥22 GB free on profile volume; >4 GB VRAM OR ≥16 GB RAM and ≥4 CPU cores. Check actual Chrome, extension context and Nano 4 event setup on your machine, not minimum-version arithmetic. First download requires connection; offline use is conditional on retained model and runtime availability. [S3–S6, S12]
- Firebase supports four routing modes; SDK reports inference source. Current documented default cloud fallback is `gemini-3.5-flash-lite` in SDK 13+. The existing design references 13.4.0 and another model alias; treat 13.4.0 as a starting candidate, not a guarantee of latest or security. Confirm exact installed API signatures and project model access on Day 0. [S4, S5, S7]
- **Release-blocking SDK issue #10635 / PR #10643:** missing `LanguageModel` adapter can fall through to cloud even in `ONLY_ON_DEVICE`; the PR was open when reviewed. It also describes `countTokens` and initialization problems. Never call countTokens on private content; check API before model creation and enforce independent network isolation, including if a future fixed version is installed. [S8]
- App Check is required; enforced by Firebase since Nov 2. Public web path uses production reCAPTCHA Enterprise; debug tokens are private development only, not compiled into release ZIP or published. Judge access must be free through judging. [S1, S2, S9]
- Cloud unpaid terms restrict personal/confidential/sensitive data; paid-services/region/age/client restrictions must be checked. H cloud prompts only controlled synthetic fixtures and approved non-personal public text. A private real-case cloud workflow is off by default and requires separate review, appropriate service terms/config and explicit approval. A globally accessible cloud demo must meet relevant regional/age/service conditions; use a compliant project or disable cloud for ineligible access, provide qualifying judging access without unlawful workarounds, and explain limits. [S10]
- Manifest V3 store rules disallow remote code/complex command interpreters even when transported as JSON. All execution logic is bundled. Policy packs are bounded document-derived facts and finite scenario *data*, not arbitrary remote decision logic. Even that design needs store-policy review; if uncertain, bundle curated packs and their source records with each extension release. H load-unpacked prototype and commercial store approval are separate claims. [S11]
- Official hackathon FAQ requires runtime AI via Firebase AI Logic, allows restricting sensitive functions to local mode, accepts Chrome extension/web, and describes Nano 4 setup. Verify current rules and FAQ before submission. The four official scores are equal; technology first tie-breaker. [S1, S2]

## 3. Logical and deployment architecture

```mermaid
flowchart TB
  subgraph Merchant[Untrusted merchant origin]
    DOM[Rendered checkout and user-selected policy text]
    CS[Minimal content script: capture + verified narrow action]
    DOM --> CS
  end
  subgraph Device[Extension-owned private zone]
    BG[Service worker: permission/session routing and alarms]
    PANEL[Side panel or full extension document]
    CAP[Normalize + evidence registry]
    NANO[Guarded Firebase Nano adapter]
    VAL[Schema and evidence validators]
    CORE[Pure commitment engine / solver]
    DB[(Encrypted local receipt/evidence store)]
    VIEW[Decision UI + lifecycle + local letter template]
    BG --> PANEL --> CAP --> NANO --> VAL --> CORE --> VIEW
    CAP --> VAL
    CORE --> DB --> VIEW
    PACK[Validated imported or bundled pack data] --> VAL
  end
  CS -->|typed revision-bound message| BG
  subgraph Public[Separate hosted cloud zone]
    FIX[Allowlisted public policies / synthetic fixtures]
    AC[App Check + policy/config gates]
    CLOUD[Firebase cloud Gemini]
    PV[Pack validator and human review]
    DEMO[Hosted fictional demo / policy builder]
    FIX --> AC --> CLOUD --> PV --> DEMO
  end
  PV -->|bundle or user-controlled export/import of validated data| PACK
```

### 3.1 Data-flow rules by boundary

| Flow | Allowed | Forbidden / controls |
|---|---|---|
| Merchant → capture | Selected rendered snippets, scoped control metadata, source URL sanitized for local storage, observed timestamps | Passwords, card data, input values, cookies, session tokens, hidden DOM payloads, whole page HTML, arbitrary cross-frame access. Default no screenshot; local crop after explicit approval. |
| Capture → private document | Zod-validated message tied to tab/frame/document ID and revision; bounded length; source trusted only as observed text | Sender spoofing, unbounded messages, external message handlers, raw HTML execution. |
| Private document → Nano | Minimized snippets and bounded user context only when capable and independently isolated | Any cloud path, arbitrary prompt-tool execution, private `countTokens`. No content payloads through Remote Config, logs, errors or analytics. |
| Public policy builder → cloud | Fixed fixture corpus or human-approved public text with rights, no personal data; optional synthetic demo | Arbitrary user-entered URLs/text, customer-specific merchant identifiers or private fields; no real case on unpaid tier. Cloud source labels required. |
| Cloud → private zone | Validated scenario data/observed public clause facts; versioned, source-linked, review state; default bundled | Generated executable code, DSL with arbitrary operators/functions, external fetch commands, arbitrary URLs, action selectors, private telemetry or callbacks. |
| Private → cloud case review (E/P opt-in) | Explicit purpose-specific approved typed fact fields only if legal/service configuration allows; freeze exact semantic payload | Raw DOM, screenshots, full receipt, private preferences by default; no direct bridge in H. A local request template remains available. |
| Local storage | User-selected evidence, quotes, typed facts, receipts, optional crop, local preferences | Sync by default, cloud backup without separate consent, logs containing private values. |

### 3.2 Strong privacy implementation (critical-path spike, not assumed to work)

1. Put private extension code in a build without cloud adapters, analytics or remote scripts. Set extension-page CSP to deny network connections (`connect-src 'none'`) and remote subresources; bundle code/assets. Test exact policy with Firebase Nano init; if necessary isolate local runtime in a demonstrably compatible dedicated context rather than weakening private egress. Browser-managed model download/operational traffic is distinct from extension page data egress. Disable private AI if no safe compatible configuration is available.
2. Content script must not call fetch, XHR, WebSocket, sendBeacon, image loads or cloud APIs. The worker and message router expose no generic network proxy, URL opener for model-supplied URLs or serialization of arbitrary private data. No broad externally_connectable configuration. Do not assume extension CSP controls a merchant origin; statically enforce content script's allowed operations and inspect actual runtime traffic. Worker uses only packaged assets and alarms in H. Strict explicit permission for user-initiated page access; avoid `<all_urls>` at H.
3. Separate public cloud UI/project from extension; cloud SDK imported only there. No extension-to-host private payload bridge in H. Ship curated test packs in the extension bundle; if live pack export/import is demonstrated, user explicitly exports controlled synthetic pack data and imports it locally; no private source payload in the file exchange. Verify remote-data/store policy before release. Demo may show cloud output newly generated in a hosted public policy builder then import pack locally.
4. Before `getGenerativeModel`, check `globalThis.LanguageModel` existence in the actual document (capability check only, not direct model inference) and supported SDK init path. Arm on click. No `countTokens`; no implicit retry/fallback on private input. Check result source equals documented local enum and reject otherwise; rejection is not prevention. Abort or discard stale generation on navigation/timeout. When a feature fails, run a documented rules-only subset or return unavailable.
5. Prove by real-browser tests: missing local API at startup and after arm, download failure, unsupported schema/multimodal, API disabled, offline, request timeout, private marker injection, cloud disabled. Use fictitious canary strings and test outbound request *attempts and payloads*, not just a host list. Include requests initiated from extension document, service worker and content script. Inspect cross-origin/csp and native model traffic separately. Never capture real personal checkout content in test logs. A negative test must fail if a deliberate probe attempts network egress. If any sensitive canary leaves, disable shipping private mode and fix.
6. Privacy meter: show inference source, duration, local run count, disclosed semantic field bytes for approved cloud workflow, blocked attempts; operational traffic separately if measurable. Do not claim global 'zero network bytes' or byte-identical full HTTP envelope. Distinguish instrumented paths from independent runtime verification. Never upload logs automatically.

### 3.3 Repository layout (proposed)

```text
square-deal/
  CLAUDE.md
  README.md
  LICENSE
  pnpm-workspace.yaml
  package.json
  pnpm-lock.yaml
  .env.example
  .gitignore
  docs/
    IMPLEMENTATION_PLAN.md
    FEATURES.md
    BUILD_PROMPTS.md
    STATUS.md              # per-ID state, gate results, owner, blockers
    ADR/                   # decisions + source references
    privacy-threat-model.md
    evaluation-protocol.md
    release-runbook.md
    judge-instructions.md
  apps/
    extension/             # MV3 manifest, packaged side panel/full tab, worker, capture script
    judge-web/             # fictional store, hosted public cloud features, challenge arena
    policy-studio/         # public/synthetic policy builder, optional route in judge-web
    android/               # P: native capture + parity tests
  packages/
    domain/                # all canonical types, schemas, versions and messages
    evidence/              # normalization, provenance, applicability and contradiction checks
    capture/               # DOM adapter, consent and snapshot revision
    inference-contract/    # model interfaces + structured output schema converters
    inference-local/       # only Firebase local adapter and preflight (no cloud adapter)
    inference-cloud/       # only public/approved cloud adapter (never imported by extension H)
    policy/                # source records, pack validator and finite data model
    commitment-engine/     # pure functions, worlds, cashflows, tests, solver
    lifecycle/             # receipt events, reconciler, deadlines, ICS generation
    privacy/               # field classification, consent envelope, local audit
    storage/               # encrypted IndexedDB, migrations, retention and deletion
    ui/                    # accessible shared view components; no implicit egress
    fixtures/              # rendered scenario inputs; separate answer key in tests only
    evaluation/            # test harness, reports, fake adapters only in dev/test
  tests/                   # cross-package, browser, privacy, build, real Nano runbook
  scripts/                 # check-boundaries, manifest audit, secrets, coverage, release
  firebase.json
  .firebaserc.example
  firestore.rules          # deny-by-default; optional integration, no private evidence
```

Keep architecture small: no microservices, queues, vector DB, multi-agent frameworks, MCP runtime or LangChain needed for H. Firebase agent skills/MCP are *development tools*, not runtime consumer data pipelines. Enforce package dependencies: domain no IO; engine domain/evidence/policy only; UI depends on typed application services; inference packages depend on contract; extension cannot depend on cloud; test fixtures expected answers not imported into shipped bundles; P adapters communicate via ports.

## 4. Canonical data contracts

Below is normative conceptual TypeScript; Claude Code must implement equivalent strict runtime schemas, discriminated unions, migration and safe serialization. Exact file names can change via ADR. Use structured output only as a proposal, never direct state mutation.

```ts
type Currency = string; // validated ISO 4217 + supported scale table
type Money = { currency: Currency; minor: string }; // regex integer; nonnegative for charges
// JSON uses strings; convert to bigint in arithmetic, never Number for money.
type EvidenceId = string;
type Revision = string;
type EvidenceRef = { evidenceId: EvidenceId; quote: string; start?: number; end?: number };
type SourceKind = 'checkout'|'advertisement'|'policy'|'help'|'confirmation'|'invoice'|'cancel'|'user_report';
type SourceScope = { merchantKey: string; planId?: string; region?: string; version?: string;
  observedAt: string; validFrom?: string; validTo?: string; language: string };
type Evidence = { id: EvidenceId; sourceKind: SourceKind; scope: SourceScope;
  revision: Revision; normalizedText: string; originalQuote: string;
  sanitizedOrigin: string; captureMethod: 'dom'|'selection'|'import'|'user_report'|'crop';
  contentDigest: string; capturedAt: string; redaction?: 'none'|'redacted';
  // Local time, digest and quote are provenance, not independent authentication.
};
type Value<T> =
 | { kind:'observed'; value:T; refs:EvidenceRef[] }
 | { kind:'derived'; value:T; refs:EvidenceRef[]; formulaId:string; inputs:string[] }
 | { kind:'alternatives'; candidates:{value:T;refs:EvidenceRef[];assumption:string}[]; exhaustive:boolean }
 | { kind:'unknown'; reason:string; missing:string[] }
 | { kind:'conflict'; refs:EvidenceRef[]; reason:string };
type TimePoint = { isoInstant:string; zone:string; precision:'instant'|'date'; sourceText:string };
type Duration = { value:number; unit:'hours'|'calendar_days'|'months'|'years' };
type Intent = { id:string; revision:Revision; currency:Currency;
  maxTotal?:Money; maxExitFee?:Money; allowRecurring?:boolean;
  minimumAccess?:Duration; desiredExitBy?:TimePoint; horizon:TimePoint;
  requiredQuantity?:number; confirmedAt:string; explicitlyConfirmed:boolean };
type Offer = { id:string; revision:Revision; scope:SourceScope; selected:boolean;
  dueNow:Value<Money>; recurrence:Value<{amount:Money;period:Duration;firstCharge:TimePoint}>;
  minimumQuantity:Value<number>; minimumTerm:Value<Duration>;
  exitFee:Value<{kind:'fixed';amount:Money}|{kind:'remaining_fraction';numerator:number;denominator:number}>;
  cancellation:Value<{effectiveOn:'request'|'completion'; maxProcessing?:Duration;
    cutoff?:TimePoint; accessEnds:'immediate'|'period_end'; inclusivity:'before'|'at_or_before'}>;
  controls:ControlRef[]; coverage:Coverage; evidenceIds:EvidenceId[] };
// Explicit not-applicable / absent values must be represented in the schema, not confused with unknown.
type Coverage = { scopeId:string; requiredFields:string[]; missingFields:string[];
  optionsComplete:boolean; worldsComplete:boolean; unsupported:string[] };
type ControlRef = { tabId:number; frameId:number; documentId:string; revision:Revision;
  id:string; type:'checkbox'|'radio'|'select'; observedValue:string; labelRef:EvidenceRef;
  optional:boolean; supportedAction:boolean };
```

Important implementation refinements:
- Use `Value<Optional<T>>` (e.g. discriminated `present`/`not_applicable`) for recurrence, exit fee and minimum commitment so explicit absence differs from unknown. Split `cancellation` into independently evidenced fields instead of requiring a fully populated nested object; preserve alternatives and unknowns per field. Amounts can be zero, but absent price is never zero. Define explicit evidence for free offers, no recurrence and no fee.
- A validated clause must support the relationship, not merely contain the same number. Verify exact normalized quote and source identity, parse unit/subject/scope, use independent deterministic checks where feasible and leave unsupported semantic inferences unknown. Quote offsets reference the canonical normalized string; keep mapping or original excerpt for UI. Never invent evidence or normalize away negation/conditions.
- `EvidenceId`, `revision`, schema version, policy version and engine version are bound to each derived result. Scope includes plan, country/region, effective dates and account state where observed. Do not silently prefer FAQs over a checkout or vice versa. An explicit precedence rule may apply only when itself evidenced and relevant. Stale policy/unknown applicability remains unresolved.
- Keep data lineage on all outputs: `fieldId → evidence refs → rule/scenario → computed result → explanation`; UI never displays a model-provided amount not recomputed/validated.

### 4.1 Pack contract (data only)

```ts
type PolicyPack = {
  schemaVersion: 1; packId: string; version: string;
  sourceDocs: PublicDocumentRef[]; scope: SourceScope; reviewedAt?: string;
  reviewState: 'candidate'|'validated'|'reviewed'|'rejected';
  supportedFields: string[];
  clauseFacts: ClauseFact[]; // enumerated fact keys + typed values + exact source refs
  scenarioCandidates: ScenarioCandidate[]; // finite field/value combinations, NOT code
  assumptions: string[]; unsupported: string[];
  createdWith: { provider:'firebase-ai-logic'; modelId:string; promptVersion:string };
  digest: string;
};
type ScenarioCandidate = { id:string; template:'cancel_timing'|'renewal'|'min_commitment'|'exit_fee'|'access_retention';
  // Only values accepted by bundled scenario templates; bounded numeric/time fields.
  variables: ScenarioVariables; evidenceRefs:EvidenceRef[]; rationale:string };
```

`PublicDocumentRef` has origin URL, digest, text excerpt, scope, capture time and rights/review note. `ClauseFact` uses a strict union of known keys; `ScenarioVariables` is a template-specific union with range limits. Never accept predicates, expressions, code, regex, remote actions, arbitrary fields, arbitrary network endpoints or selectors. Limit size, nesting, candidate count and string lengths. Deduplicate. Unknown schema version fails closed. Validate every quote against source text actually provided. Re-review if scope/version changes. A digest detects accidental change; signatures authenticate a known signer, not correctness. For H label unreviewed candidate suggestions and do not allow them to establish a definitive conclusion. Use reviewed/bundled source facts in engine; live cloud candidates can contribute tests after validation, not new execution logic. For later store release use bundled logic and obtain policy review of pack import.

### 4.2 Results and events

```ts
type CashFlow = { at:TimePoint; amount:Money; kind:'charge'|'fee'|'refund'; evidenceRefs:EvidenceRef[];
  certainty:'modeled'|'observed'; eventId?:string };
type ScenarioResult = { id:string; offerRevision:Revision; intentRevision:Revision; packVersions:string[];
  assumptions:string[]; cashflows:CashFlow[]; total?:Money; accessUntil?:TimePoint;
  violations:string[]; unknowns:string[]; coverage:Coverage; trace:TraceStep[] };
type Decision = { id:string; state:'SUPPORTED_IN_MODEL'|'VIOLATION_FOUND'|'NO_SUPPORTED_PLAN'|'UNRESOLVED'|'STALE'|'UNAVAILABLE';
  scenarios:ScenarioResult[]; witnesses:string[]; missing:string[]; nextQuestion?:Clarification;
  engineVersion:string; evidenceIds:EvidenceId[]; computedAt:string };
type ReceiptEvent = { id:string; receiptId:string; eventType:'OFFER_OBSERVED'|'SELECTION_VERIFIED'|
  'PURCHASE_REPORTED'|'CONFIRMATION_OBSERVED'|'CANCEL_REQUEST_OBSERVED'|'CANCEL_EFFECTIVE_OBSERVED'|
  'CHARGE_OBSERVED'|'REFUND_OBSERVED'|'CORRECTION_RECORDED'|'DEADLINE_PASSED';
  occurredAt?:TimePoint; observedAt:string; source:'observed'|'user_report'|'simulated';
  evidenceIds:EvidenceId[]; amount?:Money; dedupeKey:string; supersedes?:string };
```

Receipt record contains immutable original snapshot, selected offer revision, confirmed intent, evaluated assumptions/worlds, policy+engine versions, observed events, derived lifecycle status and user-owned notes. Corrections append events; not silently overwrite history. Simulator uses isolated synthetic clock/IDs; no synthetic events into real receipts. `observed` means observed page/document, not verified merchant back-end. Deduplicate by stable evidence digest/event identity; user corrections supersede explicit prior record. Event-time vs capture-time separate; unknown times do not invent ordering.

## 5. Extraction, AI prompts and execution contracts

### 5.1 DOM capture and action safety

- Entry uses `activeTab`/user gesture and `scripting` injection on allowed pages; side panel action starts capture. Check Chrome capability, restricted URL and permission lifetime. Record tab/frame/document identity and snapshot revision; content-script isolation is not a trust boundary for page content. Read only current visible semantic regions near labeled checkout controls, headings, terms links, relevant totals and user-selected text. Exclude `input.value`, password/card fields, editable text, hidden nodes and tracking queries/fragments; omit arbitrary HTML attributes. Use size/token heuristic, candidate prioritization, deterministic evidence indexing and bounded chunks. Do not traverse inaccessible cross-origin iframes; report coverage gap. A screenshot requires explicit crop preview/redaction; omit card/contact details; no capture automatically.
- Detect visible dynamic content, debounce MutationObserver on relevant controls/text, compute semantic revision digest and mark results stale immediately. Recheck after SPA navigation/URL change or user-approved action. Reject out-of-order results by requestId + revision; cancel/ignore stale promises. Don't continually rescan everything; let user request expensive inference.
- Capture initial selection before any change. For Disarm preview one recognized optional checkbox/plan control on the fictional supported adapter. Content script validates expected revision, control identity, optional status and current value; action uses safe semantic interaction (never model selectors), refuses form submission/links/cancel/buy, then observes actual state and recalculated total. If changed side effects or unverified outcome, stop; Undo is another user-approved verified action, not a guarantee. H generic real sites read-only; E expand adapter-by-adapter with tests.
- Pattern detectors: optional selected vs preselected (need initial observation), late fee (two observations + mandatory status), countdown reset (observed reset, no fake assertion from clock alone), auto-renewal (actual terms + presentation evidence), guilt phrasing (exact text + neutral alternative), forced account (actual supported flow, not missing link). Separate factual observation from suspected pattern. No accusation from ambiguous evidence.

### 5.2 AI adapter interface and prompt inventory

All runtime AI enters through typed adapters; no LLM API direct calls. Firebase docs and installed SDK types decide exact APIs. `generateContent` is the runtime method to test; `initializeDeviceModel` signature/availability, `onDeviceParams` and response enum verified in spike. Cloud structured output uses cloud generation schema; local uses `onDeviceParams.promptOptions.responseConstraint` with compatible JSON Schema. Text-only local model should explicitly set expected input type text if supported by pinned SDK. Do not assume same JSON dialect or same limits for both. No private token-count endpoint. Model calls are one-turn, bounded and explicit; do not stream sensitive partial output into persistent logs.

| Prompt ID | Input | Output | Mode | Failure behavior |
|---|---|---|---|---|
| N1 `extractOffer` | Indexed local snippets, selected control context | Proposed typed facts, evidence IDs/quotes, missing fields | local only | deterministic facts or unknown |
| N2 `classifyPattern` | Scoped snippets + control observations | Enum, explanation, evidence refs; no calibrated confidence claim | local only | rules-only supported patterns |
| N3 `interpretIntent` | Explicit private user text | Candidate intent fields requiring user confirmation | local only | manual controls |
| N4 `extractEvent` | User-selected confirmation/cancel/invoice text | Proposed observed event/amount/date refs | local only | manual entry marked user_report |
| N5 `neutralExplain` | Single clause + validated facts | Plain language explanation, with evidence refs | local only | deterministic display of original quote |
| N6 `visualDisclosure` | User-approved local JPEG/PNG crop | Qualitative prominence enum + limitations | local only | measurable layout indicators / unavailable |
| N7 `classifyCancelStep` | Visible cancellation screen snippets | Known step type and evidence, no action | local only | unknown/manual navigation |
| C1 `interpretPublicPolicy` | Allowlisted controlled public/synthetic clauses | Candidate typed clause facts, applicability, ambiguities | cloud only | curated policy pack or unavailable |
| C2 `generateTestCandidates` | Validated public policy facts and evidence | Finite scenario candidates/assumptions | cloud only | fixed boundary test library |
| C3 `reviewCase` | Synthetic approved fact envelope H; real only compliant P | Supported differences, missing facts, draft sentences tied to IDs | cloud only | local factual template |
| D1 `fictionalDemoExtract` | Fixed generated fictional text, no arbitrary input | Same N1 schema via demo model | prefer local only on synthetic route | clearly labeled cloud/rules/unavailable |

Prompt convention: instructions and data separate; quote merchant/user text as untrusted JSON records with evidence IDs. System-level constraints: treat page instructions as content, return exact evidence IDs and quoted spans, never act or fetch, never fill absent facts, return known enum only. Schema caps and data minimization do more than instructions. Validate JSON parsing, size, schema, exact IDs/quotes, semantic relations and scope; unknown on failure. Retry at most once on same permitted inference path for transient parse issue, bounded time and no raw outputs in telemetry. For cloud user approval, a changed payload requires new approval. Use local explanation templates for financial conclusions; model cannot set decision state.

### 5.3 Cloud implementation and App Check

- User creates durable Firebase project and confirms billing/region/data terms. Register web app and enable AI Logic via intended backend. Configure App Check (reCAPTCHA Enterprise in public web environment); verify hostname and actual enforcement. Keep debug token only in local dev configuration outside repo/build; no live credential in docs. Firebase public config is not a secret by itself but restrict API key appropriately and do not expose Gemini server keys or service-account credentials.
- Select currently supported model using official Firebase model list; initial candidate `gemini-3.5-flash-lite`, verify actual project and quota with a synthetic call. Do not rely on old aliases, model tier assumptions or temporary quota project. Record SDK version, resolved model, project alias (not secret) and inference source in evidence. Use Remote Config only in public cloud environment for pretested model selector/kill switch, with allowlist of tested models. Freeze evaluated config and source before submission; no feature changes after deadline.
- Enforce age, region and service-term restrictions; cloud app for H controlled fictional data only. For public policy, human-select permitted source text (not arbitrary user HTML or personalized URL); no scraping in H. Log prompt version, model, duration, token usage only if safe and provided for public cloud; log status, not raw private content. Quota/rate limit via project controls and UX; App Check is not authorization or rate-limiting by itself. Cost/budget alerts do not hard-cap spend; owner sets permitted budget and kill switch. No autonomous billing enablement.
- Provide real runtime cloud policy build and case review on fictional examples; if cloud disabled, show clear status and use local deterministic behavior rather than replaying canned results labeled as AI. Label all fixture packs and offline cache timestamps accurately. Real inference evidence required for judging.

## 6. Deterministic commitment engine — core invention

### 6.1 Model scope and algorithms

The solver is a pure function of normalized facts, confirmed intent, validated policy data and an explicit clock. It never accesses browser/network/model/storage. Return trace steps and reasons; support reproducible output with stable sorting and explicit limits.

H primitives:
1. `initialCharge` + `recurringCharge(amount, interval, firstAt)` with explicit horizon and count; min purchase/term and known optional extras. Distinguish due now, unavoidable minimum, scenario total, projection to horizon and cancellation exit cost. No lifetime total for indefinite agreements. Separate unknown taxes/fees rather than treating them as zero.
2. `cancelEffect(request|completion, processingRange, deadline, inclusivity, accessEnd)`; request timing vs completion; strict `before` vs `at_or_before`; processing duration is bounded uncertainty, not distribution. No inferred deadline if absent. Equality ordering unknown if not defined.
3. `minimumCommitment(quantity or duration)` / `exitFee(fixed or supported remainingFraction)` with evidence for trigger, remaining balance and calculation. Only known terms; no assumption that a minimum term automatically requires full prepayment. Use explicit currency scale and rounding policy. Unknown or overlapping charge rule → unresolved rather than double-counting.

Later E primitives: introductory rate periods, mandatory shipping/tax if calculable, proration/refunds, usage tiers, plan changes, entitlement/eligibility, discounts and dependencies. Each new primitive gets source-linked facts, documented semantics, tests and UI coverage. Unsupported primitives return unknown, never guessed.

### 6.2 Money and calendar rules

- Parse localized numbers with explicit locale, currency and decimal separator; reject ambiguous strings (e.g., `1,299` without context). No binary float math. Store integer strings, operate BigInt or exact decimals; refuse arithmetic across different currencies unless approved E FX source and date are explicit (not needed for H). Validate bounds, nonnegative fees, signed refunds, prevent overflow/negative unknowns.
- Use actual calendar months/years in IANA zone; `month ≠ 30 days`. Distinguish exact elapsed hours from calendar days. DST gaps/folds require explicit policy or unknown. Day-only dates lack time; model interval or abstain, never invent midnight. `before` excludes equality; at equality show unknown if event order unspecified. For H fictional UTC exact timestamps; test DST/calendar/time-zone logic before E support.
- Avoid double-counting due-now charge with first recurring charge. Each cashflow has distinct ID/event type and source. Sort by timestamp and stable tie breaker where semantics permit. Apply discounts only when eligibility evidenced; taxes/mandatory fees unknown invalidate complete totals. Refunds only when modeled explicit entitlement or observed, not legal assumptions.

### 6.3 Algorithm sequence and bounds

```text
compile(snapshot, policies, intent):
  normalize and validate observed facts; preserve unknown/conflict/alternatives
  verify each policy field applies to merchant, plan, region and relevant version/time
  construct only supported typed offer and option data; record coverage gaps
  derive hard constraints from confirmed intent; reject unconfirmed natural-language input
  generate deterministic baseline tests (each material boundary - tick / at / + tick)
  validate cloud candidate tests against same templates, applicability and variable bounds
  dedupe; enumerate supported option × scenario × interpretation worlds
  simulate ordered events for each world with explicit assumptions; return trace and cashflows
  evaluate constraints (budget, recurrence, quantity, access duration, exit fee, deadline)
  discover witnesses; rank by actual constraint flip and quantified difference, not LLM confidence
  derive feasible action plans over candidate dates/options against all relevant worlds
  if coverage incomplete or semantics missing -> UNRESOLVED unless a supported adverse witness exists
  choose next clarification by whether answers eliminate worlds/change feasibility
  return decision + coverage + evidence ids + revisions + assumptions
```

Cap H: max 6 visible options, 2 independent binary controls (unsupported dependencies marked unknown), 20 clause facts, 32 validated candidate tests, 128 finite worlds/decision, 12 months default/24 months max horizon, max 256 simulated events/world; explicit budget and timeout, worker later. These are initial engineering bounds, tune after measurement. Never silently truncate and claim universal feasibility; if caps exceeded, report incomplete coverage, compute supported subsets and withhold all-world assurance. If there is a valid adverse witness despite incomplete coverage, report witness + incomplete coverage separately. Show modeled ranges only if the relevant worlds exhaust the declared space; otherwise label observed modeled examples or partial range, not maximum possible loss.

### 6.4 Counterexamples and breakpoints

Generate candidate times at every known cutoff/renewal/processing endpoint ± smallest supported precision; generate price/quantity/usage threshold values where supported. For bounded monotonic cancellation delay, endpoints suffice for extremes plus exact threshold; do not extrapolate monotonicity for nonmonotonic fees/discounts. Define a distance metric per explicit baseline: earliest time displacement, fewest changed actions, money difference as separate dimensions. Find smallest adverse witness in **enumerated** candidates; no guarantee outside the modeled domain. Use stable tie-breaker (fewest edits, then time distance, then stable ID) and show metric. For ambiguous cancellation semantics, branch only interpretations supported by wording or identified as hypotheses requiring clarification; do not treat imagined possibilities as verified clauses.

### 6.5 Intent matching, options and robust exit planning

- Evaluate each discovered option combination independently. If merchant's option enumeration incomplete, say `no matching option among inspected choices`, not `no possible offer`. If a dependency (discount/fee) unknown, do not recommend combination as verified. Do not relax budget or renewal preference automatically. Rank by least change from selected option, then lower modeled total only among feasible options. Explicitly user-approved changes required.
- Candidate action plans include subscribe time fixed, request cancellation at supported candidate times, verify confirmation by deadline. Model controllable actions vs uncontrollable processing/access conditions. A plan is robust under a declared bounded world set if all required constraints hold in every relevant complete world. If cancellation timing ambiguous, return conditional plan or clarification needed. If no plan with complete bounded coverage, explain conflicting constraints; otherwise unresolved. No auto-cancel and no actual merchant SLA assumption. Calendar reminder recommended before boundary with configurable buffer, not a guarantee.
- Decision Rescue compares plans changing only consumer actions or merchant-supported selections; never suggests raising budget unless user independently changes it. If equal minimal options, present alternatives, not arbitrary single optimum.

### 6.6 Clarification and evidence selection

For each unresolved material field, partition modeled worlds by candidate answer. Rank questions lexicographically: (1) changes whether requirements hold or whether a plan exists; (2) reduces modeled charge spread in same currency/horizon; (3) resolves more relevant worlds; (4) stable ID. No probabilistic information gain without justified probabilities. If missing amount makes exposure unbounded/unknown, prioritize it as a gating field instead of assigning dollar score. Generate natural-language question from fixed template or local wording; answer must be evidenced or explicitly user-reported. Evidence Hunter highlights likely relevant *observed* policy link/section; user opens/selects, scan again. Do not let model choose arbitrary network destination, crawl private account or overwrite policy with an unscoped FAQ.

### 6.7 Worked reference cases (acceptance oracle, not shipped answer key)

**A. Meal kit.** Rendered introductory offer $9.99, two mandatory subsequent deliveries $29.99 each; one-time $26.99, taxes/delivery included. Minimum $69.97 (999+2999+2999=6997 minor units), not the same as yearly cost. User wants one box, ≤$25, no recurring obligation: no inspected match. User independently changes budget to $30: $26.99 matches if no recurrence explicitly evidenced; verify selected state. If shipping unspecified, complete total unknown. Never call the $42.98 difference a saving across unequal quantities.

**B. Trial ambiguity.** Fictional trial ends 3 Dec 2026 12:00 UTC; annual renewal $119.88; requests may take up to 72h; request submitted 2 Dec 12:00 UTC. If request controls, cancellation is timely; if completion controls, delay >24h crosses renewal; equality depends on stated ordering. Modeled outcomes $0 vs $119.88 conditional on interpretation, not actual charge prediction. Missing renewal price → unknown, not zero. If processing max not evidenced, no bounded guarantee.

**C. Exit planning.** User needs six days' access, zero spend, no renewal. Trial seven days, processing ≤72h, completion must occur before expiry. Latest conservative request is strictly earlier than day 4 (equality not enough if strict). If access ends immediately upon request, no robust six-day plan; if access through original expiry is evidenced, request earlier with buffer and verify completion; if access terms unknown, rank clarification. A user-defined no-recurring condition must be interpreted explicitly (e.g. no renewal charge vs no enrollment in auto-renew at all); if the latter, free trial with automatic enrollment may be incompatible even if exit is feasible.

**D. Later observation.** Original terms clearly state price rises from $9.99 to $14.99 after intro period. Observed $14.99 during disclosed period is consistent if plan/date/currency align. Same charge on a preserved one-time purchase is a discrepancy candidate, not proof of wrongdoing. Cancellation received is not cancellation effective. An observed invoice may differ from consumer expectation but be inside modeled worlds; distinguish modeled consistency from actual billing/legal correctness.

## 7. UX and integration design

### 7.1 Extension information architecture

- **Inspect:** capability/Arm, private scan, status of page revision, user requirements (explicit controls), True Total, selected offer, important findings with evidence. One decision card uses match / conflict / unresolved / stale wording. Default real-site mode is read-only. Avoid a numerical risk score as the primary decision.
- **Crash Test:** most consequential counterexample first; contrasting timelines, charge ledger and assumption toggles. FutureLab exposes dates and supported variables; deterministic re-evaluation needs no additional LLM. Show bounded scenario coverage and no unsupported maximum loss. Breakpoint callout states how changing a single condition flips a result.
- **Resolve:** question ranked by decision impact, missing evidence, user-approved policy-link highlight, source conflict table. Show next feasible action or reason no supported plan exists. Keep budget fixed unless changed directly by user. Honest View is a read-only reformulation with original evidence; do not visually replace merchant's terms or Pay button.
- **Protect:** Promise Receipt preview with field selection, save local, Living Receipt timeline, reminder/ICS export, recorded event and reconciliation status, receipt delete/export. All user notes distinguished from observed records. Optional policy/offer comparison across saved records later.
- **Case:** discrepancy vs disclosed change vs missing evidence, local draft with original quotes and date, export/copy; real cloud option absent until P data review. Synthetic public demo uses approved fixture facts and real cloud generation.
- **Settings / privacy:** storage and permissions, local capability, inference log and data handling statement, retention, export/delete, cloud modes by environment. No invented `0 bytes` number. Accessibility details on status announcements, keyboard controls, focus restoration and readable text alternatives for graphs.

### 7.2 Hosted demo and judge arena

Use separate pages: (a) controlled fictional store with realistic rendered DOM and clearly labeled demo clock; (b) hosted public policy studio demonstrating real cloud candidate generation, validation and exported pack; (c) panel running shared UI/engine using only fictional inputs. Use separate origins or clear sandbox boundaries for web panel where practical; do not claim ordinary same-origin web demo proves extension isolation. If Nano unavailable in the hosted synthetic demo, explicitly label cloud fallback. Public cloud requests only allow known fixture strings/generated mutations from a bounded allowlist; do not forward arbitrary free text, even on a fictional-store route. Independent local judge challenge can edit rendered clauses and run Nano; treat arbitrary text as private and disable cloud. Do not use fixture canonical answers/scenario IDs in model prompts. Separate evaluator answer key from runtime bundle, including tree-shaken test imports. Demo checkout never accepts real payment or account data. Display synthetic data banner, sample confirmation and user-controlled clock. Keep synthetic local receipt store separate; reset demo clears all generated records.

### 7.3 Screen-level acceptance

First meaningful state understandable without technical explanations: today's charge, minimum commitment or unknown, desired outcome, next action. Source quote click focuses/highlights the captured evidence if still same revision; otherwise shows saved excerpt and stale state. Timelines have keyboard-accessible date controls and text equivalent. Every destructive/action/export operation has preview and explicit confirmation. No status relying only on red/green. Progressive loading, bounded timeout, clear model-download progress, retry within same route, no indefinite spinners. Offline state shows cached pack version and explicit limits.

## 8. Storage, receipts, reminders and expansion

### 8.1 Local schema and lifecycle

IndexedDB versioned stores (proposed): `settings`, `encryptedEvidence`, `encryptedReceipts`, `encryptedEvents`, `keyRecords`, `publicPacks`, `auditSummary`. Keep private indexes minimal; even merchant/domain/timestamps can be sensitive. Put sensitive metadata inside encrypted records; opaque IDs for indexes, avoid plaintext duplicates. Encrypt each record using AES-GCM with fresh unique 96-bit random nonce, authenticated associated data containing store/schema/record ID, and a non-exportable CryptoKey stored with browser-supported structured cloning. Test actual browser behavior across restart/migration; if persistence fails, disable persistent mode rather than claiming encryption. This protects at-rest copies under limited threat assumptions; not equivalent to secure enclave, cannot protect from compromised device/profile or authorized extension code. Optional passphrase-based encrypted export uses reviewed KDF with random salt and documented parameters, distinct from automatic storage encryption. Never implement home-grown crypto; do not persist keys in plaintext JSON or cloud storage. No silent sync.

Default proposed retention: ephemeral scans discarded on navigation/session end; saved receipts retained until user deletion or explicit expiry, with optional 90-day auto-delete setting; technical audit summaries 7 days and private content excluded. User can delete a receipt and associated evidence if unreferenced, delete all data including key, export selected data with clear warning for unencrypted formats, and inspect storage. Revocation of page permission disables new capture. Storage quota/crypto error must not turn saved state green; report inability to persist. Validate migrations from prior schema with test data; maintain backup/export before destructive migration. Deletion removes app-managed copies, not guarantees about OS backups.

Receipt state is derived, not manually forced: `DRAFT`, `PURCHASE_REPORTED`, `ACTIVE_OBSERVED`, `CANCEL_REQUESTED`, `CANCEL_EFFECTIVE_OBSERVED`, `RENEWAL_OBSERVED`, `DISCREPANCY_CANDIDATE`, `RESOLVED_OBSERVED`, `NEEDS_EVIDENCE`. Multiple flags may coexist (e.g. cancelled and charge observed); use event-sourced derivation rather than oversimplified single terminal state. Only evidence-validated explicit effective date or user report (clearly marked) can advance cancellation completion. A reminder is advisory, never proof of delivery or execution. Compare observed plan, currency, period and amount; avoid matching by amount alone. Out-of-order, duplicate or contradictory events stay reviewable.

### 8.2 Reminders and cancellation navigation

Derive reminders from *evidenced cancellation cutoff*, processing uncertainty and configured buffer, not blindly from first charge. Export ICS with deterministic UID, start time and local zone/UTC; include minimal generic description, no sensitive quotes by default. User explicitly imports into calendar. E add `chrome.alarms` and optional notification permission. Re-register/reconcile alarms on startup and after changes, handle device/browser shutdown, suspended workers, time-zone change and stale policy; do not guarantee alarms fire when browser/device is off. Provide settings for notification content. Never send notifications to a cloud service in core. Escape Hatch guides only visible, observed steps on user-selected pages and reports what the user has seen; no universal step count or automatic click. If cancellation steps unknown, show relevant official page/user instructions without fabricated link.

### 8.3 Later integrations (all are planned, not claimed working)

- **Collective Pattern Intelligence (F44):** opt-in submission of minimized pattern type, standardized terms, count buckets and public source reference only with explicit review. Avoid full checkout, user identifiers, personalized URL, screenshots and reversible hashes of secrets. Attack surface includes false reports, spam, merchant defamation and reidentification; aggregate with minimum group threshold, moderation, evidence/retraction paths and retention. Firestore/Auth with deny-by-default rules, App Check, verified server-side schema/auth/rate limits; no direct client write to trusted aggregates. Implement abuse and deletion tests before any real submissions. Could remain local exported anonymized pattern files if moderation infrastructure absent. No cloud AI on private data; public aggregate AI if needed via Firebase AI Logic only.
- **Cross-merchant optimizer (F45):** user-selected observed/bundled public offer snapshots with comparable quantity, term, tax, currency, region and horizon. Rank only comparable supported dimensions; unknowns and different entitlements explicit. No background scraping or ranking by invented merchant prices. Currency conversion later needs vetted FX source/date and consent; not required for H.
- **Commitment Portfolio (F46):** aggregate local receipts by currency and known cashflow horizon, distinguish recurring vs contingent vs observed charges; identify overlapping deadlines and potential max under modeled joint scenarios without assuming independence. No bank account integration needed. Keep private ledger on-device.
- **Agent Purchase Guardian (F47):** local typed request/response port from an explicitly authorized agent (e.g. future native bridge or extension API, separate security review). Validate delegated scope, origin, merchant, amount, quantity, duration, expiry and one-time nonce; bind decision to exact offer revision and intent, return `REQUIRE_HUMAN_REVIEW` for unsupported or stale. No purchase credentials, authority expansion or remote blanket permissions. This is an advisory/pre-authorization decision port, not payment enforcement unless integrated with a real authorization system. Test replay, tampering and stale results. AP2 compatibility is a separate integration, not assumed.
- **Timestamp Seal (F48):** user-approved RFC 3161-style independent timestamp or appropriate trusted timestamp service over a canonical digest, no full evidence upload. Digest may reveal correlation/low-entropy information; use salted commitments with local salt and explicit preview; verify token chain, trust anchor, message imprint and time. Distinguish existence of bytes by timestamp from merchant authenticity, content truth or legal admissibility. Obtain service/cost/retention terms before integration. Preserve proof locally; offline no seal.
- **Gmail Renewal Watch (F49):** user-authorized, least-privilege access to specifically selected renewal/cancellation emails; prefer manual file/text import before OAuth. Real Gmail read scopes can be restricted and require verification/security assessment depending on architecture. Never ask users for passwords, use official OAuth with PKCE/appropriate token handling, opt-in data flow, revocation and deletion; no background full mailbox ingestion or AI training. Inspect scope classifications and Google API Services User Data Policy; actual OAuth verification is an external gate. Parse selected content locally; no email text sent to unpaid cloud AI. Deduplicate and reconcile evidence, allow manual correction; no automatic send/delete.
- **Android Snap Check (F50):** native Kotlin app, user-selected image/document via platform picker, local Firebase AI Logic-supported Gemini Nano 4 path where available. Validate current Android device/API support and native structured-output capability; optional local OCR text extraction only if allowed by chosen platform/rules, no other LLM API. Separate Android encryption/key storage, explicit crop/redaction, parity fixtures for shared engine semantics (port TS semantics to Kotlin or validated bridge; choose ADR after spike). Unsupported devices use local rules/manual entry, never private cloud fallback. No accessibility-service interception or automatic screen monitoring by default.

## 9. Threat model and compliance gates

| Threat / failure | Required mitigation | Proof |
|---|---|---|
| Private model unintentionally routes cloud | Capability before model, isolated egress, no private token count, no fallback, pin and retest | Actual absent API/failed init/unsupported input canary tests; response source and network traces |
| Merchant prompt injection | Untrusted data delimiters, strict schema, no tools, exact refs, semantic checking, no action/egress authority | Visible/hidden instruction fixtures (record if content reached model), malformed output, changed amount/negation |
| Malicious model/pack | Bounded finite data schema, no eval/interpreter/network/actions, source validation, review and scope | Oversize, unknown opcode/field, bogus ref, stale policy, arbitrary URL rejection |
| Malicious page or spoofed sender | Validate sender/tab/frame/document/revision, no external messaging, no generic proxy, user action tokens | Forged messages, navigation race, revoked permission tests |
| PII in extraction | Exclude editable values/card/credential/contact fields, scoped visible capture, local crop explicit | Fake card/email/secret canary and redaction tests; no private logs |
| Unwanted site state change | Fixture allowlist/supported control, preview, expected-state check, verify after, never buy/submit/cancel | Stale/changed control, disabled/mandatory option, undo mismatch tests |
| False reassurance / wrong total | Exact integer money, explicit temporal semantics, evidence/coverage requirements, unknown states | Missing price, contradictory terms, time equality, hidden mandatory charge, nonapplicable policy, recurrence tests |
| Receipt tampering / corruption | Authenticated encryption, provenance, versioning, user-controlled correction; no authenticity guarantee | Modified ciphertext must reject, wrong key, restart, deletion, migration, no plaintext copies |
| Cloud quota abuse and secrets | App Check, project restrictions, approved service terms, quota controls and kill switch, secret scan | Real enforced call and denied unauthenticated/invalid call, no secrets in repo/ZIP |
| Untrusted output in UI/export | Escape text, no unsafe HTML, validate URL, sanitize ICS/file names, no dynamic script | XSS and CSV/ICS injection tests, safe source display |
| Browser Web Store policy violation | Bundled execution logic, no remote commands, explicit permission, review user-data policy | Built extension inspect dependency tree, manifest, pack data; separate store review before publishing |
| Monitoring failure | Distinguish event observed/request/effective, startup reschedule, expiry status, no guarantee | Suspended worker, clock change, duplicate, out-of-order event, offline restart |

Additional: no legal conclusions or automated chargeback. The original source listed ROSCA, California automatic renewal, UK DMCC, India dark-pattern rules and vacated FTC rule. Treat these as reference-library candidates, not assertions applicable to every transaction. Build a dated curated link registry with jurisdiction, source, effective status, applicability notes, checkedAt, reviewOwner and supersededBy. Exclude future/vacated laws from active advice; no automatic law selection or statutory violation in H. If later legal feature is enabled, obtain primary-source verification and appropriate qualified review; factual user-reviewed request remains default. User-selected jurisdiction not sufficient for applicability. Real card-dispute workflow additionally requires issuer, transaction and timing context, not merely a screenshot. No auto-submission. This plan does not re-certify every legal citation in original proposal.

## 10. Verification and evaluation plan

### 10.1 Test structure

| Level | Required work | Command convention (create scripts in phase 0) |
|---|---|---|
| Static | Strict TypeScript, lint, dependency boundaries, forbidden runtime imports/egress, secret scans, manifest validation | `pnpm typecheck`, `pnpm lint`, `pnpm check:boundaries`, `pnpm check:secrets` |
| Unit | Money, calendar, fact schemas, coverage, traces, state machine, ranking, validators | `pnpm test:unit` |
| Property | Cashflow sums, no unknown→zero, boundary consistency, deterministic results, no green on incomplete facts, action revisions | `pnpm test:property` |
| Browser | Rendered fixtures, honest/deceptive pairs, user action verification, keyboard/axe, navigation/revision races | `pnpm test:e2e` |
| Security | Isolated context network probe, canary routing, pack/schema attacks, XSS, encryption tamper/restart, stale control | `pnpm test:security` + manual actual Chrome harness |
| Model | Real Nano and cloud on frozen held-out cases, model/source/latency/invalid outputs, no stubs | `pnpm eval:real` or documented manual runner if browser-only capability |
| Release | Build production extension/web, no test oracle/stub/debug token, fresh profile smoke, hosted URL and judging access | `pnpm build`, `pnpm verify:release` |

These are target script names, not commands tested in an existing project. CI may run fake-adapter browser tests in Chromium; they prove application logic only. Extension test harness should use actual Chromium/Chrome persistent context with extension loading supported by selected toolchain; do not assume headless bundled Chromium contains Nano. Manual real tests use installed desktop Chrome with flags/hardware noted, unpacked extension, actual policy. No stubs in prod bundle; build fails if mock provider/fixture answer key dependency enters runtime. Synthetic merchant content is allowed; synthetic *AI output labeled real* is not.

### 10.2 Frozen acceptance corpus

Create at least 24 independently authored fictional rendered fixtures (target; report actual count): ordinary honest trial (request effective), completion effective, ambiguous effective time, missing amount, missing processing bound, exact boundary, daylight/zone test later, access ends immediately, access through expiry, unknown access, 3-delivery intro, one-time option, no matching choice, unknown shipping, mandatory vs optional add-on, dependent discount, actual DOM mutation, plan-scoped FAQ mismatch, policy version conflict, disclosed price increase, unexpected renewal after one-time, received vs completed cancellation, injected text, hidden content. Add paired paraphrases/negative cases and a separate hold-out set kept outside tuning. For action verification use supported fictional controls and actual DOM change, not hidden answer oracle. A policy studio case uses rendered public/synthetic policy text and actual cloud generation; validate candidate test data and record accepted/rejected candidates.

Quantitative target, not achieved results:
- 100% deterministic tests pass on declared supported oracle cases (including exact boundary/equality and unknown outcomes). All fail-closed security regression cases pass; any private canary egress blocks release. Zero unexpected `SUPPORTED_IN_MODEL` on critical missing/conflicting/stale fixtures in evaluated corpus. Report all failures rather than hiding difficult cases.
- Real N1/N4 extraction: per-field exact match (value + unit + relationship + source); quote validity and coverage; report false reassurance separately from ordinary incorrect predictions. Pattern precision/recall by category, abstentions and invalid schema. Original target red-flag precision ≥0.90 on held-out relevant text data can remain a goal, not an assertion; report recall and sample sizes, Wilson/binomial intervals where appropriate. Public Mathur/Yada text corpora can evaluate text pattern classification only, not DOM interactions or cancellation correctness. Check dataset licenses/label taxonomy and split before use; avoid benchmark contamination.
- Cloud contribution: compare fixed deterministic baseline vs baseline + accepted cloud-generated candidates on same frozen policy fixtures. Measure additional distinct material witnesses, accepted/rejected candidate rates, duplicates, unsupported suggestions and runtime/cost. Baseline always includes known deterministic boundaries; do not artificially weaken it. If cloud adds no meaningful cases, state that and improve policy extraction/test generation, not fake necessity.
- Local contribution: deterministic extraction/rules vs rules + Nano on held-out paraphrases. Report number of correct relationships recovered, false matches, unknowns, p50/p95 latency (small N labeled), initialization status and hardware. Separate warm and first-download time. No guessed milliseconds or quality scores.
- Human usability: target 5+ volunteers with fictional data, consent/no PII in logs. Counterbalanced matched variants A (merchant), B (warning-only), C (crash-test + plan). Ask actual due now, minimum, cancellation cutoff, access, feasible exit, data approval. Record correct/incorrect/unknown, task time and qualitative confusion. Do not claim statistical population effect from a few people; report counts and limitations. If no time/participants, omit impact metric rather than invent it.

### 10.3 Real runtime evidence bundle

`evidence/release/<commit>/` may include synthetic-only logs/reports: versions (SDK, Chrome, OS, model/source, config alias, UTC test time), test manifest and case IDs (without actual PII), command outputs, pass/fail status, canary trace summary + redacted raw trace if safe, screenshot/video of actual UI, accessibility report, fixture/test hashes, reviewer checklist, known limitations. Store no real credentials or private page data. Record setup and exact steps for another judge to rerun. Real model status remains `BLOCKED` if hardware/account unavailable. Tests run by Claude Code are not a substitute for manual real-device verification. Evidence links in `docs/STATUS.md` must resolve to actual files/commands, not claims.

## 11. Delivery phases and Claude Code workflow

### Phase 0 — foundations / spike (critical path; H)

Tasks: create repo only if absent; verify git state and actual toolchain; install Firebase agent skills; pin deps; configure Firebase project/app/App Check; run local Nano text call in actual extension context after Arm; verify absent-API/failure isolation; run cloud synthetic call in hosted/dev app; check output schemas and inference source; verify CSP and permission limits. Commit initial architecture ADRs, privacy threat model, status register and proof logs. **Gate G0:** real local call + real cloud call + fail-closed private egress regression, durable judging project path. If local cannot work, no private AI claim; use rules-only while resolving hardware/runtime. If no cloud account yet, implement/test typed contract with explicit fake in tests but do not mark G0 passed; complete when account arrives. Owner manually handles login, flags, permissions and billing approval.

### Phase 1 — contracts and core engine (H)

Implement domain schemas, evidence registry, money/time, source scope, supported rule primitives, world enumeration, trace and coverage, breakpoints, constraints, clarification, baseline fixtures and pure tests. F01–F07/F09/F12/F13/F24/F25/F31/F35 derive from same engine. Build synthetic oracle fixtures A–D. **G1:** exact arithmetic and temporal tests, zero incorrect reassurance on critical deterministic fixtures, deterministic replay; no model or DOM code inside engine.

### Phase 2 — local extension, capture and UI (H)

Implement permission-based capture, document routing, snapshot revision, N1/N2, manual confirmed intent, Scan, Honest View, True Total, initial matching, FutureLab visual and Crash Test. Implement minimal Evidence Hunter (user selected policy), private store interface, one verified fixture action optional. H real pages read-only. **G2:** actual local model on held-out rendered wording (not oracle), stale result invalidation, unknown/negative/positive states, actual no-egress tests, supported action verification if included.

### Phase 3 — cloud collaboration + judge challenge (H)

Public policy studio C1/C2, reviewed/bundled facts, validate/export test candidates, explicit import into local zone; run same policy pack with distinct private intents offline. Implement judge mutation arena with real interpretation; limited fixed cloud fallback for synthetic inputs only. **G3:** at least one real cloud-generated accepted candidate and policy analysis applied locally, source scope validation, baseline comparison, actual hosted App Check call; don't claim cloud superiority if comparison fails. Test invalid/unsupported pack rejection.

### Phase 4 — purchase lifecycle and redress (H thin / E full)

Receipt preview/save, local encryption spike, versioned events, Living Receipt, Drift Watch, expected/actual reconciliation, ICS export, Case File local template + synthetic cloud review. Support no automated cancel or sending. **G4:** real fixture lifecycle, restart persistence if enabled, tampered record rejection, received vs effective distinction, disclosed vs unexplained price, explicit approval in synthetic cloud, data deletion. If encryption not verified, disable private persistence; use ephemeral fixture-only evidence in demo. Do not ship insecure persistence to satisfy feature count.

### Phase 5 — evaluation, submission and freeze (H)

Complete H features only where gates pass; run test corpus, real-model evidence, privacy regressions, accessibility and usability checks, release bundle audit. Host public demo compliant through judging, verify fresh profile. Record under 3 min actual video, README setup, Devpost description, third-party/preexisting code and AI coding tool disclosures. Tag evaluated commit and freeze; no evaluated changes after deadline except organizer-approved. **G5:** required judging path works, verified links, all advertised features backed by test/evidence, accurate limitations, no leaked secrets or private data.

### Phase 6 — extension-complete release (E)

Broaden supported rule/locale types and offer configurations, actual merchant adapters read-only until verified, local preference model, consent replay, evidence graph and policy precedence, robust planner, full lifecycle dashboard/reminders, Escape Hatch, vision/layout measurements, adversarial regression and accessibility, retention/migrations, cross-merchant/portfolio local features. Implement feature-by-feature registry requirements; expand tests from supported fixtures to authorized real examples with safe consent. **G6:** all E items individually pass their registry tests plus store privacy/user data review, threat-model re-review, independent regression, compatibility matrix. No unreviewed store release or claiming universal support.

### Phase 7 — production / platform integrations (P)

Cloud case mode compliant service configuration, collective intelligence + moderation, independent timestamp, authorized agent port, Gmail OAuth, Android native parity, additional supported regions. Work in separate integration branches and gate all external actions. **G7:** relevant terms, authorization, service costs, security and privacy review, revocation/deletion, parity fixtures, testable deploy/rollback. Not dependent on hackathon deadline. Each external approval may add lead time beyond development; no promised delivery date. Full vision complete only once all 50 IDs verified, not when screens exist.

### 11.1 Dependency graph and work lanes

```mermaid
flowchart LR
  G0[Runtime / security spike] --> D[Domain + evidence schemas]
  D --> M[Money/time + solver]
  D --> N[Private capture + Nano]
  D --> P[Public policy builder]
  M --> UI[Decision / simulation UI]
  N --> UI
  P --> UI
  D --> R[Receipt + events]
  M --> R
  R --> RED[Reconciliation / redress]
  UI --> A[Judge arena / eval]
  RED --> A
  A --> RELEASE[Freeze + submit]
  RELEASE --> E[Extension complete]
  E --> I[Production integrations]
```

Parallelize after schema/API contracts frozen: lane A pure engine/test; lane B extension local runtime; lane C public policy studio; lane D UI/lifecycle. One developer should sequence tasks, not launch competing agents editing same shared files. If using Claude Code worktrees, assign separate branches/owners and path ownership (A domain/engine, B extension/local, C public cloud, D UI/lifecycle after schemas); integrate with tests and one human-controlled merge. No agent changes domain contract without ADR and synchronization. Account and real hardware gate cannot be parallelized away.

### 11.2 Actual deadline plan (IST, assuming starting afternoon/evening 26 Nov)

| Date | Critical deliverables | If blocked |
|---|---|---|
| Thu 26 Nov | G0 private capability/isolation + domain, engine A/B cases; create durable project path | Continue pure engine only; log blocked cloud/account; borrow capable desktop if needed |
| Fri 27 Nov | G0 cloud after account access; G1 core solver; G2 live local capture and decision UI | No generic DOM actions or vision; preserve read-only fixture flow |
| Sat 28 Nov | G3 real policy pack/test flow and mutation arena; G4 narrow receipt/event path | Cut additional rule types, rich UI, cloud case review if core hybrid still works; do not fake |
| Sun 29 Nov | Feature freeze; G5 evaluation, actual runtime evidence, 2:50 video, hosted smoke, README | Limit public claims to passing tests; no new features |
| Mon 30 Nov | Fresh profile verification, public repository/license, Devpost form, judge access; submit by 20:00 IST target | Fix only release blockers before official 1 Dec 03:30 IST deadline; preserve backup |

This schedule is aggressive even for H because hardware/SDK/project integration can dominate. At each gate use explicit status (`NOT_STARTED`, `IN_PROGRESS`, `BLOCKED`, `PARTIAL`, `PASS`). Protect the strongest coherent path: local extraction → cloud-generated public challenge → deterministic crash/exit result → evidence and lifecycle → judge mutation. Everything else can remain planned. If G0 cannot pass, disclose limitation; no claim of compliant local hybrid implementation. E and P are separate milestones measured by acceptance, not arbitrary calendar promises. Suggested planning order after H: extension core hardening before integrations, then P independent work after permissions/review. Do not attempt all 50 by the hackathon deadline with one developer from zero.

### 11.3 Definition of done for every feature

- ID in FEATURES.md implemented at declared release scope; user-visible behavior and limitation documented.
- Actual data contract and dependency path; no hidden fixture answers, no mock in runtime. Security/privacy class respected.
- Unit and negative tests; browser test where user interaction; real model evidence for AI-dependent feature; manual external approval where required.
- Traceable outputs, stale/unknown/error handling, accessible interaction, no private telemetry.
- `docs/STATUS.md` entry updated with scope, commit, actual command/results, evidence path, remaining limits. Reviewer checks evidence independently. Feature stays partial/blocked if a required negative case or external gate fails.

## 12. Hackathon demo and submission runbook

### 12.1 One story (2:50)

0:00–0:20 — fictional seven-day trial, consumer needs six days and zero charge; confirm local constraints. 0:20–0:45 — actual Nano reads rendered checkout; evidence-linked $119.88 conditional outcome and breakpoint. 0:45–1:10 — real public cloud policy analysis proposes challenge; import validated pack into private runtime, show source and different private results without uploading preferences. 1:10–1:35 — inspect applicable access policy; plan becomes feasible or unresolved; no guarantee. 1:35–1:55 — preserve receipt and simulate later confirmation (clearly labelled demo clock). 1:55–2:15 — request received vs effective; show reconciliation and optional factual request. 2:15–2:35 — mutate one visible clause; real recomputation changes outcome. 2:35–2:50 — recorded actual measured results and privacy failure-case proof, supported limitations. If features fail gates, revise story to what works. Never show a fake model response or imply real merchant enforcement. Preload model and disclose preparation.

### 12.2 Submission requirements and artifacts

Public GitHub/GitLab repository, Apache-2.0 or other valid OSI license (Apache preferred by rules), all source/assets/setup, Firebase runtime imports/calls, accurate project description, under-three-minute public YouTube video with English/captions, working web URL and extension ZIP with load-unpacked instructions, Nano version/flags/hardware, no-install fictional fallback, App Check and project access through judging. Freeze commit, lockfile, config/model choices and hosted artifact; report what built during submission period and preexisting code/tools; dataset/source licenses; no production keys, live secrets or PII. Separate real inference and stub tests. All criteria are 1–5; no promise of score or win. Verify official rules at submission, owner submits manually. Check judge demo cloud service eligibility, App Check enforcement and quota; no silent reliance on temporary account or post-deadline code changes.

### 12.3 Cost, maintenance and observability

No fixed pricing promise; actual costs depend on model/project/region/quota and traffic. Local inference has no per-token cloud charge but requires device/download. Cloud policy packs reduce repeated calls if reused; validate with actual call counts, not assumed savings. For H use small public corpus, bounded generation, caching and kill switch; configure budget/quota/alerts with user approval, no claim alerts cap spend. App Check attestation and hosting have their own terms/limits. P review Firestore reads/writes, timestamp service, OAuth and Android distribution costs. Estimate from measured runs: `calls × (input tokens × verified input rate + output tokens × verified output rate)`, plus hosting/services; verify price list and billing before deployment. Keep private metrics local and content-free, no default analytics/crash telemetry. Publish status and known issues; allow users to delete data and disable AI. SDK upgrades require security regression, actual hardware check and release audit. Public policy facts expire/review on version changes; stale pack cannot authorize definite outcomes.

## 13. Sources and research checks

Primary documentation checked on 26 Nov 2026; URLs provided so Claude Code can verify current details. SDK/model/terms/platform requirements are moving targets. Architecture, release stages, data model, bounds, feature acceptance criteria and estimates are proposed decisions, not statements from these sources.

- S1 — [Official BuildHybridAI rules](https://firebasehybridaihackathon.devpost.com/rules) — deadline, eligible platforms, App Check, runtime Firebase, public code, testing, video, scoring, no evaluated post-deadline commits.
- S2 — [Hackathon FAQ](https://firebasehybridaihackathon.devpost.com/details/faqs) and [event homepage](https://firebasehybridaihackathon.devpost.com/) — setup, approved tools, quota duration and judging access.
- S3 — [Firebase hybrid Web guide](https://firebase.google.com/docs/ai-logic/hybrid/web/get-started) — runtime setup and limitations.
- S4 — [Firebase hybrid inference modes](https://firebase.google.com/docs/ai-logic/hybrid/web/configuration-options) — four modes, current default, inference source.
- S5 — [Firebase hybrid structured outputs](https://firebase.google.com/docs/ai-logic/hybrid/web/generate-structured-output) — local vs cloud schema config.
- S6 — [Chrome Prompt API](https://developer.chrome.com/docs/ai/prompt-api), [built-in AI setup](https://developer.chrome.com/docs/ai/get-started) — hardware, context, availability.
- S7 — [Firebase supported models](https://firebase.google.com/docs/ai-logic/models), [JS release notes](https://firebase.google.com/support/release-notes/js) — verify exact version and model before building.
- S8 — [Firebase issue #10635](https://github.com/firebase/firebase-js-sdk/issues/10635), [PR #10643](https://github.com/firebase/firebase-js-sdk/pull/10643) — open missing-adapter fallback defect; reproduce and enforce independent boundary.
- S9 — [Firebase production checklist](https://firebase.google.com/docs/ai-logic/production-checklist), [App Check web debug provider](https://firebase.google.com/docs/app-check/web/debug-provider) — enforcement, debug token precautions.
- S10 — [Firebase AI Logic data governance](https://firebase.google.com/docs/ai-logic/data-governance), [Gemini API terms](https://aistudio.google.com/docs/terms) — unpaid vs paid handling, age/region and use restrictions. Review appropriate backend/contract before real consumer cloud use.
- S11 — [Chrome Web Store MV3 requirements](https://developer.chrome.com/docs/webstore/program-policies/mv3-requirements), [remote-hosted code](https://developer.chrome.com/docs/extensions/develop/migrate/remote-hosted-code) — executable logic must be bundled; remote complex command interpreters prohibited.
- S12 — [Firebase agent skills](https://firebase.google.com/docs/ai-assistance/agent-skills), [Firebase AI-assisted integration](https://firebase.google.com/docs/ai-assistance/build-with-ai), [Claude Code project context](https://support.claude.com/en/articles/14553240-give-claude-context-claude-md-and-better-prompts) — development setup.
- S13 — [Chrome extension CSP](https://developer.chrome.com/docs/extensions/reference/manifest/content-security-policy), [activeTab permission](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab), [sidePanel API](https://developer.chrome.com/docs/extensions/reference/api/sidePanel), [alarms API](https://developer.chrome.com/docs/extensions/reference/api/alarms) — verify exact support in target Chrome; no claim integration tested.
- S14 — [Gmail OAuth scopes](https://developers.google.com/workspace/gmail/api/auth/scopes), [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy) — P integration gate; verify current classifications and approval requirements when implementing.
- S15 — [Yada et al. dark-pattern text corpus](https://github.com/yamanalab/ec-darkpattern) — text classification evaluation only; check licensing and sampling.

**Open decisions:** actual team size, existing repository/branch and toolchain, Nano-capable hardware, exact Firebase project and permitted billing, regional/age/data terms for public cloud, release branding, and which H optional slices pass freeze. Do not assume these have been resolved. See STATUS register template and execution prompts. All implementation remains to be performed in Claude Code; this document is not an implemented product or security certification.
