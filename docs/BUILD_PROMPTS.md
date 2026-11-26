# Claude Code execution playbook

Use this with `CLAUDE.md`, `IMPLEMENTATION_PLAN.md`, `FEATURES.md` and `STATUS.md`. Do not paste all phases as a single implementation request. Each prompt is a separate, reviewable gate. The prompts refer to proposed package/script names; inspect actual repository and adapt via ADR. The owner approves permissions, billing, publishing, merges and deployment. No prompt grants blanket authority to take external actions.

## 1. Initial setup (owner)

1. Put `CLAUDE.md` at the repository root and the four Markdown specifications in `docs/`. If a repository already exists, back up/commit your current changes and merge existing project instructions rather than overwriting them. Use your actual project path. If starting a new repository, create an empty project folder, copy the package and initialize Git yourself if desired. Do not overwrite a real README with this starter's guide.
2. In terminal at repo root, inspect `git status`, `node --version`, `pnpm --version`, `claude --version`. Install a supported Node LTS/pnpm if absent. Confirm disk/RAM/GPU and current Chrome; open the official Firebase hybrid Web guide and event FAQ. Chrome flags and Nano 4 requirements must be checked against actual environment.
3. Install the official Firebase agent skills for Claude Code (verified docs on 26 Nov 2026):

```sh
claude plugin marketplace add firebase/agent-skills
claude plugin install firebase@firebase
```

Restart Claude Code and verify plugin/skills/MCP. If already installed, do not duplicate. Firebase agent skills are optional development assistance; no MCP runtime required. See https://firebase.google.com/docs/ai-assistance/agent-skills. To inspect installed MCP: `claude mcp list`. Do not authorize tools that can modify production automatically.
4. Start `claude` from the root. Use plan mode for initial audit, approve edits narrowly, and do not enable dangerous permission bypass. Claude Code reads root `CLAUDE.md` automatically. Keep the specification and STATUS under version control. Start a fresh session for each major gate to reduce context dilution; ask it to read STATUS and relevant docs.
5. Owner creates/chooses a durable Firebase project, verifies terms, quota, billing consent, app registration and App Check. A local fake adapter in tests is fine until real access; no real AI completion claim. Do not put live secret/token in chat or files.

## 2. Prompt A — repository audit and build plan (read-only)

```text
Act as Square Deal's principal engineer and skeptical security reviewer. Read CLAUDE.md, docs/IMPLEMENTATION_PLAN.md, docs/FEATURES.md and docs/STATUS.md. Inspect repository tree, git status, toolchain, package configuration and any existing implementation without changing files or running destructive commands.

Produce a gate-by-gate execution plan with package ownership, actual available SDK APIs, dependencies, risks, and explicit human actions for Firebase/App Check/Nano hardware. Check official Firebase docs and pinned SDK types; verify issue #10635 / PR #10643 before proposing private inference. Identify contradictions or gaps in the supplied spec (do not silently change scope). Keep all 50 feature IDs. Separate H thin hackathon slice, E complete extension, P external integrations. Do not estimate a guaranteed completion time or score. Stop after plan and list exact files you would create or modify for Gate G0. Wait for owner approval before implementation.
```

## 3. Prompt B — Gate G0: runtime, workspace and privacy spike

```text
Implement Phase 0 / G0 only, per approved plan. Initialize the minimal workspace if absent; preserve existing files and git changes. Pin toolchain and dependencies. Add strict types/lint/test/build scripts, initial ADR, privacy threat model, dependency boundary and secret checks, and STATUS updates. Create minimal separate private extension document + hosted synthetic cloud test page. All runtime AI calls through firebase/ai. Verify exact SDK APIs, text-only Nano setup and response source. No private countTokens, no cloud adapter in extension.

Implement preflight before model creation, user-initiated initialization, independent no-egress protection (including content script/worker boundaries), bounded fake canary tests for absent local API/failure, and safe rules-only fallback. Do NOT relax isolation to pass a demo. Prove deliberate egress probe is blocked. Build the extension and inspect manifest/bundle. For actual hardware, give owner exact manual steps to arm Nano, run real local call and network capture; for cloud give owner compliant project/App Check setup and synthetic call. Record what was actually run, not expected results. If hardware/account/terms missing, mark real tests BLOCKED. No deploy/billing changes without explicit approval.

Exit with G0 checklist, actual command output, proof paths and blockers; do not proceed to G1 if privacy boundary is unverified. Pure engine work may continue with explicit fake test adapter while G0 external prerequisites are blocked, but never mark hybrid runtime complete.
```

## 4. Prompt C — Gate G1: domain, evidence and solver

```text
Implement Phase 1 / G1 and its feature IDs (F01–F07, F09, F12, F13, F15, F24, F25, F31). Read sections 4 and 6 of the implementation specification. Work in packages/domain, evidence, policy, commitment-engine and tests. Define strict runtime schemas, observed/derived/unknown/conflict/alternatives/not-applicable semantics, revision, scope, exact money and calendar rules. Split cancellation fields so partial evidence is retained. Define finite pack/scenario data types; no remote logic.

Implement deterministic cashflow and boundary simulation, finite world enumeration, coverage limits, intent matching, minimal option/action change, robust exit plan, clarification ranking and evidence traces. All logic pure and reproducible, no model/network/DOM/storage. Test oracle A–D from spec, strict timing equality, price unknown, conflicting scope, stale pack, currency mismatch, intro quantities, missing tax, duplicate charges, unsupported dependencies, cap exhaustion, adverse witness with incomplete coverage. Include property tests; never convert unknown to zero or assert complete safety without complete modeled coverage. Keep hidden answer key test-only.

Before coding, produce a small API contract and task list; after coding run all relevant checks, inspect output, update STATUS with tests and missing criteria. Do not implement cloud or browser UI in this phase.
```

## 5. Prompt D — Gate G2: private Chrome capture and consumer decision flow

```text
Implement Phase 2 / G2 on the approved domain contracts. Read sections 3, 5 and 7. Build Manifest V3 extension with user-triggered capture and isolated private document. Minimize permissions and data, exclude input values/secrets/hidden text, validate messages, tab/frame/document/revision, handle navigation races and relevant DOM changes. Preserve original snapshots. No network APIs in private capture/worker, no cloud imports. No broad background surveillance.

Integrate guarded real Firebase Nano N1/N2 with validated schema/exact evidence refs. Render user-confirmed constraints, Scan, Honest View (read-only), True Total, intent result, FutureLab, Crash Test, breakpoint, uncertainty, minimal clarification and user-selected Evidence Hunter. Recompute deterministically without extra AI for supported slider/intent changes. Label actual source and show missing/stale/unavailable states. Generic real pages read-only. Optional Disarm only for one explicitly supported fictional control with preview/current-state/actual-total verification and separately verified Undo; no purchase/cancel/form submission.

Create rendered honest/ambiguous/unknown fixtures, real browser tests, keyboard/axe checks, DOM mutation and invalid injection tests. Verify fixture answer key absent from shipped bundle. Real Nano runs require actual Chrome, no fake claims. Update STATUS with exact supported subset and proof; report anything not tested. Do not add public cloud egress to extension.
```

## 6. Prompt E — Gate G3: public policy studio and hybrid test packs

```text
Implement Phase 3 / G3 (F21, F22, F23, F26, F28 and related F08). Build separate hosted public policy studio using Firebase AI Logic cloud mode with production App Check configuration (owner approval for actual project/deployment). Cloud accepts only controlled public/synthetic fixture inputs, not private checkout text, user profiles or arbitrary URLs. Confirm provider terms, model access and safe quota configuration; no live credentials in repo.

Implement C1/C2 structured candidate generation with source refs; validate schema, template enum, finite fields, size, scope, source text/digest, review state and expiry. Generated pack is document-derived data only; no arbitrary predicates/code/actions, remote command interpreter or runtime fetch. Bundle curated packs or demonstrate explicit synthetic export/import; don't claim Chrome Web Store approval. Reuse pack across two distinct private local intents, offline after initialization. Actual model output needs validation; do not feed canonical expected answers to model.

Build Checkout Mutation Lab on rendered wording (paraphrase, changed semantics, missing price, stale total). Local arbitrary edits never cloud fallback; hosted fallback only known synthetic allowlist and labeled source. Compare deterministic fixed baseline vs accepted cloud candidate additions and report real count/benefit, including zero. Prove actual cloud + Nano inference on their proper paths. Run negative tests for invalid pack, wrong scope, missing model and egress. Save safe real proof and update STATUS. No phase completion without actual verification; if G0 still blocked, report it.
```

## 7. Prompt F — Gate G4: receipts, reconciliation and redress

```text
Implement Phase 4 / G4 (F17, F18, F20, F33, F34, F37, F42 thin, F16 narrow). Build versioned local storage and event-sourced receipt lifecycle from original/selected snapshot, intent, pack/engine versions and evidence. Validate Web Crypto authenticated encryption and persistent key behavior on actual Chrome; no plaintext duplicates; test restart, wrong/tampered ciphertext, quota and deletion. If encryption unsafe/unverified, disable private persistence rather than downgrade silently. Synthetic demo may use clearly separated ephemeral store.

Implement Living Receipt, Drift Watch, cancellation requested vs effective, disclosed price vs discrepancy vs unknown, ICS export with evidenced cutoff/buffer and local factual Case File template. No automatic email, cancellation, dispute or legal accusation. For hosted synthetic cloud case review only, preview approved fact fields, freeze semantic payload, require reapproval for change; validate draft sentence refs and facts. Real case cloud disabled pending compliant P review. No hidden fixture answers. Use demo clock label.

Test duplicate/out-of-order events, scope mismatch, cancellation pending, price rise disclosed, one-time charged again, deletion/export, unknown date, stale result. Record actual tests/proof, remaining limits and gate status. Do not implement broad production integration during H.
```

## 8. Prompt G — Gate G5: independent verification and release

```text
Switch roles to skeptical release reviewer. Do not add features. Read the original spec and all feature IDs; audit actual repo and STATUS for drift. Check each advertised feature against registry, actual test results and release build. Inspect extension manifest/CSP, cloud imports, forbidden networking, message router, fixture oracle/mock/debug token leakage, secrets, App Check, storage and source validation. Reproduce failure cases and rerun relevant full suites. Real Nano/cloud verification must be on actual hardware/project; don't mistake stubs for inference.

Execute frozen evaluation protocol (held-out extraction, deterministic oracle, fixed vs cloud candidate ablation, privacy canaries, accessibility, optional small consented usability test). Report actual counts, denominators, uncertainty and failures, no invented confidence or winning probability. Verify hosted synthetic path and extension in fresh profile, production App Check, supported device steps, project access through judging; owner approves any deploy. Generate accurate README, judge instructions, known limitations, privacy statement, pre-existing code/tool disclosure, video shot list <=3 min and submission description. Do not claim E/P or PARTIAL features are fully working. Tag evaluated release only after owner approves. Output PASS/BLOCKED per G0–G5 and any must-fix issues; no post-deadline substantive modifications.
```

## 9. Prompt H — extension-complete backlog (G6)

```text
After the hackathon release is frozen, implement E features in registry order by shared dependencies. Start by auditing H limitations and actual statuses. For each increment, pick a cohesive group of IDs, provide dependency plan and acceptance tests, then implement and verify. Expand supported rule primitives/locale/time zones and merchant adapters; local persistent consumer preferences, consent replay, reversibility map, evidence graph, six pattern categories, robust options/dependencies, disclosure score, Escape Hatch, My Subscriptions, real local reminders, cross-merchant optimizer and portfolio. Respect all privacy and action safety constraints; require explicit user approval and revalidation for any supported control change. No generalized claim before scope coverage. Update STATUS, test actual browser behavior, record store policy/privacy review prerequisites. Keep all remaining P IDs in backlog. Request owner approval for new external integrations.
```

## 10. Prompt I — production integrations (G7, one at a time)

```text
Implement exactly one authorized P feature from F44/F47/F48/F49/F50 or real compliant cloud review extension. Before coding, verify current primary-source platform policies, terms, required permissions, OAuth/security reviews, billing, data retention and threat model. Propose privacy-preserving interface and minimal scope; identify external approvals and stop if absent. Never ask for credentials in chat or bypass auth. Implement sandbox/synthetic tests, then owner-approved real integration. Do not mark PASS if external approval or real device testing is missing. Include revoke/delete, abuse/replay/tamper, accessibility, failure, rollback and parity tests as applicable. Maintain existing local-first core behavior. Update STATUS with evidence. No other P feature or broad migration in this task.
```

## 11. Four-eyes review prompt (run in separate session/worktree; read-only first)

```text
You are an independent senior reviewer who did not implement this code. Read CLAUDE.md and the normative specification; inspect actual diff, tests, build artifacts and evidence. Do not trust the implementer's summary. Identify critical/high/medium findings with exact file:line evidence, impact, reproducible failure case and minimal fix. Focus on private data exfiltration including missing LanguageModel and content-script/worker routes; false reassurance from unknown terms/coverage; monetary and deadline correctness; scoped evidence/pack integrity; stale DOM actions and unsafe controls; test fixtures/oracle leakage; actual model provenance; terms/App Check/secret exposure. Review feature status against all relevant acceptance criteria. Distinguish verified findings from hypotheses. Do not give a numerical quality score or approve by default. End with release-blocking findings and unrun tests; implement no fixes until owner approves a separate remediation task.
```

## 12. Daily continuation prompt (after context reset)

```text
Read CLAUDE.md and docs/STATUS.md, inspect git status and recent commits. Summarize actual gates completed with proof paths, current blockers, and next smallest dependency-ordered slice. Read only relevant spec sections and feature IDs; do not restart or rewrite functioning code. Re-run the relevant failing/critical tests before modifying. Continue from the approved slice with actual verification and update STATUS. Never infer PASS from an old summary alone. Ask owner only for essential credentials/permissions/hardware actions or approval; do not request secrets in chat.
```

## 13. How to manage parallel Claude Code work

If you have multiple independent Claude Code sessions, first freeze domain contracts with owner approval. Use separate git worktrees/branches (engine, local extension, public studio, UI/lifecycle). Assign path ownership; do not let agents edit shared schemas or lockfile concurrently. Each lane returns patch + tests + status notes; integrate sequentially, resolve conflict with deliberate review and rerun cross-package checks. A separate reviewer session reads the merged state. Do not let agents execute arbitrary parallel deploys, production config changes or real data collection. One developer can simply use the sequential prompts above.
