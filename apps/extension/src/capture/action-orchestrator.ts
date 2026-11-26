/**
 * Panel-side F32 action orchestration (ADR-005). No UI, no network, no storage.
 *
 *  prepare(tabId)            locates the tab's current top-frame document (re-injects content.js,
 *                            which is idempotent, and reads the InjectionResult's documentId).
 *  mint(binding)             after the user confirms the preview: a single-use, random 128-bit
 *                            nonce recorded here with {tabId, documentId, revision, controlId, op,
 *                            expected}, valid for 30 s. Not a cryptographic binding: the panel keeps
 *                            the binding and routes by documentId; the page re-checks the rest.
 *  execute(token)            consumes the token FIRST (a second call with the same token is
 *                            refused locally and nothing is sent), checks expiry, sends the strict
 *                            `sd.disarm` request to frame 0 of exactly that document, and validates
 *                            the reply (schema, requestId/token/op/controlId echo).
 *
 * The content script re-checks everything against the live DOM and keeps its own single-use
 * ledger; this side never trusts the page to enforce the binding. The send function is injected
 * (chrome.tabs.* is lint-banned in src/**; main.tsx binds it to chrome.tabs.sendMessage).
 */
import './jitless.js'; // first: before @sd/domain constructs any schema
import {
  ACTION_TOKEN_TTL_MS, DisarmRequestSchema, DisarmResultSchema, EXPECTED_FOR,
  type DisarmOp, type DisarmRequest, type DisarmResult,
} from '@sd/domain';

/** Sends `msg` to frame 0 of `documentId` (when known) in `tabId`. */
export type ActionMessenger = (tabId: number, documentId: string | null, msg: DisarmRequest) => Promise<unknown>;
/** Returns the documentId of the tab's top frame after ensuring content.js is present. */
export type DocumentLocator = (tabId: number) => Promise<string | null>;

export type ActionBinding = { tabId: number; documentId: string | null; revision: string; controlId: string; op: DisarmOp };
export type MintedToken = { token: string; expiresAt: number; binding: ActionBinding };

/** Refused BEFORE anything was sent: the page cannot have been touched. */
export type LocalRefusal = 'token_unknown_or_used' | 'token_expired' | 'invalid_request';
/** A request WAS sent but no valid reply came back: the page may or may not have changed. */
export type UnknownOutcome = 'no_response' | 'invalid_response';
export type ActionOutcome =
  | { kind: 'local_refusal'; reason: LocalRefusal }
  | { kind: 'unknown'; reason: UnknownOutcome }
  | { kind: 'result'; result: DisarmResult };

export interface ActionOrchestrator {
  prepare(tabId: number): Promise<{ tabId: number; documentId: string | null }>;
  mint(binding: ActionBinding): MintedToken;
  execute(token: string): Promise<ActionOutcome>;
  /** Number of live (unused, unexpired) tokens; for tests and diagnostics. */
  liveTokens(): number;
}

export type ActionDeps = {
  send: ActionMessenger;
  locate: DocumentLocator;
  now?: () => number;
  randomBytes?: (n: number) => Uint8Array;
};

const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const defaultRandom = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));

export function createActionOrchestrator(deps: ActionDeps): ActionOrchestrator {
  const now = deps.now ?? (() => Date.now());
  const random = deps.randomBytes ?? defaultRandom;
  const live = new Map<string, MintedToken>();
  const prune = (): void => { const t = now(); for (const [k, v] of live) if (v.expiresAt < t) live.delete(k); };

  return {
    async prepare(tabId) {
      const documentId = await deps.locate(tabId);
      return { tabId, documentId };
    },
    mint(binding) {
      prune();
      const token = hex(random(16));
      if (!/^[0-9a-f]{32}$/.test(token) || live.has(token)) throw new Error('token generation failed');
      const minted: MintedToken = { token, expiresAt: now() + ACTION_TOKEN_TTL_MS, binding: { ...binding } };
      live.set(token, minted);
      return minted;
    },
    async execute(token) {
      const minted = live.get(token);
      live.delete(token); // single use: consumed before anything else, whatever happens next
      if (!minted) return { kind: 'local_refusal', reason: 'token_unknown_or_used' };
      if (now() > minted.expiresAt) return { kind: 'local_refusal', reason: 'token_expired' };
      const b = minted.binding;
      const b12 = random(12);
      const req = DisarmRequestSchema.safeParse({
        type: 'sd.disarm', requestId: `req_${hex(b12)}`, token, op: b.op, controlId: b.controlId,
        revision: b.revision, expected: EXPECTED_FOR[b.op], expiresAt: minted.expiresAt,
      });
      if (!req.success) return { kind: 'local_refusal', reason: 'invalid_request' };
      let raw: unknown;
      // From here on the request may have reached the page: failures are "outcome unknown", never "not changed".
      try { raw = await deps.send(b.tabId, b.documentId, req.data); } catch { return { kind: 'unknown', reason: 'no_response' }; }
      if (raw === undefined || raw === null) return { kind: 'unknown', reason: 'no_response' };
      const parsed = DisarmResultSchema.safeParse(raw);
      if (!parsed.success) return { kind: 'unknown', reason: 'invalid_response' };
      const r = parsed.data;
      if (r.requestId !== req.data.requestId || r.token !== token || r.op !== b.op || r.controlId !== b.controlId) {
        return { kind: 'unknown', reason: 'invalid_response' };
      }
      if (r.status === 'performed' && r.after.requestId !== req.data.requestId) return { kind: 'unknown', reason: 'invalid_response' };
      return { kind: 'result', result: r };
    },
    liveTokens: () => { prune(); return live.size; },
  };
}
